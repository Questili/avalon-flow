import {
  AvalonChatError,
  type AvalonChatId,
  type AvalonMessageId,
  type AvalonAttachment,
  AvalonRoleTags,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import {
  AVALON_EXPORT_HOLDS,
  AVALON_EXPORT_LEAVES,
  AVALON_EXPORT_ROUTE,
  type AvalonExportLink,
  type AvalonExportLinkInput,
} from "@t3tools/contracts/avalonFinance";
import type { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../../auth/utils.ts";
import type { PayloadSigner } from "../../auth/PayloadSigner.ts";
import type { SecretStoreError } from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import { openStored } from "../files/stored.ts";
import { checkExportSize } from "./exportSize.ts";
import { logoFile } from "../gendocs/brand.ts";
import { docFileGone as avalonDocFileGone } from "../docs/docRules.ts";
import { CHARACTER_ORIGIN } from "../docs/docs.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import * as SecretScan from "../memory/secretScan.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { chatRecordId } from "../chat/memberAccess.ts";
import { chatRefsFor, recordChatName } from "../chat/recordChat.ts";
import { accessSql, isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { companyName, readProfile } from "./companyProfile.ts";
import { dayIn } from "./money.ts";
import { iso, ownerZone, workFailure } from "./recordRows.ts";
import { promisesFile } from "../spaceEngine/promises/asText.ts";
import { anyText, readCompanyFile } from "./companyFile.ts";
import { agentsFor } from "./exportCompany.ts";
import { changesFor, notesFor, recordFiles, spacesFor, spacesOf } from "./exportSpaces.ts";
import {
  connectionsFor,
  fileHistoryFor,
  mailRulesFor,
  schedulesFor,
  settingsFor,
} from "./exportSettings.ts";
import { viewerOfPeople } from "./teamView.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import { zipStream, type ZipEntry } from "./zipStream.ts";

/**
 * Everything the owner can take away: each Space's records as spreadsheets, how each Space is set
 * up, the company's docs as files, and the files its docs, notes and chats hold, as one zip
 * streamed page by page. The list names content sources. Chat history and memory screening
 * also consult their own visibility rules. Never dump raw rows or walk the host's blob store.
 */
export const EXPORT_READS = [
  "avalon_orgs",
  "avalon_engine_spaces",
  "avalon_engine_versions",
  "avalon_engine_changes",
  "avalon_engine_roles",
  "avalon_engine_record_notes",
  "avalon_docs",
  "avalon_doc_sequences",
  "avalon_doc_links",
  "avalon_doc_changes",
  "avalon_doc_comment_files",
  "avalon_doc_looks",
  "avalon_doc_versions",
  "avalon_doc_files",
  "avalon_people",
  "avalon_handovers",
  "avalon_agents",
  "avalon_chats",
  "avalon_chat_members",
  "avalon_messages",
  "avalon_message_attachments",
  "avalon_files",
  "avalon_file_copies",
  "avalon_leads",
  "avalon_company_profile",
  "avalon_schedules",
  "avalon_scheduled_memory",
  "avalon_trigger_settings",
  "avalon_budget_limits",
  "avalon_agent_defaults",
  "avalon_agent_instructions",
  "avalon_team_agents",
  "avalon_team_memory",
  "avalon_visual_hosts",
  "avalon_visual_seal",
  "avalon_reach_limits",
  "avalon_connections",
  "avalon_connection_tools",
  "avalon_github_watch",
  "avalon_github_repo_prefs",
  "avalon_github_branch_guards",
  "avalon_mail_rules",
  "avalon_bill_senders",
  "avalon_file_changes",
] as const;

const PAGE = 200;
const MISSING_FILE = "MISSING.txt";
const RULES_FILE = "standing-rules.md";
const HELD_MARK = "\u0000";
const MISSING_HEAD = "These files belong in this export but aren't fully in it:";
const LINK_TTL_MS = 10 * 60 * 1000;

const ExportClaims = Schema.Struct({
  kind: Schema.Literal("avalon-export"),
  orgId: Schema.String,
  reader: Schema.String,
  expiresAt: Schema.Number,
});
const ClaimsJson = Schema.fromJsonString(ExportClaims);
const encodeClaims = Schema.encodeSync(ClaimsJson);
const decodeClaims = Schema.decodeUnknownOption(ClaimsJson);

const isChatError = Schema.is(AvalonChatError);

const ownerOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can download everything.",
});

const activeOwner = Effect.fn("AvalonExport.activeOwner")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql`SELECT 1 FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
    AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}`;
  return rows.length > 0;
}, workFailure);

