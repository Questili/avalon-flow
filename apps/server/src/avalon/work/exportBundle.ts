import { capText } from "../text.ts";
import {
  formatAvalonMoney,
  AVALON_AGENT_INSTRUCTIONS_MAX,
  AVALON_EXPORT_HOLDS,
  AVALON_EXPORT_LEAVES,
  AVALON_EXPORT_ROUTE,
  AvalonChatError,
  type AvalonChatId,
  type AvalonMessageId,
  AvalonAttachment,
  AvalonRoleTags,
  AvalonDocFile,
  type AvalonExportLink,
  type AvalonExportLinkInput,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonRecordKey,
} from "@t3tools/contracts";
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
import { accessSql, isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { handoverRows } from "../people/handoverRows.ts";
import type {
  ImportAgentInstruction,
  ImportClient,
  ImportEntry,
  ImportHandover,
  ImportHeader,
  ImportList,
  ImportProject,
} from "./importFormat.ts";
import { companyName } from "./companyProfile.ts";
import { LISTS, parseFields, type FieldValues } from "./lists.ts";
import { dayIn } from "./money.ts";
import { iso, ownerZone, stepsOf, workFailure } from "./recordRows.ts";
import {
  allLists,
  keyFor,
  legacyFieldType,
  PRESETS,
  type ListDef,
  type PresetId,
} from "./registers.ts";
import { spacesFor, schedulesFor } from "./exportSpaces.ts";
import { numbersFor, budgetsFor, linksFor, statementsFor } from "./exportFigures.ts";
import { agentsFor, companyFor, projectMembersFor } from "./exportCompany.ts";
import { socialPostsFor } from "./exportSocial.ts";
import { assignmentsFor, entryHistoryFor, numberSeriesFor } from "./exportHistory.ts";
import {
  connectionsFor,
  fileHistoryFor,
  mailRulesFor,
  promisesFor,
  settingsFor,
} from "./exportSettings.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import { zipStream, type ZipEntry } from "./zipStream.ts";

/**
 * Everything the owner can take away: the company's clients, projects and entries as the JSONL
 * `avalon import` reads, its docs as files, and the files its entries and docs hold, as one zip
 * streamed page by page. The list names content sources. Chat history and memory screening
 * also consult their own visibility rules. Never dump raw rows or walk the host's blob store.
 */
export const EXPORT_READS = [
  "avalon_orgs",
  "avalon_registers",
  "avalon_records",
  "avalon_docs",
  "avalon_doc_sequences",
  "avalon_doc_links",
  "avalon_doc_changes",
  "avalon_doc_comments",
  "avalon_doc_comment_files",
  "avalon_doc_looks",
  "avalon_record_payments",
  "avalon_issued_numbers",
  "avalon_doc_versions",
  "avalon_doc_files",
  "avalon_record_comments",
  "avalon_client_touches",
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
  "avalon_number_values",
  "avalon_money_budgets",
  "avalon_record_links",
  "avalon_widgets",
  "avalon_space_shapes",
  "avalon_schedules",
  "avalon_scheduled_memory",
  "avalon_social_groups",
  "avalon_social_posts",
  "avalon_number_series",
  "avalon_record_changes",
  "avalon_trigger_settings",
  "avalon_company_settings",
  "avalon_company_shell",
  "avalon_space_bars",
  "avalon_space_editors",
  "avalon_budget_limits",
  "avalon_agent_defaults",
  "avalon_agent_instructions",
  "avalon_team_agents",
  "avalon_visual_hosts",
  "avalon_visual_seal",
  "avalon_recipe_defaults",
  "avalon_reach_limits",
  "avalon_connections",
  "avalon_connection_tools",
  "avalon_github_watch",
  "avalon_github_repo_prefs",
  "avalon_github_branch_guards",
  "avalon_mail_rules",
  "avalon_bill_senders",
  "avalon_bank_senders",
  "avalon_chat_promises",
  "avalon_file_changes",
] as const;

/** Rows `avalon import` takes as entries; the rest are rows of their own or files here. */
const NOT_ENTRIES = ["clients", "projects", "docs"];
const PAGE = 200;
const MISSING_FILE = "MISSING.txt";
const RULES_FILE = "standing-rules.md";
const HELD_MARK = "\u0000";
const MISSING_HEAD = "These files belong in this export but aren't fully in it:";
const LINK_TTL_MS = 10 * 60 * 1000;
const NUMBER = /^[A-Za-z0-9/-]{1,32}$/;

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

// New exports carry Avalon Flow's name. `avalon import --file` reads any path, so an export made
// under the old name (avalon.jsonl, avalon-<date>.zip) still imports.
const EXPORT_FALLBACK_NAME = "avalon-flow";
const EXPORT_RECORDS_FILE = "avalon-flow.jsonl";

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

const decimal = (minor: number, currency: string) =>
  formatAvalonMoney(minor, currency, { bare: true, cents: "always" });
const line = (row: unknown) => `${JSON.stringify(row)}\n`;
const some = <A>(key: string, value: A | null | undefined | "") =>
  value === null || value === undefined || value === "" ? {} : { [key]: value };

type RecordRow = {
  readonly recordId: string;
  readonly registerId: string;
  readonly key: string;
  readonly title: string;
  readonly state: ImportEntry["state"] & string;
  readonly category: string | null;
  readonly partyId: string | null;
  readonly projectId: string | null;
  readonly dueAt: number | null;
  readonly dueAllDay: number;
  readonly dateAt: number | null;
  readonly dateAllDay: number;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly sensitive: number;
  readonly confirmed: number;
  readonly notes: string;
  readonly fieldsJson: string;
  readonly stepsJson: string | null;
  readonly urgent: number | null;
  readonly createdAt: number;
  readonly closedAt: number | null;
};

/** The definition `avalon import` makes this list from again. */
const listSpec = (def: ListDef): ImportList => {
  const preset = (Object.hasOwn(PRESETS, def.id) ? PRESETS[def.id as PresetId] : undefined) as
    | (typeof PRESETS)[PresetId]
    | undefined;
  const fields = def.fields.flatMap((one): Array<NonNullable<ImportList["fields"]>[number]> => {
    if (one.retired === true) return [];
    const had = preset?.fields.find((field) => field.key === one.key);
    if (had !== undefined) {
      // A template's field comes back with the template; only choices added to it travel.
      const added = (one.choices ?? []).filter((item) => !(had.choices ?? []).includes(item));
      return one.type === "choice" && added.length > 0
        ? [{ label: had.label, type: one.type, choices: added }]
        : [];
    }
    return [
      {
        label: one.label,
        type: legacyFieldType(one),
        ...some("choices", one.choices),
        ...some("link", one.link === "list" ? undefined : one.link),
        ...(one.sensitive && one.type !== "money" && one.type !== "file"
          ? { sensitive: true }
          : {}),
      },
    ];
  });
  const categories = def.categories.filter((one) => !preset?.categories.includes(one));
  const extras = {
    ...(fields.length === 0 ? {} : { fields }),
    ...(categories.length === 0 ? {} : { categories }),
    ...(def.categoryLabels === undefined ? {} : { categoryLabels: def.categoryLabels }),
    ...(def.numbering === undefined ? {} : { numbering: def.numbering }),
  };
  if (preset !== undefined) return { list: def.id, ...extras };
  return {
    list: def.id,
    name: def.name,
    noun: def.noun,
    prefix: def.prefix,
    states: def.states,
    ...(Object.keys(def.stateLabels).length === 0 ? {} : { stateNames: def.stateLabels }),
    amount: def.amount,
    currency: def.currency,
    sensitive: def.sensitive,
    ...(def.payments === true ? { payments: true } : {}),
    ...some("dueLabel", def.dueLabel),
    ...some("dateLabel", def.dateLabel),
    ...extras,
  };
};

const make = Effect.fn("AvalonExport.make")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  owner: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const { attachmentsDir } = config;
  const zone = yield* ownerZone(orgId);
  const displayName = yield* companyName(orgId);
  const lists = yield* allLists(orgId);
  const defined = [...lists.values()].filter((def) => def.builtIn === null);
  const parties = new Map(
    (yield* sql<{ recordId: string; key: string }>`SELECT record_id AS "recordId", key
      FROM avalon_records WHERE org_id = ${orgId} AND register_id IN ('clients', 'projects')
      ORDER BY record_id`).map((row) => [row.recordId, row.key] as const),
  );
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

  const day = (ms: number | null, allDay: number) =>
    ms === null ? undefined : allDay === 1 ? dayIn(ms, zone) : iso(ms);

  /** Built-in list array fields that hold old-company person/agent ids and cannot be ported raw. */
  const UNPORTABLE_ARRAYS = new Set(["members", "attendees", "alsoOn"]);

  /** A field as `avalon import` takes it; scalar values stay in `fields`, built-in lists go in sibling `fieldLists`. */
  const fieldsOf = (row: RecordRow, def: ListDef | undefined) => {
    const values: FieldValues = parseFields(row.fieldsJson);
    const fields: Record<string, string | { amount: string; currency: string }> = {};
    const fieldLists: Record<string, ReadonlyArray<string>> = {};
    const builtIn = LISTS[row.registerId as keyof typeof LISTS];
    for (const [key, value] of Object.entries(values)) {
      const spec = def?.fields.find((one) => one.key === key);
      if (spec?.type === "file") {
        for (const id of Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
          keepFile(`files/${row.key}`, id);
        continue;
      }
      if (spec?.retired === true) continue;
      if (def?.builtIn === null && spec === undefined) continue;
      if (def?.builtIn !== null && builtIn !== undefined && !builtIn.fields.includes(key)) continue;
      // A field added to a list is made again by its label, so it carries the label's key.
      const preset = Object.hasOwn(PRESETS, row.registerId)
        ? PRESETS[row.registerId as PresetId]
        : undefined;
      const outKey =
        spec === undefined || preset?.fields.some((one) => one.key === key) || def?.builtIn !== null
          ? key
          : (keyFor(spec.label) ?? key);
      if (Array.isArray(value)) {
        if (def?.builtIn !== null && !UNPORTABLE_ARRAYS.has(key)) {
          const items = value
            .filter((item): item is string => typeof item === "string" && item.trim() !== "")
            .map((item) => item.trim())
            .filter((item) => item.length <= 500)
            .slice(0, 20);
          if (items.length > 0) fieldLists[outKey] = items;
        }
      } else if (typeof value === "object" && "currency" in value) {
        fields[outKey] = { amount: decimal(value.minor, value.currency), currency: value.currency };
      } else if (typeof value === "string") {
        if (spec?.type === "person") {
          if (value === `person:${owner}`) fields[outKey] = "owner";
        } else if (spec !== undefined && legacyFieldType(spec) === "link") {
          const linked = parties.get(value);
          if (linked !== undefined) fields[outKey] = linked;
        } else if (value.trim() !== "" && value.length <= 500) fields[outKey] = value;
      }
    }
    return { fields, fieldLists };
  };

  const selectRecords = sql`SELECT record_id AS "recordId", register_id AS "registerId", key,
      title, state, category, party_id AS "partyId", project_id AS "projectId", due_at AS "dueAt",
      due_all_day AS "dueAllDay", date_at AS "dateAt", date_all_day AS "dateAllDay",
      amount_minor AS "amountMinor", currency, sensitive, confirmed, notes,
      fields_json AS "fieldsJson", steps_json AS "stepsJson", urgent, created_at AS "createdAt", closed_at AS "closedAt"
    FROM avalon_records r`;
  const selectDocs = sql`SELECT record_id AS "recordId", 'docs' AS "registerId", key,
      title, state, category, party_id AS "partyId", project_id AS "projectId", NULL AS "dueAt",
      0 AS "dueAllDay", NULL AS "dateAt", 0 AS "dateAllDay",
      NULL AS "amountMinor", NULL AS currency, sensitive, confirmed, notes,
      fields_json AS "fieldsJson", NULL AS "stepsJson", NULL AS urgent, created_at AS "createdAt", closed_at AS "closedAt"
    FROM avalon_docs r`;
  const docPages = () =>
    Stream.paginate("", (after: string) =>
      sql<RecordRow>`${selectDocs} WHERE org_id = ${orgId}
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
  /** One register's rows in pages, so a company's whole history never sits in memory. */
  const pages = (registers: ReadonlyArray<string>, not: boolean) =>
    Stream.paginate("", (after: string) =>
      sql<RecordRow>`${selectRecords} WHERE org_id = ${orgId}
          AND ${not ? sql`register_id NOT IN ${sql.in(registers)}` : sql`register_id IN ${sql.in(registers)}`}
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

  const header: ImportHeader = {
    format: "avalon-import",
    version: 1,
    batch: "avalon-export",
    ...some("source", capText(displayName ?? "", 60).trim()),
    ...(defined.length === 0 ? {} : { lists: defined.map(listSpec) }),
  };
  const clientRows = pages(["clients"], false).pipe(
    Stream.map((row) => {
      const fields = parseFields(row.fieldsJson);
      const text = (key: string) => {
        const value = fields[key];
        return typeof value === "string" && value.trim() !== "" ? value : undefined;
      };
      const tags = Array.isArray(fields.tags)
        ? fields.tags
            .filter((item): item is string => typeof item === "string" && item.trim() !== "")
            .map((item) => item.trim())
            .filter((item) => item.length <= 60)
            .slice(0, 20)
        : [];
      const client: ImportClient = {
        source: row.key,
        name: row.title,
        ...(row.category === "vendor" || row.category === "client" || row.category === "prospect"
          ? { kind: row.category }
          : {}),
        ...some("cameFrom", text("source")),
        ...(tags.length === 0 ? {} : { tags }),
        ...some("nickname", text("nickname")),
        ...(row.state === "dropped" ? { state: "dropped" as const } : {}),
        ...some("gstin", text("gstin")),
        ...(fields.accountsForTax === "true" || fields.accountsForTax === "false"
          ? { accountsForTax: fields.accountsForTax === "true" }
          : {}),
        ...some("address", text("address")),
        ...some("terms", text("terms")),
        ...some("placeOfSupply", text("placeOfSupply")),
        ...some("notes", row.notes),
        ...(row.sensitive === 1 ? { sensitive: true } : {}),
        createdAt: iso(row.createdAt),
      };
      return line({ client });
    }),
  );
  const projectRows = pages(["projects"], false).pipe(
    Stream.map((row) => {
      const project: ImportProject = {
        source: row.key,
        name: row.title,
        ...some("client", row.partyId === null ? undefined : parties.get(row.partyId)),
        ...(row.state === "done" || row.state === "dropped" ? { state: row.state } : {}),
        ...some("target", day(row.dueAt, row.dueAllDay)),
        ...some("notes", row.notes),
        ...(row.sensitive === 1 ? { sensitive: true } : {}),
        createdAt: iso(row.createdAt),
        ...some("closedAt", row.closedAt === null ? undefined : iso(row.closedAt)),
      };
      return line({ project });
    }),
  );
  const entryRows = Stream.paginate("", (after: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<RecordRow>`${selectRecords} WHERE org_id = ${orgId}
          AND register_id NOT IN ${sql.in(NOT_ENTRIES)} AND record_id > ${after}
          ORDER BY record_id LIMIT ${PAGE}`;
      const ids = rows.map((row) => row.recordId);
      const payments =
        ids.length === 0
          ? []
          : yield* sql<{
              paymentId: string;
              recordId: string;
              amountMinor: number;
              currency: string;
              paidOn: string;
              note: string;
              withheld: number;
              receivedMinor: number | null;
              receivedCurrency: string | null;
              rate: string | null;
              creditNote: string | null;
            }>`SELECT p.payment_id AS "paymentId", p.record_id AS "recordId",
                p.amount_minor AS "amountMinor", p.currency, p.paid_on AS "paidOn", p.note,
                p.withheld, p.received_minor AS "receivedMinor",
                p.received_currency AS "receivedCurrency", p.rate, cn.key AS "creditNote"
              FROM avalon_record_payments p
              LEFT JOIN avalon_records cn ON cn.org_id = p.org_id
                AND cn.register_id = 'credit_notes' AND p.origin_key = 'credit_note:' || cn.record_id
              WHERE p.org_id = ${orgId} AND p.voided_at IS NULL
                AND p.record_id IN ${sql.in(ids)} ORDER BY p.paid_on, p.payment_id`;
      const numbers =
        ids.length === 0
          ? []
          : yield* sql<{ recordId: string; number: string }>`SELECT record_id AS "recordId",
                number FROM avalon_issued_numbers WHERE org_id = ${orgId}
                AND record_id IN ${sql.in(ids)} ORDER BY record_id`;
      const lines = rows.map((row) => {
        const def = lists.get(row.registerId);
        const number = numbers.find((one) => one.recordId === row.recordId)?.number;
        const paid = payments.filter((one) => one.recordId === row.recordId);
        const { fields, fieldLists } = fieldsOf(row, def);
        const steps = stepsOf(row);
        const entry: ImportEntry = {
          source: row.key,
          list: row.registerId,
          title: row.title,
          state: row.state,
          ...some("category", row.category),
          ...some("client", row.partyId === null ? undefined : parties.get(row.partyId)),
          ...some("project", row.projectId === null ? undefined : parties.get(row.projectId)),
          ...some("due", day(row.dueAt, row.dueAllDay)),
          ...some("date", day(row.dateAt, row.dateAllDay)),
          ...(row.amountMinor === null || row.currency === null
            ? {}
            : { amount: decimal(row.amountMinor, row.currency), currency: row.currency }),
          ...some("notes", row.notes),
          ...(steps.length > 0 ? { steps } : {}),
          ...(row.registerId === "work" ? { urgent: row.urgent === 1 } : {}),
          ...(Object.keys(fields).length === 0 ? {} : { fields }),
          ...(Object.keys(fieldLists).length === 0 ? {} : { fieldLists }),
          ...(row.sensitive === 1 ? { sensitive: true } : {}),
          ...(row.confirmed === 0 ? { suggested: true } : {}),
          ...(number !== undefined && NUMBER.test(number) ? { number } : {}),
          createdAt: iso(row.createdAt),
          ...some("closedAt", row.closedAt === null ? undefined : iso(row.closedAt)),
          ...(paid.length === 0
            ? {}
            : {
                payments: paid.map((one) => ({
                  source: one.paymentId,
                  amount: decimal(one.amountMinor, one.currency),
                  currency: one.currency,
                  paidOn: one.paidOn,
                  ...some("note", one.note),
                  ...(one.withheld === 1 ? { withheld: true } : {}),
                  ...(one.receivedMinor === null || one.receivedCurrency === null
                    ? {}
                    : {
                        received: {
                          amount: decimal(one.receivedMinor, one.receivedCurrency),
                          currency: one.receivedCurrency,
                        },
                      }),
                  ...some("rate", one.rate),
                  ...some("creditNote", one.creditNote),
                })),
              }),
        };
        return line({ entry });
      });
      return [
        lines,
        rows.length < PAGE ? Option.none() : Option.some(rows.at(-1)!.recordId),
      ] as const;
    }),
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

  /** Each entry's comments, oldest first, and the files they hold. */
  const commentRows = Stream.paginate({ key: "", seq: 0 }, (after: { key: string; seq: number }) =>
    sql<{
      key: string;
      seq: number;
      at: number;
      byKind: string;
      by: string | null;
      body: string;
      filesJson: string;
    }>`
      SELECT r.key, c.seq, c.created_at AS at, c.author_kind AS "byKind",
        p.display_name AS by, c.body, c.files_json AS "filesJson"
      FROM avalon_record_comments c
      JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      LEFT JOIN avalon_people p ON c.author_kind = 'person' AND p.org_id = c.org_id
        AND p.person_id = c.author_id
      WHERE c.org_id = ${orgId} AND c.removed_at IS NULL AND (r.key, c.seq) > (${after.key}, ${after.seq})
      ORDER BY r.key, c.seq LIMIT ${PAGE}`.pipe(
      Effect.map((rows) => {
        const lines = rows.map((row) => {
          const files = Option.getOrElse(decodeCommentFiles(row.filesJson), () => []);
          for (const one of files) keepFile(`files/${row.key}`, one.id, safeName(one.name));
          return line({
            entry: row.key,
            at: iso(row.at),
            by: row.byKind === "agent" ? "agent" : (row.by ?? "person"),
            text: row.body,
            ...(files.length === 0 ? {} : { files: files.map((one) => safeName(one.name)) }),
          });
        });
        const last = rows.at(-1);
        return [
          lines,
          rows.length < PAGE || last === undefined
            ? Option.none()
            : Option.some({ key: last.key, seq: last.seq }),
        ] as const;
      }),
    ),
  ).pipe(Stream.flatMap((lines) => Stream.fromIterable(lines)));

  /** Contact logged with each client, oldest first. */
  const contactRows = Stream.paginate("", (after: string) =>
    sql<{
      touchId: string;
      client: string;
      at: number;
      kind: string;
      who: string | null;
      note: string;
    }>`
      SELECT t.touch_id AS "touchId", r.key AS client, t.at, t.kind, p.display_name AS who, t.note
      FROM avalon_client_touches t
      JOIN avalon_records r ON r.org_id = t.org_id AND r.record_id = t.party_id
      LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.person_id
      WHERE t.org_id = ${orgId} AND t.removed_at IS NULL AND t.touch_id > ${after}
      ORDER BY t.touch_id LIMIT ${PAGE}`.pipe(
      Effect.map(
        (rows) =>
          [
            rows.map((row) =>
              line({
                client: row.client,
                at: iso(row.at),
                kind: row.kind,
                ...some("who", row.who),
                ...some("note", row.note),
              }),
            ),
            rows.length < PAGE ? Option.none() : Option.some(rows.at(-1)!.touchId),
          ] as const,
      ),
    ),
  ).pipe(Stream.flatMap((lines) => Stream.fromIterable(lines)));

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
        taskRecordId: string | null;
      }>`
      SELECT c.chat_id AS "chatId", c.kind, coalesce(nullif(trim(c.title), ''), CASE WHEN c.kind = 'direct' THEN (
          SELECT coalesce(p.display_name, a.display_name) FROM avalon_chat_members m
          LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
          LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
            AND (m.person_id IS NULL OR m.person_id <> ${personId}) ORDER BY m.member_id LIMIT 1
        ) END) AS title, c.created_at AS "createdAt",
        c.task_record_id AS "taskRecordId"
      FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.chat_id > ${after}
        AND c.archived_at IS NULL AND (c.task_record_id IS NOT NULL OR EXISTS (
          SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
            AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL))
      ORDER BY c.chat_id LIMIT ${PAGE}`.pipe(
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
        orgId,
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
  ) =>
    Stream.fromIterable(["jsonl", "txt"]).pipe(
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
  const company = yield* companyFor(viewer, displayName ?? "");
  const companyLogo = Stream.unwrap(
    Effect.gen(function* () {
      if (!company.logo || !(yield* chat.attachmentReadable(viewer, company.logo.attachmentId)))
        return Stream.empty;
      const file = yield* logoFile(company.logo).pipe(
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
    "spaces.txt and spaces.jsonl  Layouts, undo history and editors for Spaces you can open.",
    "schedules.txt and schedules.jsonl  Schedules and check-ins in the company list, including recent completed items.",
    "numbers.txt and numbers.jsonl  Tracked numbers and recorded values, including corrections.",
    "budgets.txt and budgets.jsonl  Spending limits and this month’s spending.",
    "links.txt and links.jsonl  Links between entries you can open.",
    "statements.txt and statements.jsonl  Statement review cards and rows you can see. Recorded transactions are in the entries.",
    "agents.txt and agents.jsonl  Agents and their current characters as shown on their pages. Character docs are here instead of in docs/.",
    "company.txt and company.jsonl  Company details without bank information. The current logo is in company/ if you can open it.",
    "social-posts.txt and social-posts.jsonl  Posts from when agents could run social accounts: what each said, its state then, the account and when.",
    "project-members.txt and project-members.jsonl  Who leads each project and who is on it.",
    "assignments.txt and assignments.jsonl  Who holds each entry, who gave it and who else is on it, and how repeating tasks repeat.",
    "number-series.txt and number-series.jsonl  The last number given in each numbering series. avalon import also starts each series after the highest number it brings in.",
    "entry-history.txt and entry-history.jsonl  Every change to every entry, oldest first: who, when and each field's before and after.",
    "Entry history holds earlier values of notes and fields; values that look like passwords or keys are left out.",
    "docs/history/  Each doc's earlier versions as its History shows them. Earlier versions of file docs are not included.",
    "settings.txt and settings.jsonl  Company settings: time zone, quiet hours, warning/run settings, bar and dock sections, team bar pins and your own bar pins, daily work limits, agent defaults, your own agent instructions, allowed visual hosts, doc recipe defaults and reach limits.",
    "connections.txt and connections.jsonl  Connected services (company connections and tool modes, teammates' connected mailbox accounts, teammates' own services by label and host, and GitHub watch/repo settings), with no tokens, keys, auth headers or mailbox contents.",
    "mail-rules.txt and mail-rules.jsonl  Active and paused company-mailbox mail rules (rules on personal mailboxes, including your own, are left out), plus approved, waiting and declined billing and bank alert senders (with four-digit account endings).",
    "promises.txt and promises.jsonl  Your own chat promises from chats you can read. Company obligation entries are in avalon-flow.jsonl.",
    "file-history.txt and file-history.jsonl  Files Activity and undo history for files you can open.",
    "Not included: tokens, API keys, refresh tokens, passwords, recovery/pairing codes, sessions and full bank account details from company profile (security; four-digit bank alert endings appear in mail-rules.*); personal-mailbox mail rules, even your own (scoped to company mail rules); archived chats (retired); private chats, private memory, private mail docs and other people's chat promises (only their reader sees them); other people's Space layouts, personal bar pins and personal agent instructions (private preferences); personal mailbox contents (private); the Trash in Files (trashed items); chat pins and background watches (view shortcuts and runtime loops); operational logs, queues, caches and usage counters (ephemeral host state).",
    "",
    `${EXPORT_RECORDS_FILE}  Clients, contacts, projects, every list and its entries with their payments, in the format \`avalon import\` reads.`,
    `                   Restore it as the server owner on the computer running Avalon Flow with: avalon import --file ${EXPORT_RECORDS_FILE} --apply`,
    "                   What it makes is owned by whoever imports it.",
    "docs/      Each doc as it reads now, and the files docs show.",
    "Company Files/  The current files and folders you can open, except those in the Trash.",
    "files/     Files kept on entries, such as invoice PDFs and receipts, and on their comments.",
    "comments.jsonl  Each entry's comments, oldest first.",
    "people.jsonl  Teammates, their @handles, roles, access switches and handovers. Profile pictures are in people/.",
    "contacts.jsonl  The contact logged with each client: calls, meetings, emails and messages.",
    `${MISSING_FILE}     Only when a file couldn't be included: which ones, and why.`,
    "",
  ].join("\n");

  // Unified active non-owner handovers (including Money and Clients switches, excluding removed/personal
  // mailboxes) and the exporting owner's own secret-screened agent instructions.
  const handoverExportRows = Stream.unwrap(
    Effect.gen(function* () {
      const held = yield* handoverRows(orgId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orDie,
      );
      if (held.length === 0) return Stream.empty;
      const peopleById = new Map(
        (yield* sql<{ personId: string; handle: string; displayName: string }>`
          SELECT person_id AS "personId", handle, display_name AS "displayName"
          FROM avalon_people WHERE org_id = ${orgId} AND removed_at IS NULL`).map((row) => [
          row.personId,
          row,
        ]),
      );
      const boxesById = new Map(
        (yield* sql<{ connectionId: string; mailbox: string }>`
          SELECT connection_id AS "connectionId", COALESCE(account_label, label) AS mailbox
          FROM avalon_connections
          WHERE org_id = ${orgId} AND kind = 'builtin' AND person_id IS NULL AND removed_at IS NULL`).map(
          (row) => [row.connectionId, row.mailbox],
        ),
      );
      const out: Array<string> = [];
      for (const one of held) {
        const who = peopleById.get(one.personId);
        if (who === undefined) continue;
        const mailbox = one.thing === "mailbox" ? boxesById.get(one.scope ?? "") : undefined;
        if (one.thing === "mailbox" && mailbox === undefined) continue;
        const handover: ImportHandover = {
          handle: who.handle,
          person: who.displayName,
          thing: one.thing,
          ...some("mailbox", mailbox),
        };
        out.push(line({ handover }));
      }
      return Stream.fromIterable(out);
    }),
  );
  const agentInstructionRows = Stream.unwrap(
    Effect.gen(function* () {
      const [exporter] = yield* sql<{ handle: string }>`SELECT handle FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
      if (exporter === undefined) return Stream.empty;
      const rows = yield* sql<{
        agent: string;
        domain: string | null;
        body: string;
      }>`SELECT a.display_name AS agent, l.domain, i.body
        FROM avalon_agent_instructions i
        JOIN avalon_agents a ON a.org_id = i.org_id AND a.agent_id = i.agent_id
        LEFT JOIN avalon_leads l ON l.org_id = i.org_id AND l.agent_id = i.agent_id
        WHERE i.org_id = ${orgId} AND i.person_id = ${personId}
          AND a.role = 'lead' AND a.retired_at IS NULL AND trim(i.body) <> ''
        ORDER BY i.agent_id`;
      const kept: Array<string> = [];
      for (const row of rows) {
        const trimmed = row.body.trim();
        if (trimmed === "" || trimmed.length > AVALON_AGENT_INSTRUCTIONS_MAX) continue;
        if (!(yield* safeToWrite("agent-instructions", trimmed, false))) continue;
        const agentInstruction: ImportAgentInstruction = {
          exporterHandle: exporter.handle,
          agent: row.agent,
          ...some("domain", row.domain),
          body: trimmed,
        };
        kept.push(line({ agentInstruction }));
      }
      return Stream.fromIterable(kept);
    }),
  );

  const lines = Stream.make(line(header)).pipe(
    Stream.concat(clientRows),
    Stream.concat(projectRows),
    Stream.concat(entryRows),
    Stream.concat(handoverExportRows),
    Stream.concat(agentInstructionRows),
  );
  const paths = new Set<string>();
  return zipStream(
    Stream.fromIterable<ZipEntry<SqlError.SqlError, never>>([
      { name: "README.txt", data: text(readme) },
      { name: EXPORT_RECORDS_FILE, data: lines.pipe(Stream.encodeText) },
      { name: "comments.jsonl", data: commentRows.pipe(Stream.encodeText) },
      { name: "contacts.jsonl", data: contactRows.pipe(Stream.encodeText) },
      { name: "people.jsonl", data: people.pipe(Stream.encodeText) },
    ]).pipe(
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
      Stream.concat(section("spaces", spacesFor(viewer))),
      Stream.concat(section("schedules", schedulesFor(viewer))),
      Stream.concat(section("numbers", numbersFor(viewer, missing))),
      Stream.concat(section("budgets", budgetsFor(viewer))),
      Stream.concat(section("links", linksFor(viewer))),
      Stream.concat(section("statements", statementsFor(viewer))),
      Stream.concat(section("agents", agentsFor(viewer))),
      Stream.concat(section("company", Stream.make(company))),
      Stream.concat(section("social-posts", socialPostsFor(orgId))),
      Stream.concat(
        section("project-members", projectMembersFor(orgId)).pipe(
          Stream.concat(section("assignments", assignmentsFor(orgId))),
          Stream.concat(section("number-series", numberSeriesFor(orgId))),
          Stream.concat(section("entry-history", entryHistoryFor(orgId))),
          Stream.concat(section("settings", settingsFor(viewer, missing))),
          Stream.concat(section("connections", connectionsFor(viewer))),
          Stream.concat(section("mail-rules", mailRulesFor(viewer))),
          Stream.concat(section("promises", promisesFor(viewer))),
          Stream.concat(section("file-history", fileHistoryFor(viewer, actor))),
        ),
      ),
      Stream.concat(companyLogo),
      Stream.concat(docEntries.pipe(Stream.concat(docHistory))),
      Stream.concat(companyFiles),
      // Last: the docs and entries above named the files.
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
const decodeCommentFiles = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AvalonAttachment)),
);
const text = (value: string) => Stream.make(new TextEncoder().encode(value));

/** The zip, after checking again that `personId` is owner-level in the org. */
export const exportZip = Effect.fn("AvalonExport.zip")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  if (!(yield* activeOwner(orgId, personId))) return yield* ownerOnly;
  const sql = yield* SqlClient.SqlClient;
  const [owner] = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(accessSql("p"))} = 'owner'
    ORDER BY p.access = 'owner' DESC, p.person_id LIMIT 1`;
  if (owner === undefined) return yield* ownerOnly;
  yield* checkExportSize(orgId, personId);
  return yield* make(orgId, personId, owner.personId);
}, workFailure);