/** The owner-level person of `orgId` among the caller's people, or the refusal. */
export const theOrgOwner = Effect.fn("AvalonExport.owner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined || !(yield* activeOwner(orgId, person.personId)))
    return yield* ownerOnly;
  return person;
});

const EXPORT_FALLBACK_NAME = "avalon-flow";

const fileNameFor = (name: string, now: number, zone: string) =>
  `${
    name
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || EXPORT_FALLBACK_NAME
  }-${dayIn(now, zone)}.zip`;

/** A short-lived link to the zip, for this session only; the route checks both again. */
export const exportLink = Effect.fn("AvalonExport.link")(function* (
  people: ReadonlyArray<PersonIdentity>,
  reader: string,
  signer: PayloadSigner<SecretStoreError>,
  input: AvalonExportLinkInput,
) {
  const owner = yield* theOrgOwner(people, input.orgId);
  yield* checkExportSize(input.orgId, owner.personId);
  const name = yield* companyName(input.orgId);
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = now + LINK_TTL_MS;
  const payload = base64UrlEncode(
    encodeClaims({ kind: "avalon-export", orgId: input.orgId, reader, expiresAt }),
  );
  const signature = yield* signer.sign(payload).pipe(
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- a signing failure must not expose key-store details on the wire.
        new AvalonChatError({
          reason: "unavailable",
          message: "The download couldn't be prepared.",
        }),
    ),
  );
  const fileName = fileNameFor(name ?? "", now, yield* ownerZone(input.orgId));
  return {
    url: `${AVALON_EXPORT_ROUTE}/${payload}.${signature}/${encodeURIComponent(fileName)}`,
    fileName,
    expiresAt: iso(expiresAt),
  } satisfies AvalonExportLink;
}, workFailure);

/** The org and session a link was made for, when its signature holds and it hasn't expired. */
export const readExportToken = Effect.fn("AvalonExport.readToken")(function* (
  token: string,
  signer: PayloadSigner<SecretStoreError>,
) {
  const [payload, signature] = token.split(".");
  if (payload === undefined || signature === undefined) return Option.none();
  const valid = yield* signer.verify(payload, signature).pipe(Effect.orElseSucceed(() => false));
  if (!valid) return Option.none();
  const claims = Option.flatMap(
    Option.liftThrowable(() => base64UrlDecodeUtf8(payload))(),
    decodeClaims,
  );
  const now = yield* Clock.currentTimeMillis;
  return Option.filter(claims, (one) => one.expiresAt > now);
});

const line = (row: unknown) => `${JSON.stringify(row)}\n`;
const some = <A>(key: string, value: A | null | undefined | "") =>
  value === null || value === undefined || value === "" ? {} : { [key]: value };

type DocRow = {
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
};

const make = Effect.fn("AvalonExport.make")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const { attachmentsDir } = config;
  const zone = yield* ownerZone(orgId);
  const displayName = yield* companyName(orgId);
  const fileKeys = new Set<string>();
  const files: Array<{
    readonly folder: string;
    readonly attachmentId: string;
    readonly name?: string;
  }> = [];
  const keepFile = (folder: string, attachmentId: string, name?: string) => {
    const key = `${folder}/${attachmentId}`;
    if (fileKeys.has(key)) return;
    fileKeys.add(key);
    files.push({ folder, attachmentId, ...(name === undefined ? {} : { name }) });
  };

  const selectDocs = sql`SELECT record_id AS "recordId", key, title FROM avalon_docs r`;
  const docPages = () =>
    Stream.paginate("", (after: string) =>
      sql<DocRow>`${selectDocs} WHERE org_id = ${orgId}
          AND NOT ${avalonDocFileGone(sql)}
          AND substr(coalesce(r.origin_key,''),1,${CHARACTER_ORIGIN.length}) <> ${CHARACTER_ORIGIN}
          AND record_id > ${after} ORDER BY record_id LIMIT ${PAGE}`.pipe(
        Effect.map(
          (rows) =>
            [
              rows,
              rows.length < PAGE ? Option.none() : Option.some(rows.at(-1)!.recordId),
            ] as const,
        ),
      ),
    );
  /** Each doc as it reads now: its markdown, or the file it is. */
  const docEntries = docPages().pipe(
    Stream.mapEffect((row) =>
      Effect.gen(function* () {
        const [latest] = yield* sql<{
          bodyKind: string;
          body: string;
          attachmentId: string | null;
          fileJson: string | null;
        }>`SELECT body_kind AS "bodyKind", body, file_attachment_id AS "attachmentId",
            file_json AS "fileJson"
          FROM avalon_doc_versions WHERE org_id = ${orgId} AND record_id = ${row.recordId}
          ORDER BY version DESC LIMIT 1`;
        const file =
          latest?.fileJson == null
            ? undefined
            : Option.getOrUndefined(decodeDocFile(latest.fileJson));
        if (file?.source?.privateTo !== undefined && file.source.privateTo !== personId) return [];
        const shown = yield* sql<{ attachmentId: string }>`SELECT attachment_id AS "attachmentId"
          FROM avalon_doc_files WHERE org_id = ${orgId} AND record_id = ${row.recordId}
          ORDER BY attachment_id`;
        for (const one of shown) keepFile(`docs/${row.key}`, one.attachmentId);
        if (latest?.bodyKind === "file" && latest.attachmentId !== null) {
          keepFile("docs", latest.attachmentId, `${row.key} ${safeName(file?.name ?? row.title)}`);
          return [];
        }
        const name = `docs/${row.key} ${safeName(row.title)}.md`;
        return [{ name, data: text(`# ${row.title}\n\n${latest?.body ?? ""}\n`) }];
      }),
    ),
    Stream.flatMap((entries) => Stream.fromIterable(entries)),
  );

  /**
   * Each doc's earlier versions, newest first, through the reads its History uses; the current
   * one is in docs/ already, and a file version's file isn't written. A doc any version of which
   * was filed from another person's mailbox stays out, as `docEntries` keeps its file out.
   */
  const docHistory = docPages().pipe(
    Stream.flatMap((row) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const [mailed] = yield* sql`SELECT 1 AS one FROM avalon_doc_versions
            WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND json_valid(file_json)
              AND json_extract(file_json, '$.source.privateTo') IS NOT NULL
              AND json_extract(file_json, '$.source.privateTo') <> ${personId} LIMIT 1`;
          if (mailed !== undefined) return Stream.empty;
          const key = row.key as AvalonRecordKey;
          // Labels never hold the title: a secret in it must not reach a path or MISSING.txt.
          const label = `docs/history/${row.key}`;
          return Stream.paginate(undefined as string | undefined, (cursor) =>
            OwnerDocs.history([viewer], {
              orgId,
              key,
              limit: 50,
              ...(cursor === undefined ? {} : { cursor }),
            }).pipe(
              Effect.map(
                ({ versions, nextCursor }) =>
                  [
                    versions,
                    nextCursor === null ? Option.none() : Option.some(nextCursor),
                  ] as const,
              ),
              Effect.catch((error) => {
                // Only a doc this person can't open at all is skipped without a word.
                if (cursor !== undefined || !isChatError(error) || error.reason !== "not_found")
                  missing.push(`${label}  some earlier versions could not be read`);
                return Effect.succeed([[], Option.none<string>()] as const);
              }),
            ),
          ).pipe(
            Stream.drop(1),
            Stream.filter((version) => version.file === undefined),
            Stream.mapEffect((version) =>
              Effect.gen(function* () {
                const name = `${label} v${version.version}`;
                const read = yield* OwnerDocs.get([viewer], {
                  orgId,
                  key,
                  version: version.version,
                }).pipe(Effect.result);
                if (read._tag === "Failure") {
                  missing.push(`${name}  could not be read`);
                  return [];
                }
                const rendered = `# ${version.title}\n\n${version.at}\n\n${read.success.body}\n`;
                if (!(yield* safeToWrite(name, rendered))) return [];
                return [{ name: `${name} ${safeName(version.title)}.md`, data: text(rendered) }];
              }),
            ),
            Stream.flatMap((entries) => Stream.fromIterable(entries)),
          );
        }),
      ),
    ),
  );

  const people = Stream.paginate("", (after: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        personId: string;
        handle: string;
        displayName: string;
        createdAt: string;
        access: string;
        roleTags: string;
        skills: string;
        timeZone: string | null;
        seesClients: number;
        seesDocs: number;
        seesMoney: number;
        removedAt: number | null;
        avatar: string | null;
      }>`SELECT p.person_id AS "personId", p.handle, p.display_name AS "displayName",
          p.created_at AS "createdAt", ${sql.literal(accessSql("p"))} AS access,
          p.role_tags_json AS "roleTags", p.skills, p.time_zone AS "timeZone",
          p.sees_clients AS "seesClients", p.sees_docs AS "seesDocs", p.sees_money AS "seesMoney",
          p.removed_at AS "removedAt", p.avatar_attachment_id AS avatar
        FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id > ${after}
        ORDER BY p.person_id LIMIT ${PAGE}`;
      const ids = rows.map((row) => row.personId);
      const handovers =
        ids.length === 0
          ? []
          : yield* sql<{
              personId: string;
              thing: string;
              mailbox: string | null;
              givenBy: string;
              givenAt: number;
            }>`SELECT h.person_id AS "personId", h.thing,
                CASE WHEN h.thing = 'mailbox' THEN COALESCE(c.account_label, c.label) END AS mailbox,
                COALESCE(g.display_name, h.given_by) AS "givenBy", h.given_at AS "givenAt"
              FROM avalon_handovers h
              JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
              LEFT JOIN avalon_people g ON g.org_id = h.org_id AND g.person_id = h.given_by
              LEFT JOIN avalon_connections c ON h.thing = 'mailbox' AND c.org_id = h.org_id
                AND c.connection_id = h.scope AND c.kind = 'builtin'
                AND c.person_id IS NULL AND c.removed_at IS NULL
              WHERE h.org_id = ${orgId} AND h.person_id IN ${sql.in(ids)}
                AND p.removed_at IS NULL AND NOT ${sql.literal(isOwnerLevelSql("p"))}
                AND (h.thing <> 'mailbox' OR c.connection_id IS NOT NULL)
              ORDER BY h.person_id, h.thing, h.scope`;
      const lines = rows.map((row) => {
        if (row.avatar !== null) keepFile("people", row.avatar);
        const held = handovers
          .filter((one) => one.personId === row.personId)
          .map((one) => ({
            thing: one.thing,
            ...some("mailbox", one.mailbox),
            givenBy: one.givenBy,
            givenAt: iso(one.givenAt),
          }));
        return line({
          personId: row.personId,
          handle: row.handle,
          displayName: row.displayName,
          createdAt: row.createdAt,
          access: row.access,
          roleTags: Option.getOrElse(decodeRoles(row.roleTags), () => []),
          ...some("skills", row.skills),
          ...some("timeZone", row.timeZone),
          ...some("avatar", row.avatar),
          seesClients: row.seesClients === 1,
          seesDocs: row.seesDocs === 1,
          seesMoney: row.seesMoney === 1,
          ...(held.length === 0 ? {} : { handovers: held }),
          ...some("removedAt", row.removedAt === null ? null : iso(row.removedAt)),
        });
      });
      return [
        lines,
        rows.length < PAGE ? Option.none() : Option.some(rows.at(-1)!.personId),
      ] as const;
    }),
  ).pipe(Stream.flatMap((lines) => Stream.fromIterable(lines)));

  const attachmentName = (folder: string, id: string, path: string) =>
    `${folder}/${id}${extname(path)}`;
  const chat = yield* AvalonChatService;
  const viewer = { _tag: "person" as const, personId, orgId };
  // Read each format in pages rather than buffering a second copy of every conversation.
  const chats = (plain: boolean) =>
    Stream.paginate("", (after: string) =>
      sql<{
        chatId: AvalonChatId;
        kind: string;
        title: string | null;
        createdAt: string;
        teamId: string | null;
        taskRecordId: string | null;
      }>`
      SELECT c.chat_id AS "chatId", c.kind, coalesce(nullif(trim(c.title), ''), CASE WHEN c.kind = 'direct' THEN (
          SELECT coalesce(p.display_name, a.display_name) FROM avalon_chat_members m
          LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
          LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
            AND (m.person_id IS NULL OR m.person_id <> ${personId}) ORDER BY m.member_id LIMIT 1
        ) END) AS title, c.created_at AS "createdAt",
        c.team_id AS "teamId", c.task_record_id AS "taskRecordId"
      FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.chat_id > ${after}
        AND c.archived_at IS NULL AND (c.task_record_id IS NOT NULL OR EXISTS (
          SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
            AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL))
      ORDER BY c.chat_id LIMIT ${PAGE}`.pipe(
        Effect.flatMap((rows) => {
          const about = (row: (typeof rows)[number]) =>
            chatRecordId(row.teamId, row.taskRecordId) ?? "";
          return chatRefsFor(orgId, personId, rows.map(about).filter(Boolean)).pipe(
            Effect.map((refs) =>
              rows.map(({ teamId, ...row }) => ({
                ...row,
                title: recordChatName(row.title, refs.get(about({ teamId, ...row }))),
              })),
            ),
          );
        }),
        Effect.map(
          (rows) =>
            [rows, rows.length < PAGE ? Option.none() : Option.some(rows.at(-1)!.chatId)] as const,
        ),
      ),
    ).pipe(
      Stream.flatMap((room) =>
        Stream.paginate(0, (afterSeq: number) =>
          Effect.gen(function* () {
            // Page IDs forward, even across a page hidden by the join floor. Only history supplies content.
            const page = yield* sql<{ seq: number; id: AvalonMessageId }>`
              SELECT seq, message_id AS id FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
              AND seq > ${afterSeq} ORDER BY seq LIMIT 100`;
            if (afterSeq && !page.length) return [[], Option.none<number>()] as const;
            const result = yield* chat
              .history(
                viewer,
                { chatId: room.chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 100 },
                page.map((m) => m.id),
                {
                  allowTaskViewer: room.taskRecordId !== null,
                },
              )
              .pipe(Effect.result);
            if (result._tag === "Failure") {
              if (isChatError(result.failure) && result.failure.reason === "not_found")
                return [[], Option.none<number>()] as const;
              return yield* result.failure;
            }
            const { messages, reactions } = result.success;
            const rows: Array<string> = [];
            if (afterSeq === 0)
              rows.push(
                plain
                  ? `\n# ${room.title || room.kind} (${room.chatId})\n\n`
                  : line({ chat: room }),
              );
            const authors =
              messages.length === 0
                ? []
                : yield* sql<{ messageId: string; name: string | null }>`
            SELECT m.message_id AS "messageId", COALESCE(p.display_name, a.display_name) AS name
            FROM avalon_messages m
            LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
            LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
            WHERE m.org_id = ${orgId} AND m.chat_id = ${room.chatId}
              AND m.message_id IN ${sql.in(messages.map((m) => m.messageId))}`;
            const names = new Map(authors.map((a) => [a.messageId, a.name]));
            const attached = messages.filter((m) => m.status === "posted" && m.attachments?.length);
            const files =
              attached.length === 0
                ? []
                : yield* sql<{ messageId: string; id: string }>`
            SELECT message_id AS "messageId", attachment_id AS id FROM avalon_message_attachments
            WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
              AND message_id IN ${sql.in(attached.map((m) => m.messageId))}`;
            for (const message of messages) {
              if (message.status !== "posted") continue;
              const { chatId, messageId, seq, kind, body, createdAt, editedAt, author, replyTo } =
                message;
              const by = names.get(messageId) ?? author._tag;
              const attachments: Array<AvalonAttachment> = [];
              for (const file of message.attachments ?? []) {
                if (!files.some((f) => f.messageId === messageId && f.id === file.id)) continue;
                if (!(yield* chat.attachmentReadable(viewer, file.id))) continue;
                attachments.push(file);
                keepFile("chats", file.id);
              }
              if (plain) {
                rows.push(`[${createdAt}] ${by}: ${body}\n`);
                for (const file of attachments) {
                  const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: file.id });
                  rows.push(
                    `  ${file.name} (${path === null ? "see MISSING.txt" : attachmentName("chats", file.id, path)})\n`,
                  );
                }
                continue;
              }
              const reacted = reactions?.filter((r) => r.messageId === messageId) ?? [];
              rows.push(
                line({
                  message: {
                    chatId,
                    messageId,
                    seq,
                    kind,
                    body,
                    createdAt,
                    by,
                    authorKind: author._tag,
                    ...(author._tag === "human"
                      ? { personId: author.personId }
                      : author._tag === "agent"
                        ? { agentId: author.agentId }
                        : {}),
                    ...some("editedAt", editedAt),
                    ...some("replyTo", replyTo),
                    ...(attachments.length === 0 ? {} : { attachments }),
                    ...(reacted.length === 0 ? {} : { reactions: reacted }),
                  },
                }),
              );
            }
            return [
              rows,
              page.length === 100 ? Option.some(page.at(-1)!.seq) : Option.none(),
            ] as const;
          }),
        ),
      ),
    );

  // A file the zip couldn't hold, or holds only part of, is named in MISSING.txt at the end.
  const missing: Array<string> = [];
  const heldCounts = new Map<string, number>();
  const service = yield* AvalonMemoryChanges;
  const scanner = yield* SecretScan.AvalonSecretScan.pipe(Effect.provide(SecretScan.layer));
  const safeToWrite = Effect.fn("AvalonExport.safeToWrite")(function* (
    name: string,
    words: string,
    report = true,
  ) {
    const checked = yield* scanner
      .scan({
        files: [{ path: `${name}.jsonl`, content: new TextEncoder().encode(words) }],
      })
      .pipe(Effect.option);
    if (Option.isSome(checked) && checked.value.length === 0) return true;
    if (report) {
      // One line per section in MISSING.txt, counted when it is written.
      const count = heldCounts.get(name) ?? 0;
      if (count === 0) missing.push(HELD_MARK + name);
      heldCounts.set(name, count + 1);
    }
    return false;
  });
  // Read twice so neither format needs an in-memory copy of the company. Screen the same projection for both.
  const section = <E, R>(
    name: string,
    source: Stream.Stream<{ row: unknown; text: string }, E, R>,
    formats: ReadonlyArray<"jsonl" | "txt"> = ["jsonl", "txt"],
  ) =>
    Stream.fromIterable(formats).pipe(
      Stream.mapEffect((format) =>
        Effect.gen(function* () {
          const context = yield* Effect.context<R>();
          return {
            name: `${name}.${format}`,
            data: source.pipe(
              Stream.provideContext(context),
              // A page is checked at once (the check reads the allow-list each time); rows only
              // when the page has a hit, so one row's secret holds back that row alone.
              Stream.grouped(PAGE),
              Stream.mapEffect((page) =>
                Effect.gen(function* () {
                  const rows = page.map(({ row, text }) => ({ json: line(row), text }));
                  const out = (one: { json: string; text: string }) =>
                    format === "jsonl" ? one.json : one.text + "\n\n";
                  const all = rows.map((one) => one.json + one.text).join("\n");
                  if (yield* safeToWrite(name, all, false)) return rows.map(out).join("");
                  const kept: Array<string> = [];
                  for (const one of rows)
                    if (yield* safeToWrite(name, one.json + one.text, format === "jsonl"))
                      kept.push(out(one));
                  return kept.join("");
                }),
              ),
              Stream.catch(() => {
                missing.push(`${name}.${format}  could not finish reading this section`);
                return Stream.empty;
              }),
              Stream.encodeText,
            ),
          };
        }),
      ),
    );
  // The Memory page's owner check and current items, read once with their text: the company
  // branch only, never private scopes or agent branches. Scanned before the README, which counts
  // what was held back; memory's cache already holds every item, so this keeps only flags.
  const read = yield* service.exportItems([viewer], { orgId }).pipe(Effect.option);
  if (Option.isNone(read)) missing.push("memory  memory could not be read");
  const memoryItems = Option.getOrElse(read, () => []);
  const held: Array<boolean> = [];
  for (const { title, preview, body } of memoryItems)
    held.push(!(yield* safeToWrite("memory", `${title}\n${preview}\n${body}`)));
  const memory = Stream.range(0, memoryItems.length - 1).pipe(
    Stream.map((index) => {
      const { title, preview, body } = memoryItems[index]!;
      return held[index] ? line({ redacted: true }) : line({ title, preview, body });
    }),
  );
  // One text of at most 256 KiB, behind the same owner check.
  const rules = yield* service.exportRules([viewer], { orgId }).pipe(Effect.option);
  if (Option.isNone(rules)) missing.push(`${RULES_FILE}  the standing rules could not be read`);
  const rulesText = Option.isSome(rules) ? rules.value.text.trim() : "";
  const rulesHeld = rulesText !== "" && !(yield* safeToWrite("standing-rules", rulesText));
  const heldBack = held.filter(Boolean).length + (rulesHeld ? 1 : 0);
  const spaces = yield* spacesOf(viewer);
  const keepNoteFile = (record: string, file: { readonly id: string; readonly name: string }) => {
    const folder = `files/${safeName(record)}`;
    const name = `${file.id.slice(-6)} ${safeName(file.name)}`;
    keepFile(folder, file.id, name);
    return `${folder}/${name}`;
  };
  const records = recordFiles(spaces, safeName).pipe(
    Stream.map(({ name, data }) => ({
      name,
      data: data.pipe(
        Stream.catch(() => {
          missing.push(`${name}  could not finish reading this list`);
          return Stream.empty;
        }),
        Stream.encodeText,
      ),
    })),
  );
  const { logo } = yield* readProfile(orgId);
  const company = yield* readCompanyFile(orgId, viewerOfPeople([personId]), true);
  const companyKept = yield* safeToWrite("company.json", company);
  const promises = yield* promisesFile(orgId, personId, true);
  const promisesText = promises === undefined ? undefined : yield* anyText(promises);
  const promisesKept =
    promisesText !== undefined && (yield* safeToWrite("promises.json", promisesText));
  const companyLogo = Stream.unwrap(
    Effect.gen(function* () {
      if (!logo || !(yield* chat.attachmentReadable(viewer, logo.attachmentId)))
        return Stream.empty;
      const file = yield* logoFile(logo).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(ServerConfig.ServerConfig, config),
      );
      if (!file) {
        missing.push("company/logo  not found or changed");
        return Stream.empty;
      }
      return Stream.make({ name: `company/logo.${file.extension}`, data: Stream.make(file.bytes) });
    }),
  );
  const library = yield* AvalonFiles;
  const actor = { _tag: "person" as const, personId, ownTap: true };
  const companyFiles = Stream.paginate(0, (after: number) =>
    Effect.gen(function* () {
      const { items, next } = yield* library.exportPage(orgId, actor, after);
      return [items, next] as const;
    }),
  ).pipe(
    Stream.flatMap(({ id, path, kind, invalidParts }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (path === null) {
            const label = invalidParts
              ?.map((part) => safeName(part).replace(/^\.{1,2}$/, "untitled"))
              .join("/");
            missing.push(`Company Files/${label}  an item has an invalid path`);
            return Stream.empty;
          }
          const name = `Company Files/${path}`;
          if (kind === "folder") return Stream.make({ name: name + "/", data: Stream.empty });
          const file = yield* library.bytesFor(orgId, actor, id);
          const bytes = file === undefined ? undefined : yield* openStored(file);
          if (bytes === undefined) {
            missing.push(`${name}  not found on this computer`);
            return Stream.empty;
          }
          const data = Stream.catch(bytes, () => {
            missing.push(`${name}  couldn't be read; the copy here is cut short`);
            return Stream.empty;
          });
          return Stream.make({ name, data });
        }),
      ),
    ),
  );
  const fileEntries = Stream.suspend(() => Stream.fromIterable(files)).pipe(
    Stream.mapEffect((one) =>
      Effect.gen(function* () {
        const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: one.attachmentId });
        if (path === null || !(yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false)))) {
          missing.push(`${one.folder}/${one.name ?? one.attachmentId}  not found on this computer`);
          return [];
        }
        const name =
          one.name === undefined
            ? attachmentName(one.folder, one.attachmentId, path)
            : `${one.folder}/${one.name}`;
        const data = fs.stream(path).pipe(
          Stream.catch((error) =>
            Effect.logWarning("Avalon export couldn't read a file", {
              orgId,
              attachmentId: one.attachmentId,
              cause: error,
            }).pipe(
              Effect.andThen(
                Effect.sync(() =>
                  missing.push(`${name}  couldn't be read; the copy here is cut short`),
                ),
              ),
              Stream.fromEffectDrain,
            ),
          ),
        );
        return [{ name, data }];
      }),
    ),
    Stream.flatMap((one) => Stream.fromIterable(one)),
  );
  const missingEntry = Stream.suspend(() =>
    missing.length === 0
      ? Stream.empty
      : Stream.make({
          name: MISSING_FILE,
          data: text(
            `${MISSING_HEAD}\n\n${missing
              .map((one) => {
                if (!one.startsWith(HELD_MARK)) return one;
                const count = heldCounts.get(one.slice(HELD_MARK.length)) ?? 1;
                return `${one.slice(HELD_MARK.length)}  ${count} ${count === 1 ? "item" : "items"} did not pass the secret check`;
              })
              .join("\n")}\n`,
          ),
        }),
  );

  const readme = [
    `Everything Avalon Flow keeps for ${displayName ?? "the company"}, taken out on ${dayIn(yield* Clock.currentTimeMillis, zone)}.`,
    "",
    AVALON_EXPORT_HOLDS,
    "",
    AVALON_EXPORT_LEAVES,
    "chats.txt and chats.jsonl  Chats you can read, each followed by its posted messages, oldest first. Archived chats are not included. Attachments are in chats/ by ID.",
    "memory.jsonl  Current company memory as the Memory page lists it, with each item's full text.",
    ...(rulesText === "" ? [] : [`${RULES_FILE}  The standing rules every agent follows.`]),
    ...(heldBack === 0
      ? []
      : [
          `Redacted: ${heldBack} of these looked like they held a password or key, so they are marked redacted instead.`,
        ]),
    "Spaces/  Each Space you can open has a folder, with one spreadsheet for each of its lists. The first column is the record's id.",
    "spaces.txt and spaces.jsonl  How each Space is set up, who holds which role in it, and its published versions. An archived Space is only here: bring it back to take its records out.",
    "record-changes.jsonl  Every change to every record you can open: who, when and each field before and after. Values that look like passwords or keys are left out.",
    "record-notes.txt and record-notes.jsonl  What people and agents wrote under each record. The files they put there are in files/.",
    "schedules.txt and schedules.jsonl  Schedules and check-ins in the company list, including recent completed items.",
    "agents.txt and agents.jsonl  Agents and their current characters as shown on their pages. Character docs are here instead of in docs/.",
    "company.json  How the company is set up, in the same form as Show as text in Company details gives it, without the bank details: its details, working time, tax, who holds what, which services teammates may use and who can't message whom. The current logo is in company/ if you can open it.",
    "promises.json  Promises and dates: what is owed, contracts and filings you can see, open and over. Only there once something was kept.",
    "docs/history/  Each doc's earlier versions as its History shows them. Earlier versions of file docs are not included.",
    "settings.txt and settings.jsonl  Settings that company.json doesn't hold: the model new agents start on, your own agent instructions and the websites visuals may load from.",
    "connections.txt and connections.jsonl  Connected services (company connections and tool modes, teammates' connected mailbox accounts, teammates' own services by name and address, and GitHub watch/repo settings), with no tokens, keys, auth headers or mailbox contents.",
    "mail-rules.txt and mail-rules.jsonl  Active and paused company-mailbox mail rules (rules on personal mailboxes, including your own, are left out), plus approved, waiting and declined billing senders.",
    "file-history.txt and file-history.jsonl  Files Activity and undo history for files you can open.",
    "Not included: tokens, API keys, refresh tokens, passwords, recovery/pairing codes, sign-ins and full bank account details from the company profile (security); personal-mailbox mail rules, even your own (scoped to company mail rules); archived chats (retired); private chats, private memory, private mail docs (only their reader sees them); other people's own agent instructions and saved views (private preferences); personal mailbox contents (private); the Trash in Files (trashed items); chat pins and background watches (view shortcuts and runtime loops); operational logs, queues, caches and usage counters (working data).",
    "",
    "docs/      Each doc as it reads now, and the files docs show.",
    "Company Files/  The current files and folders you can open, except those in the Trash.",
    "files/     Files people put in notes under a record. Files on the records themselves are in Company Files/.",
    "people.jsonl  Teammates, their @handles, roles, access switches and handovers. Profile pictures are in people/.",
    `${MISSING_FILE}     Only when a file couldn't be included: which ones, and why.`,
    "",
  ].join("\n");

  const paths = new Set<string>();
  return zipStream(
    Stream.fromIterable<ZipEntry<SqlError.SqlError, never>>([
      { name: "README.txt", data: text(readme) },
      { name: "people.jsonl", data: people.pipe(Stream.encodeText) },
    ]).pipe(
      Stream.concat(records),
      Stream.concat(
        Stream.make(
          { name: "chats.jsonl", data: chats(false).pipe(Stream.encodeText) },
          { name: "chats.txt", data: chats(true).pipe(Stream.encodeText) },
        ),
      ),
      Stream.concat(Stream.make({ name: "memory.jsonl", data: memory.pipe(Stream.encodeText) })),
      Stream.concat(
        rulesText === ""
          ? Stream.empty
          : Stream.make({
              name: RULES_FILE,
              data: text(
                rulesHeld
                  ? "Redacted: these rules looked like they held a password or key. Open them in Settings.\n"
                  : `${rulesText}\n`,
              ),
            }),
      ),
      Stream.concat(section("spaces", spacesFor(spaces))),
      Stream.concat(section("schedules", schedulesFor(viewer))),
      Stream.concat(section("agents", agentsFor(viewer))),
      Stream.concat(
        companyKept ? Stream.make({ name: "company.json", data: text(company) }) : Stream.empty,
      ),
      Stream.concat(
        promisesText !== undefined && promisesKept
          ? Stream.make({ name: "promises.json", data: text(promisesText) })
          : Stream.empty,
      ),
      Stream.concat(section("record-changes", changesFor(spaces), ["jsonl"])),
      Stream.concat(
        section("record-notes", notesFor(spaces, keepNoteFile)).pipe(
          Stream.concat(section("settings", settingsFor(viewer))),
          Stream.concat(section("connections", connectionsFor(viewer))),
          Stream.concat(section("mail-rules", mailRulesFor(viewer))),
          Stream.concat(section("file-history", fileHistoryFor(viewer, actor))),
        ),
      ),
      Stream.concat(companyLogo),
      Stream.concat(docEntries.pipe(Stream.concat(docHistory))),
      Stream.concat(companyFiles),
      // Last: the docs, notes and chats above named the files.
      Stream.concat(fileEntries),
      Stream.filter(({ name }) => {
        if (paths.has(name)) {
          missing.push(`${name}  duplicate path`);
          return false;
        }
        paths.add(name);
        return true;
      }),
      Stream.concat(missingEntry),
    ),
    yield* Clock.currentTimeMillis,
  );
});

const safeName = (name: string) =>
  name
    .replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, " ")
    .trim()
    .slice(0, 80) || "untitled";
const extname = (path: string) => /\.[A-Za-z0-9]{1,10}$/.exec(path)?.[0] ?? "";
const decodeRoles = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonRoleTags));
const decodeDocFile = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonDocFile));
const text = (value: string) => Stream.make(new TextEncoder().encode(value));

/** The zip, after checking again that `personId` is owner-level in the org. */
export const exportZip = Effect.fn("AvalonExport.zip")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  if (!(yield* activeOwner(orgId, personId))) return yield* ownerOnly;
  yield* checkExportSize(orgId, personId);
  return yield* make(orgId, personId);
}, workFailure);
