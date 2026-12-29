import { isKeyRequest } from "../chat/keySent.ts";
import {
  AVALON_DOC_KINDS,
  AvalonChatError,
  AvalonChatId,
  type AvalonDocKind,
  type AvalonDocLatestSlim,
  AvalonMessageId,
  AvalonDocFile,
  type AvalonDocOperation,
  type AvalonDocRow,
  type AvalonDocVersion,
  type AvalonDocVersionKind,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonRecordRelation,
  type AvalonWorkPrincipal,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { liveScopes } from "../access/liveScopes.ts";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonDocFiling } from "../files/docFiling.ts";
import { ownerLevel as isOwner, ownerLevelPeople, ownerLevelSql } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import {
  applyOperations,
  DOC_BODY_MAX,
  normalize,
  type Operation,
  replaceSectionByHand,
  rewriteRefusal,
  sectionsOf,
} from "./docBody.ts";
import { keepDocFiles } from "./docFiles.ts";
import { draftOnCard } from "../work/draftOpening.ts";
import type { Writer } from "./writer.ts";
import { fieldText, parseFields } from "../work/lists.ts";
import { guardPlaybook } from "../work/playbooks.ts";
import {
  actorOf,
  iso,
  principal,
  type RecordRow,
  toRecord,
  unavailable,
} from "../work/recordRows.ts";
import {
  AVALON_OWNER_LEVEL,
  MONEY_DOC_KINDS,
  PICTURE_DOC_ORIGIN,
  viewerOfPeople,
  type AvalonViewer,
} from "../work/teamView.ts";
import { SensitiveRefusal } from "../work/sensitiveReads.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import {
  docFileGone,
  docKeyedAs,
  docMoneyDocsOf,
  docOwnerOnlyNow,
  docPictureVersionSeen,
  docSeenBy,
  docsKeptByThemselves,
  docVersionOpen,
  docVisible,
} from "./access.ts";
import { linksTo, recordNamed, recordsHeld, recordsOpen } from "./homes.ts";
import { indexDoc } from "./search.ts";
import {
  createDoc,
  docDeletedOf,
  getDocById,
  getDocByKey,
  linkDoc,
  selectDocs,
  updateDoc,
} from "./store.ts";
import {
  clearLabelledItemReads,
  isDirectPersonHandEdit,
  markedHostSurvives,
  labelledReadByAgent,
  outsideStamp,
  renderSource,
  stampedTextSurvives,
} from "../lead/OutsideContent.ts";
import { privateTo } from "../connections/privateTurn.ts";

/**
 * Docs over `avalon_docs` and `avalon_doc_versions`: every version whole, links in `avalon_doc_links`,
 * change log in `avalon_doc_changes`, search in `avalon_doc_search`. Each write is one transaction.
 */

/** Who made a version and in answer to what, read from stored rows by the caller. */
export type Provenance = {
  readonly answered?: {
    readonly messageId: string;
    readonly author: AvalonWorkPrincipal;
  };
  readonly audience?: "owner_only" | "shared";
  /**
   * Stamp from an outside read during the writing turn (`string`), `null` to explicitly clear any
   * inherited outside label (e.g. a person's own edit), or `undefined` to preserve the prior one.
   */
  readonly outsideSource?: string | null;
};

export type SourceViewer = {
  readonly detailed: boolean;
  readonly reader?: string;
};

type VersionRow = {
  readonly version: number;
  readonly title: string;
  readonly body: string;
  readonly kind: AvalonDocVersionKind;
  readonly summary: string;
  readonly operationsJson: string;
  readonly baseVersion: number | null;
  readonly restoredFrom: number | null;
  readonly actorKind: string;
  readonly actorId: string | null;
  readonly via: AvalonDocVersion["provenance"]["via"];
  readonly wakeupId: string | null;
  readonly chatId: string | null;
  readonly answeredMessageId: string | null;
  readonly answeredAuthorKind: string | null;
  readonly answeredAuthorId: string | null;
  readonly audience: "owner_only" | "shared" | null;
  readonly bodyKind: "markdown" | "file";
  readonly fileJson: string | null;
  readonly outsideSource: string | null;
  readonly createdAt: number;
  readonly ownerOnly: number;
  readonly baseOwnerOnly: string | null;
  readonly restoredOwnerOnly: string | null;
};

const Operations = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ op: Schema.String, section: Schema.optional(Schema.String) })),
);
const encodeOperations = Schema.encodeEffect(Operations);
const decodeOperations = Schema.decodeUnknownOption(Operations);
const FileJson = Schema.fromJsonString(AvalonDocFile);
const encodeFile = Schema.encodeEffect(FileJson);
const decodeFile = Schema.decodeUnknownOption(FileJson);
const KNOWN_OPS: ReadonlyArray<AvalonDocOperation["op"]> = [
  "create",
  "replace_section",
  "insert_after",
  "append",
  "replace_phrase",
  "retitle",
  "rewrite",
  "restore",
];

const isChatError = Schema.is(AvalonChatError);
const failed = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Avalon Docs failed", {
            errorTag: error._tag,
            ...(isSqlError(error) ? { message: error.message } : {}),
          }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );
const transaction = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => failed(sql.withTransaction(effect)));

/** An agent's character is a doc found by this origin (`characters.ts`), changed on its page. */
export const CHARACTER_ORIGIN = STORED_ID.character;
/**
 * SQL for "version `v` is an agent's, written after outside text": a character in this state is
 * never carried as instructions (`characters.ts`), and an agent's change on top of it waits for a
 * tap. Only a person's own write (their page, or their tap on the card) clears it.
 */
export const agentAfterOutsideSql = (v: string) =>
  `(${v}.actor_kind = 'agent' AND (${v}.outside_source IS NOT NULL OR EXISTS (
    SELECT 1 FROM avalon_wakeup_outside_reads o WHERE o.org_id = ${v}.org_id AND o.wakeup_id = ${v}.wakeup_id)))`;
/** The company's What we sell is the doc with this origin; `offerings.ts` keeps the same, as a test pins. */
export const OFFERINGS_ORIGIN = STORED_ID.offerings;

/** What the person a draft was filed for, alone, hears once an owner kept it to owners only. */
export const privateNowLine = (key: string, owner: string) =>
  `${key} is private now: ${owner} kept it to owners only.`;
export const docNotFound = (key: string) =>
  new AvalonChatError({ reason: "not_found", message: `No doc ${key.slice(0, 40)}.` });
const fileOnly = (key: string) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: `${key} is a generated file, so its text isn't edited here. Make it again to change it; every version is kept.`,
  });
const stale = (key: string, latest: number) =>
  new AvalonChatError({
    reason: "conflict",
    message: `${key} is at version ${latest} now, so nothing was changed. Read it again.`,
  });

const ownerCol = (sql: SqlClient.SqlClient, a: string, col: string, as: string) =>
  sql`(SELECT CASE WHEN mv.owner_only = 0 THEN NULL WHEN mv.actor_kind = 'person' THEN mv.actor_id ELSE '' END
    FROM avalon_doc_versions mv WHERE mv.org_id = ${sql.literal(a)}.org_id AND mv.record_id = ${sql.literal(a)}.record_id AND mv.version = ${sql.literal(a)}.${sql.literal(col)}) AS ${sql.literal(`"${as}"`)}`;
const ownerCols = (sql: SqlClient.SqlClient, a: string) =>
  sql`${sql.literal(a)}.owner_only AS "ownerOnly", ${ownerCol(sql, a, "base_version", "baseOwnerOnly")}, ${ownerCol(sql, a, "restored_from", "restoredOwnerOnly")}`;
const selectVersion = (sql: SqlClient.SqlClient) => sql`SELECT pv.version, pv.title, pv.body,
    pv.kind, pv.summary, pv.operations_json AS "operationsJson", pv.base_version AS "baseVersion",
    pv.restored_from AS "restoredFrom", pv.actor_kind AS "actorKind", pv.actor_id AS "actorId",
    pv.via, pv.wakeup_id AS "wakeupId", pv.chat_id AS "chatId",
    pv.answered_message_id AS "answeredMessageId", pv.answered_author_kind AS "answeredAuthorKind",
    pv.answered_author_id AS "answeredAuthorId", pv.audience, pv.body_kind AS "bodyKind",
    pv.file_json AS "fileJson", pv.outside_source AS "outsideSource", pv.created_at AS "createdAt",
    ${ownerCols(sql, "pv")}
  FROM avalon_doc_versions pv`;

export const toVersionFor = (row: VersionRow, viewer?: SourceViewer): AvalonDocVersion => {
  const below = viewer !== undefined && !viewer.detailed;
  const hideMarked = (by: string | null) =>
    below && by !== null && (viewer.reader === undefined || by !== viewer.reader);
  const hidden =
    below && row.ownerOnly === 1 && (row.actorKind !== "person" || row.actorId !== viewer.reader);
  const hideBase = hidden || hideMarked(row.baseOwnerOnly);
  const hideRestored = hidden || hideMarked(row.restoredOwnerOnly);
  const answeredBy = principal(row.answeredAuthorKind, row.answeredAuthorId);
  const file =
    row.bodyKind === "file" && row.fileJson !== null
      ? Option.getOrUndefined(decodeFile(row.fileJson))
      : undefined;
  const afterReading =
    row.outsideSource === null
      ? undefined
      : renderSource(row.outsideSource, viewer?.detailed ?? false, viewer?.reader);
  const out: AvalonDocVersion = {
    ...(file === undefined ? {} : { file }),
    ...(afterReading === undefined ? {} : { afterReading }),
    ...(hideBase && row.version > 1 ? { hasPrevious: false } : {}),
    version: row.version,
    at: iso(row.createdAt),
    kind: row.kind,
    title: row.title as AvalonDocVersion["title"],
    summary: hidden ? "" : row.summary,
    baseVersion: hideBase ? null : row.baseVersion,
    restoredFrom: hideRestored ? null : row.restoredFrom,
    operations: Option.getOrElse(decodeOperations(row.operationsJson), () => []).flatMap(
      (operation): ReadonlyArray<AvalonDocOperation> =>
        KNOWN_OPS.includes(operation.op as AvalonDocOperation["op"])
          ? [
              {
                op: operation.op as AvalonDocOperation["op"],
                ...(operation.section === undefined ? {} : { section: operation.section }),
              },
            ]
          : [],
    ),
    chars: row.body.length,
    provenance: {
      by: actorOf(row.actorKind, row.actorId),
      via: row.via,
      wakeupId: row.wakeupId,
      chatId: row.chatId === null ? null : AvalonChatId.make(row.chatId),
      answered:
        row.answeredMessageId === null || answeredBy === null
          ? null
          : { messageId: AvalonMessageId.make(row.answeredMessageId), author: answeredBy },
      audience: row.audience,
    },
  };
  return hidden ? { ...out, operations: [] } : out;
};
export const toVersion = (row: VersionRow): AvalonDocVersion => toVersionFor(row);

/** A version of a doc in this org; the latest when `version` is absent. */
export const versionOf = Effect.fn("AvalonDocs.version")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  version?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<VersionRow>`${selectVersion(sql)}
    WHERE pv.org_id = ${orgId} AND pv.record_id = ${recordId}
      AND (${version ?? null} IS NULL OR pv.version = ${version ?? null})
    ORDER BY pv.version DESC LIMIT 1`;
  return row;
});

/**
 * Whose view a write finds its doc and links in: a turn's people or a teammate on their own
 * screen, so what they can't see is no doc at all before anything of it is read; else everything.
 */
const writerSees = (writer: Writer): AvalonViewer =>
  writer.view !== undefined
    ? viewerOfPeople(writer.view.people)
    : writer.teammate === true && writer.actor._tag === "person"
      ? viewerOfPeople([writer.actor.personId])
      : AVALON_OWNER_LEVEL;

/** A doc by key or id, in `avalon_docs`; anything else, another org's included, is unknown. */
export const docRow = Effect.fn("AvalonDocs.row")(function* (
  orgId: AvalonOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
  /**
   * For a person, a doc they may not see is no doc at all (`docOpen`); for a keyed viewer, so is
   * one a key never carries (`docKeyedAs`).
   */
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const row =
    "key" in ref ? yield* getDocByKey(orgId, ref.key) : yield* getDocById(orgId, ref.recordId);
  const hidden =
    row !== undefined &&
    ((viewer._tag === "people" && !(yield* docVisible(orgId, viewer.people, row.recordId))) ||
      (viewer.keyed === true &&
        (yield* sql`SELECT 1 FROM avalon_docs r WHERE r.org_id = ${orgId}
          AND r.record_id = ${row.recordId} AND NOT ${docKeyedAs(sql, viewer)}`).length > 0));
  if (hidden && viewer._tag === "people" && viewer.keyed !== true && viewer.people.length === 1) {
    const [kept] = yield* privateNow(sql, orgId, row.recordId, viewer.people[0]!);
    if (kept !== undefined)
      return yield* new AvalonChatError({
        reason: "not_found",
        privateNow: { by: kept.name },
        message: privateNowLine(row.key, kept.name),
      });
  }
  if (row === undefined || hidden)
    return yield* docNotFound("key" in ref ? ref.key : "with that id");
  return row;
});

/**
 * Who labelled `recordId` for owners only, when it is a live doc filed as `personId`'s own draft:
 * they knew it existed, so they alone hear it went private. Anyone else still finds no doc.
 */
const privateNow = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  recordId: string,
  personId: AvalonPersonId,
) =>
  sql<{ name: string }>`SELECT p.display_name AS name FROM avalon_docs r
    JOIN avalon_people p ON p.org_id = r.org_id AND p.person_id = r.marked_by_person_id
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND r.state <> 'dropped' AND r.sensitive = 1
      AND json_extract(r.fields_json, '$.draftFor') = ${personId}
      AND r.marked_by_person_id <> ${personId}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY r.record_id LIMIT 1`;

const versionAudience = (
  sql: SqlClient.SqlClient,
  viewer: AvalonViewer,
  row: Pick<RecordRow, "originKey">,
) =>
  viewer._tag === "ownerLevel"
    ? sql`1 = 1`
    : viewer.people.length === 0
      ? sql`0 = 1`
      : sql.and(
          viewer.people.map((p) =>
            row.originKey.startsWith(PICTURE_DOC_ORIGIN)
              ? sql`(${docVersionOpen(sql, p)} AND ${docPictureVersionSeen(sql, p)})`
              : docVersionOpen(sql, p),
          ),
        );

/** Which of a doc's versions `viewer` reads: all for owners, unmarked versions below owner level. */
export const versionsSeen = Effect.fn("AvalonDocs.versionsSeen")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  row: Pick<RecordRow, "recordId" | "originKey">,
) {
  if (viewer._tag === "ownerLevel") return (_version: number) => true;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ version: number }>`SELECT pv.version FROM avalon_doc_versions pv
    JOIN avalon_docs r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
    WHERE pv.org_id = ${orgId} AND pv.record_id = ${row.recordId}
      AND ${versionAudience(sql, viewer, row)}
    ORDER BY pv.version`;
  const seen = new Set(rows.map((one) => one.version));
  return (version: number) => seen.has(version);
});

export const versionsSinceLooked = Effect.fn("AvalonLooks.docChanges")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  row: Pick<RecordRow, "recordId" | "originKey">,
  viewer: AvalonViewer,
  mark: number,
  latest: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const visible = sql`FROM avalon_doc_versions pv
    JOIN avalon_docs r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
    WHERE pv.org_id = ${orgId} AND pv.record_id = ${row.recordId}
      AND pv.version <= ${latest} AND ${versionAudience(sql, viewer, row)}`;
  const [base] = yield* sql<{ version: number | null }>`SELECT MAX(pv.version) AS version
    ${visible} AND pv.created_at <= ${mark}`;
  if (base?.version == null) return undefined;
  const rows = yield* sql<
    Pick<
      VersionRow,
      "version" | "createdAt" | "kind" | "summary" | "actorKind" | "actorId" | "outsideSource"
    > & {
      total: number;
      askedBy: string | null;
    }
  >`SELECT pv.version, pv.created_at AS "createdAt", pv.kind, pv.summary,
      pv.actor_kind AS "actorKind", pv.actor_id AS "actorId",
      pv.outside_source AS "outsideSource",
      CASE WHEN pv.actor_kind = 'agent' AND pv.answered_author_kind = 'person'
        AND pv.answered_message_id IS NOT NULL THEN pv.answered_author_id END AS "askedBy",
      COUNT(*) OVER () AS total
    ${visible} AND pv.created_at > ${mark}
      AND NOT (pv.actor_kind = 'person' AND pv.actor_id IS ${personId})
    ORDER BY pv.version DESC LIMIT 3`;
  const first = rows[0];
  if (first === undefined) return undefined;
  return {
    total: first.total,
    from: base.version,
    versions: rows.map((row): AvalonDocLatestSlim => ({
      version: row.version,
      at: iso(row.createdAt),
      kind: row.kind,
      summary: row.summary,
      provenance: { by: actorOf(row.actorKind, row.actorId) },
      ...(row.askedBy === null ? {} : { askedBy: AvalonPersonId.make(row.askedBy) }),
      ...(row.outsideSource === null
        ? {}
        : {
            afterReading: renderSource(row.outsideSource, viewer._tag === "ownerLevel", personId),
          }),
    })),
  };
});

/** A doc's kind as stored; one stored before kinds, or by no one, is `other`. */
export const kindOf = (row: Pick<RecordRow, "category">): AvalonDocKind =>
  AVALON_DOC_KINDS.find((kind) => kind === row.category) ?? "other";
/** Filed as the company's own: its `home` field, and no client or project. */
export const isCompanyDoc = (row: Pick<RecordRow, "fieldsJson" | "partyId" | "projectId">) =>
  row.partyId === null &&
  row.projectId === null &&
  fieldText(parseFields(row.fieldsJson), "home") === "company";
const COMPANY_HOME = { home: "company" } as const;

const onlyOwnerFiles = new AvalonChatError({
  reason: "not_allowed",
  message: "Only the owner can file this document",
});

type Filed = Pick<RecordRow, "recordId" | "partyId" | "projectId">;
/**
 * What this person's filing of these docs turns on: the projects they may change among those the docs
 * are in and `into`, and the docs an agent wrote at their ask.
 */
export const projectFilingOf = Effect.fn("AvalonDocs.projectFilingOf")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rows: ReadonlyArray<Filed>,
  into?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const open = yield* recordsHeld(orgId, personId, [...rows.map((row) => row.projectId), into]);
  // An agent's unfiled doc is theirs when the server recorded them as its turn's asker.
  const asked = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId" FROM avalon_docs
      WHERE org_id = ${orgId} AND project_id IS NULL AND party_id IS NULL
        AND created_by_kind = 'agent' AND asked_by_person_id = ${personId}
      ORDER BY record_id`;
  // A doc filed under a client goes only to a project of that client.
  const fits = new Set<string>();
  if (into !== undefined)
    for (const { partyId } of rows)
      if (partyId !== null && (yield* linksTo(orgId, into, partyId))) fits.add(partyId);
  return { personId, open, into, fits, asked: new Set(asked.map((row) => row.recordId)) };
});

export type ProjectFiling = Effect.Success<ReturnType<typeof projectFilingOf>>;

/** Whether this person may file the doc in the project asked about, or with none, in some project. */
export const projectFilingAllowed = (row: RecordRow, filing: ProjectFiling | undefined) => {
  if (filing === undefined) return false;
  const kind = kindOf(row);
  const { personId, open, into, fits, asked } = filing;
  const draftFor = fieldText(parseFields(row.fieldsJson), "draftFor");
  if (
    row.state === "dropped" ||
    row.sensitive !== 0 ||
    row.inheritedSensitive !== 0 ||
    special(row) ||
    isCompanyDoc(row) ||
    (draftFor !== null && draftFor !== personId) ||
    kind === "policy" ||
    kind === "playbook" ||
    MONEY_DOC_KINDS.includes(kind)
  )
    return false;
  const theirs =
    row.createdByKind === "person"
      ? row.createdById === personId
      : row.createdByKind === "agent" && asked.has(row.recordId);
  if (row.projectId === null ? row.partyId !== null || !theirs : !open.has(row.projectId))
    return false;
  return into === undefined || (open.has(into) && (row.partyId === null || fits.has(row.partyId)));
};

export const toDocRow = (
  row: RecordRow,
  latest: VersionRow,
  now: number,
  viewer?: SourceViewer,
): AvalonDocRow => {
  const record = toRecord(row, now);
  return {
    recordId: record.recordId,
    key: record.key,
    title: record.title,
    owner: record.owner,
    ...(record.party === undefined ? {} : { party: record.party }),
    ...(record.project === undefined ? {} : { project: record.project }),
    kind: kindOf(row),
    ...(isCompanyDoc(row) ? { company: true as const } : {}),
    sensitive: record.sensitive,
    ...(record.sensitiveInherited === true ? { sensitiveInherited: true as const } : {}),
    ...(record.shared === true ? { shared: true as const } : {}),
    archived: row.state === "dropped",
    bodyKind: latest.bodyKind,
    latest: toVersionFor(latest, viewer),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    rev: record.rev,
  };
};

/** A refusal about a sensitive doc quotes it (its text, its sections): reading it, as a read is. */
const refusedOn = (row: RecordRow, error: AvalonChatError) =>
  row.sensitive === 1 || row.inheritedSensitive === 1
    ? new SensitiveRefusal({ reason: error.reason, message: error.message })
    : error;

const tooLong = (length: number) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: `A doc holds at most ${DOC_BODY_MAX} characters; this is ${length}.`,
  });

const insertVersion = Effect.fn("AvalonDocs.insertVersion")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  writer: Writer,
  provenance: Provenance,
  version: {
    readonly version: number;
    readonly title: string;
    readonly body: string;
    readonly kind: AvalonDocVersionKind;
    readonly summary: string;
    readonly operations: ReadonlyArray<AvalonDocOperation>;
    readonly baseVersion: number | null;
    readonly restoredFrom?: number;
    readonly originKey: string;
    readonly now: number;
    readonly file?: AvalonDocFile;
    readonly outsideSource?: string | null;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const file = version.file;
  const actorId =
    writer.actor._tag === "agent"
      ? writer.actor.agentId
      : writer.actor._tag === "person"
        ? writer.actor.personId
        : null;
  const answered = provenance.answered;
  const outsideSource =
    version.outsideSource !== undefined
      ? version.outsideSource
      : (provenance.outsideSource ?? writer.outside ?? null);
  if (file === undefined)
    yield* keepDocFiles(orgId, recordId, writer, version.body, outsideSource, version.originKey);
  yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
      summary, operations_json, base_version, restored_from, actor_kind, actor_id, via, wakeup_id,
      chat_id, answered_message_id, answered_author_kind, answered_author_id, audience, origin_key,
      created_at, file_json, file_attachment_id, worker_id, outside_source)
    VALUES (${orgId}, ${recordId}, ${version.version}, ${file === undefined ? "markdown" : "file"},
      ${version.body}, ${version.title},
      ${version.kind}, ${version.summary}, ${yield* encodeOperations(version.operations)},
      ${version.baseVersion}, ${version.restoredFrom ?? null}, ${writer.actor._tag}, ${actorId},
      ${writer.via}, ${writer.wakeupId ?? null}, ${writer.chatId ?? null},
      ${answered?.messageId ?? null}, ${answered?.author._tag ?? null},
      ${answered === undefined ? null : answered.author._tag === "person" ? answered.author.personId : answered.author.agentId},
      ${provenance.audience ?? null}, ${version.originKey}, ${version.now},
      ${file === undefined ? null : yield* encodeFile(file)}, ${file?.attachmentId ?? null},
      ${file?.workerId ?? null}, ${outsideSource})`;
  // What a doc's versions are (mail, a made file, an owner-only turn) is part of where it is.
  yield* liveScopes(sql).followDocFacts(orgId, [recordId]);
  yield* sql`UPDATE avalon_doc_versions SET owner_only = 1
    WHERE org_id = ${orgId} AND record_id = ${recordId} AND version = ${version.version}
      AND EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = ${orgId}
        AND r.record_id = ${recordId} AND ${docOwnerOnlyNow(sql)})`;
  yield* (yield* AvalonDocFiling).written(orgId, recordId);
});

/** The version an identical earlier call made, so a retry returns it and changes nothing. */
const madeBy = Effect.fn("AvalonDocs.madeBy")(function* (orgId: AvalonOrgId, originKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ recordId: string; version: number }>`SELECT record_id AS "recordId",
      version FROM avalon_doc_versions WHERE org_id = ${orgId} AND origin_key = ${originKey}
    ORDER BY version LIMIT 1`;
  return row;
});

export type Written = {
  readonly row: RecordRow;
  readonly version: VersionRow;
  readonly created: boolean;
};

const settle = Effect.fn("AvalonDocs.settle")(function* (orgId: AvalonOrgId, recordId: string) {
  const row = yield* getDocById(orgId, recordId);
  const version = yield* versionOf(orgId, recordId);
  if (row === undefined || version === undefined) return yield* unavailable;
  return { row, version };
});

/**
 * Kinds that carry prices or terms: private from the start. Any other doc is private only by its
 * own label, never by what the turn that wrote it had read; agents keep prices out of the rest.
 */
const moneyKind = (kind: AvalonDocKind | undefined) =>
  kind !== undefined && MONEY_DOC_KINDS.includes(kind);

export const create = Effect.fn("AvalonDocs.create")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  input: {
    readonly title: string;
    readonly body: string;
    readonly owner: AvalonWorkPrincipal;
    readonly summary: string;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly kind?: AvalonDocKind;
    /** The company's own; ignored with a client or project. */
    readonly company?: boolean;
    readonly sensitive?: boolean;
    readonly originKey: string;
    readonly source?: { readonly chatId: AvalonChatId; readonly messageId: AvalonMessageId };
  },
) {
  const body = normalize(input.body);
  const company =
    input.company === true &&
    (input.partyId ?? null) === null &&
    (input.projectId ?? null) === null;
  if (body.length > DOC_BODY_MAX) return yield* tooLong(body.length);
  return yield* transaction(
    Effect.gen(function* () {
      const sensitive = input.sensitive ?? moneyKind(input.kind);
      const { row, created } = yield* createDoc(orgId, writer, {
        originKey: input.originKey,
        title: input.title,
        owner: input.owner,
        ...(input.partyId === undefined ? {} : { partyId: input.partyId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.kind === undefined ? {} : { category: input.kind }),
        ...(company ? { fields: COMPANY_HOME } : {}),
        ...(sensitive ? { sensitive: true } : {}),
        ...(input.source === undefined ? {} : { source: input.source }),
      });
      if (!created) return { ...(yield* settle(orgId, row.recordId)), created };
      const now = yield* Clock.currentTimeMillis;
      yield* insertVersion(orgId, row.recordId, writer, provenance, {
        version: 1,
        title: input.title,
        body,
        kind: "created",
        summary: input.summary,
        operations: [{ op: "create" }],
        baseVersion: null,
        originKey: input.originKey,
        now,
      });
      yield* guardPlaybook(orgId, row.recordId);
      yield* indexDoc(orgId, row.recordId);
      return { ...(yield* settle(orgId, row.recordId)), created };
    }),
  );
});

/**
 * Whether `candidateBody` still holds outside-stamped text from prior versions since the last
 * unlabelled version. On a person's direct hand edit, changing a section counts as theirs once no
 * host the stamped text named is left in it; on the agent path, the label stays while any stamped
 * line or paragraph survives.
 */
const hasUnreplacedOutsideSection = Effect.fn("AvalonDocs.hasUnreplacedOutsideSection")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  candidateBody: string,
  agentPath: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    body: string;
    outsideSource: string | null;
    actorKind: string;
    originKey: string;
    turnOutside: number;
  }>`SELECT v.body, v.outside_source AS "outsideSource", v.actor_kind AS "actorKind",
      v.origin_key AS "originKey",
      EXISTS (
        SELECT 1 FROM avalon_wakeup_outside_reads wor
        WHERE wor.org_id = v.org_id AND wor.wakeup_id = v.wakeup_id
      ) AS "turnOutside"
    FROM avalon_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id = ${recordId}
    ORDER BY v.version ASC`;
  const nonEmptySections = (body: string) =>
    sectionsOf(body).filter((section) => section.text.trim() !== "");
  const outside = new Map<string, { readonly hash: string; readonly text: string }>();
  let prevHashes = new Map<string, string>();
  let prevOutside: string | null = null;
  for (const row of rows) {
    const currentList = nonEmptySections(row.body);
    const currentHashes = new Map(currentList.map((s) => [s.id, s.hash] as const));
    if (row.outsideSource === null) {
      outside.clear();
    } else if (prevOutside === null || row.outsideSource !== prevOutside || row.turnOutside === 1) {
      for (const section of currentList)
        if (prevHashes.get(section.id) !== section.hash)
          outside.set(section.id, { hash: section.hash, text: section.text });
    } else if (isDirectPersonHandEdit(row.actorKind, isKeyRequest(row.originKey))) {
      for (const [id, entry] of outside)
        if (currentHashes.get(id) !== entry.hash && !markedHostSurvives(entry.text, row.body))
          outside.delete(id);
    }
    prevHashes = currentHashes;
    prevOutside = row.outsideSource;
  }
  if (outside.size === 0) return false;
  if (agentPath) {
    return [...outside.values()].some((entry) => stampedTextSurvives(entry.text, candidateBody));
  }
  const candidateHashes = new Set(nonEmptySections(candidateBody).map((s) => s.hash));
  return [...outside.values()].some(
    (entry) => candidateHashes.has(entry.hash) || markedHostSurvives(entry.text, candidateBody),
  );
});

/** An agent's change to a character that `revise` held for the owner's tap instead of writing. */
export type HeldWrite = {
  readonly row: RecordRow;
  readonly version: VersionRow;
  readonly created: false;
  readonly held: {
    /** The outside text the turn read, null for someone's private mail; left out when none. */
    readonly after?: string | null;
    readonly title: string;
    readonly body: string;
    readonly summary: string;
  };
};
export const isHeld = (written: object): written is HeldWrite => "held" in written;

/**
 * An agent's change to a character always waits for a holder's tap, even when the owner typed it.
 * The card names what the turn read: outside text or a person's private mail, or what a version it
 * builds on read.
 */
const characterHeld = Effect.fn("AvalonDocs.characterHeld")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  row: RecordRow,
  current: VersionRow,
) {
  if (writer.actor._tag !== "agent" || !row.originKey.startsWith(CHARACTER_ORIGIN))
    return undefined;
  if (typeof provenance.outsideSource === "string") return { after: provenance.outsideSource };
  const sql = yield* SqlClient.SqlClient;
  if (writer.wakeupId !== undefined) {
    const turn = { orgId, wakeupId: writer.wakeupId };
    const stamp = yield* outsideStamp(turn);
    if (stamp !== undefined) return { after: stamp };
    if ((yield* privateTo(turn)) !== null) return { after: null };
  }
  const [built] = yield* sql<{ outsideSource: string | null }>`SELECT v.outside_source AS
      "outsideSource" FROM avalon_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id = ${row.recordId} AND v.version = ${current.version}
      AND ${sql.literal(agentAfterOutsideSql("v"))}`;
  return built === undefined ? {} : { after: built.outsideSource };
});

/** A new version from the current one, logged on the entry; `title` renames it with it. */
const revise = Effect.fn("AvalonDocs.revise")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  row: RecordRow,
  current: VersionRow,
  next: {
    readonly title: string;
    readonly body: string;
    readonly kind: AvalonDocVersionKind;
    readonly summary: string;
    readonly operations: ReadonlyArray<AvalonDocOperation>;
    readonly restoredFrom?: number;
    readonly originKey: string;
    readonly file?: AvalonDocFile;
    readonly outsideSource?: string | null;
  },
) {
  const held = yield* characterHeld(orgId, writer, provenance, row, current);
  // Nothing is written: the caller shows the owner the change on a card, which applies it.
  if (held !== undefined) {
    const kept: HeldWrite = {
      row,
      version: current,
      created: false,
      held: { ...held, title: next.title, body: next.body, summary: next.summary },
    };
    return kept;
  }
  const now = yield* Clock.currentTimeMillis;
  const version = current.version + 1;
  const requestedOutside =
    next.outsideSource !== undefined ? next.outsideSource : provenance.outsideSource;
  const isHandEdit = isDirectPersonHandEdit(
    writer.actor._tag,
    isKeyRequest(next.originKey) || (yield* CodingAgentCall) !== undefined,
  );
  const readByAgent =
    !isHandEdit &&
    writer.actor._tag === "agent" &&
    (yield* labelledReadByAgent({ orgId, agentId: writer.actor.agentId }, "doc", row.recordId));
  const outsideSource =
    requestedOutside === null
      ? current.outsideSource !== null &&
        next.kind !== "restored" &&
        next.file === undefined &&
        (readByAgent ||
          (yield* hasUnreplacedOutsideSection(orgId, row.recordId, next.body, !isHandEdit)))
        ? current.outsideSource
        : null
      : requestedOutside !== undefined
        ? requestedOutside
        : current.outsideSource;
  yield* insertVersion(orgId, row.recordId, writer, provenance, {
    ...next,
    version,
    baseVersion: current.version,
    now,
    outsideSource,
  });
  if (current.outsideSource !== null && outsideSource === null)
    yield* clearLabelledItemReads(orgId, "doc", row.recordId);
  yield* updateDoc(
    orgId,
    writer,
    row.key,
    next.title === row.title ? {} : { title: next.title },
    undefined,
    [{ field: "version", from: String(current.version), to: String(version) }],
  );
  yield* guardPlaybook(orgId, row.recordId);
  if (next.file === undefined)
    yield* refreshCards(orgId, row.recordId, { text: next.body, version, key: row.key });
  return { ...(yield* settle(orgId, row.recordId)), created: true };
});

/** A draft's cards take its new text, and open chats read them again as they may see them now. */
export const refreshCards = Effect.fn("AvalonDocs.refreshCards")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  next?: { readonly text: string; readonly version: number; readonly key: string },
) {
  const chats = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isSome(chats))
    yield* chats.value.refreshDocCards({
      orgId,
      recordId,
      ...(next === undefined ? {} : draftOnCard(next.text, next.version, next.key)),
    });
});

/** The same call again in the same turn returns what it made; anything else starts fresh. */
const retried = Effect.fn("AvalonDocs.retried")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  originKey: string,
) {
  const made = yield* madeBy(orgId, originKey);
  if (made === undefined) return undefined;
  if (made.recordId !== recordId)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "That retry names another doc.",
    });
  const row = yield* getDocById(orgId, recordId);
  const version = yield* versionOf(orgId, recordId, made.version);
  if (row === undefined || version === undefined) return yield* unavailable;
  return { row, version, created: false };
});

export const edit = Effect.fn("AvalonDocs.edit")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  ref: { readonly key: string },
  input: {
    readonly operations: ReadonlyArray<Operation>;
    readonly summary: string;
    readonly originKey: string;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, ref, writerSees(writer));
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      if (current.bodyKind === "file") return yield* fileOnly(row.key);
      const applied = applyOperations(current.body, row.title, input.operations);
      if (applied._tag === "refused") return yield* refusedOn(row, applied.error);
      // Every operation already holds: a retry of an edit that landed, so nothing to write.
      if (applied.body === current.body && applied.title === row.title)
        return { row, version: current, created: false };
      return yield* revise(orgId, writer, provenance, row, current, {
        title: applied.title,
        body: applied.body,
        kind: "edited",
        summary: input.summary,
        operations: applied.ops,
        originKey: input.originKey,
      });
    }),
  );
});

export const rewrite = Effect.fn("AvalonDocs.rewrite")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  ref: { readonly key: string },
  input: {
    readonly body: string;
    readonly baseVersion: number;
    readonly summary: string;
    readonly originKey: string;
  },
) {
  const body = normalize(input.body);
  if (body.length > DOC_BODY_MAX) return yield* tooLong(body.length);
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, ref, writerSees(writer));
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      if (current.bodyKind === "file") return yield* fileOnly(row.key);
      if (current.version !== input.baseVersion) return yield* stale(row.key, current.version);
      const refused = rewriteRefusal(current.body, body);
      if (refused !== undefined) return yield* refusedOn(row, refused);
      return yield* revise(orgId, writer, provenance, row, current, {
        title: row.title,
        body,
        kind: "rewritten",
        summary: input.summary,
        operations: [{ op: "rewrite" }],
        originKey: input.originKey,
      });
    }),
  );
});

/** The owner's whole new text from the host, with none of the agent rewrite's refusals. */
export const replaceBody = Effect.fn("AvalonDocs.replaceBody")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  ref: { readonly key: string },
  input: {
    readonly body: string;
    readonly summary: string;
    readonly originKey: string;
    /** Writes only while the doc is still at this version; otherwise nothing changes. */
    readonly atVersion?: number;
  },
) {
  const body = normalize(input.body);
  if (body.length > DOC_BODY_MAX) return yield* tooLong(body.length);
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, ref, AVALON_OWNER_LEVEL);
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      if (current.bodyKind === "file") return yield* fileOnly(row.key);
      if (
        current.body === body ||
        (input.atVersion !== undefined && current.version !== input.atVersion)
      )
        return { row, version: current, created: false };
      return yield* revise(orgId, writer, provenance, row, current, {
        title: row.title,
        body,
        kind: "rewritten",
        summary: input.summary,
        operations: [{ op: "rewrite" }],
        originKey: input.originKey,
      });
    }),
  );
});

const moneyDocOwners = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Only an owner changes, renames or deletes a quote, proposal or invoice doc. Nothing was changed.",
});

const notHandEditor = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Only an owner, the person it was written for or someone on the doc's project can change this doc by hand. Suggest a change instead; nothing was changed.",
});
const characterByHand = new AvalonChatError({
  reason: "invalid_state",
  message: "This is an agent's character. Change it on the agent's page; nothing was changed.",
});
const sectionMoved = new AvalonChatError({
  reason: "conflict",
  message:
    "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.",
});

const hasFiles = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
  holds(orgId, personId, "files").pipe(Effect.mapError(() => unavailable));

/**
 * Who may change a doc by hand (D3): owner level, anyone on its project, or while it is unfiled
 * the person an agent wrote it for. Never a playbook, or one with money, below the owner level.
 */
const handAuthorRefusal = Effect.fn("AvalonDocs.handAuthorRefusal")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ownerLevel: boolean,
  row: Pick<
    RecordRow,
    "recordId" | "key" | "originKey" | "partyId" | "projectId" | "category" | "fieldsJson"
  >,
) {
  if (row.originKey.startsWith(CHARACTER_ORIGIN)) return characterByHand;
  if (ownerLevel) return undefined;
  if (kindOf(row) === "playbook" || row.originKey === OFFERINGS_ORIGIN || isCompanyDoc(row))
    return notHandEditor;
  const sql = yield* SqlClient.SqlClient;
  const theirs =
    row.projectId === null
      ? (yield* sql`SELECT 1 FROM avalon_docs WHERE org_id = ${orgId} AND record_id = ${row.recordId}
          AND party_id IS NULL AND created_by_kind = 'agent'
          AND asked_by_person_id = ${personId}`).length > 0
      : (yield* recordsHeld(orgId, personId, [row.projectId])).has(row.projectId);
  if (!theirs) return notHandEditor;
  return (yield* docMoneyDocsOf(orgId, [row.recordId])).size === 0 ? undefined : moneyDocOwners;
});

/**
 * Why this person may not change this doc's text by hand, from stored rows (D3); undefined when
 * they may. The owner level may change any text doc they read but an agent's character, which its
 * page changes; anyone else only one filed under a project they are on now, never a playbook or What
 * we sell: those steer agents past the project, for its client or the whole company.
 */
export const handRefusal = Effect.fn("AvalonDocs.handRefusal")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ownerLevel: boolean,
  row: Pick<
    RecordRow,
    "recordId" | "key" | "originKey" | "partyId" | "projectId" | "category" | "fieldsJson"
  >,
  latest: Pick<VersionRow, "bodyKind">,
) {
  if (row.originKey.startsWith(CHARACTER_ORIGIN)) return characterByHand;
  if (latest.bodyKind === "file") return fileOnly(row.key);
  return yield* handAuthorRefusal(orgId, personId, ownerLevel, row);
});

/**
 * A person changes one section by hand (D3), as a new version through `revise`. Who may is read
 * here, in the write's transaction, from stored rows only: the caller's kind, the doc and who is
 * on its project. A doc they can't read is no doc at all; a teammate's write also passes `teamGuard`.
 */
export const editSectionByHand = Effect.fn("AvalonDocs.editSectionByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
  input: {
    readonly section: string;
    readonly hash: string;
    readonly text: string;
    readonly originKey: string;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const ownerLevel = yield* isOwner(orgId, personId);
      const row = yield* docRow(
        orgId,
        ref,
        ownerLevel ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]),
      );
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      const refused = yield* handRefusal(orgId, personId, ownerLevel, row, current);
      if (refused !== undefined) return yield* refused;
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const section = sectionsOf(current.body).find((one) => one.id === input.section);
      if (section === undefined || section.hash !== input.hash) return yield* sectionMoved;
      const applied = replaceSectionByHand(current.body, section.id, input.text);
      if (applied._tag === "refused") return yield* applied.error;
      if (applied.body === current.body) return { row, version: current, created: false };
      const writer: Writer = {
        actor: { _tag: "person", personId },
        via: "owner",
        askedBy: personId,
        ...(ownerLevel ? {} : { teammate: true }),
      };
      return yield* revise(
        orgId,
        writer,
        isDirectPersonHandEdit(
          "person",
          isKeyRequest(input.originKey) || (yield* CodingAgentCall) !== undefined,
        )
          ? { outsideSource: null }
          : {},
        row,
        current,
        {
          title: row.title,
          body: applied.body,
          kind: "edited",
          summary: `Changed ${section.id === "top" ? "the introduction" : `"${section.title}"`} ${
            isKeyRequest(input.originKey) ? "through their coding agent" : "by hand"
          }`,
          operations: [{ op: "replace_section", section: section.id }],
          originKey: input.originKey,
        },
      );
    }),
  );
});

/**
 * A person renames a doc from Files, as a new version so history keeps the old title. Who may is
 * `handRefusal`'s rule, read in the write's transaction; the same title again changes nothing.
 */
export const retitleByHand = Effect.fn("AvalonDocs.retitleByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
  input: { readonly title: string; readonly fileName?: string; readonly originKey: string },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const ownerLevel = yield* isOwner(orgId, personId);
      const row = yield* docRow(
        orgId,
        ref,
        ownerLevel ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]),
      );
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      const canOrganise = ownerLevel || (yield* hasFiles(orgId, personId));
      const refused = yield* handAuthorRefusal(orgId, personId, canOrganise, row);
      if (refused !== undefined) return yield* refused;
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const writer: Writer = {
        actor: { _tag: "person", personId },
        via: "owner",
        askedBy: personId,
        ...(canOrganise ? {} : { teammate: true }),
      };
      if (current.bodyKind === "file") {
        const file =
          current.fileJson === null
            ? undefined
            : Option.getOrUndefined(decodeFile(current.fileJson));
        if (file === undefined) return yield* fileOnly(row.key);
        const nextName = (input.fileName ?? input.title).trim();
        if (nextName === "") return yield* fileOnly(row.key);
        if (nextName === file.name) return { row, version: current, created: false };
        return yield* revise(orgId, writer, {}, row, current, {
          title: nextName,
          body: current.body,
          kind: "edited",
          summary: `Renamed it "${nextName}"`,
          operations: [{ op: "retitle" }],
          originKey: input.originKey,
          file: { ...file, name: nextName },
        });
      }
      const applied = applyOperations(current.body, row.title, [
        { op: "retitle", title: input.title },
      ]);
      if (applied._tag === "refused") return yield* refusedOn(row, applied.error);
      if (applied.title === row.title) return { row, version: current, created: false };
      return yield* revise(orgId, writer, {}, row, current, {
        title: applied.title,
        body: current.body,
        kind: "edited",
        summary: `Renamed it "${applied.title}"`,
        operations: applied.ops,
        originKey: input.originKey,
      });
    }),
  );
});

/** Brings a version back as a new one. Refused when the latest is not the one the caller saw. */
export const restore = Effect.fn("AvalonDocs.restore")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  ref: { readonly key: string },
  input: {
    readonly version: number;
    readonly latest: number;
    readonly summary?: string;
    readonly originKey: string;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const viewer = writerSees(writer);
      const row = yield* docRow(orgId, ref, viewer);
      if (isKeyRequest(input.originKey) && row.originKey.startsWith(CHARACTER_ORIGIN))
        return yield* characterByHand;
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      if (current.bodyKind === "file") return yield* fileOnly(row.key);
      if (current.version !== input.latest) return yield* stale(row.key, current.version);
      const old = yield* versionOf(orgId, row.recordId, input.version);
      if (old === undefined || !(yield* versionsSeen(orgId, viewer, row))(old.version))
        return yield* new AvalonChatError({
          reason: "not_found",
          message: `${row.key} has no version ${input.version}; it is at ${current.version}.`,
        });
      if (old.version === current.version) return { row, version: current, created: false };
      return yield* revise(orgId, writer, provenance, row, current, {
        title: old.title,
        body: old.body,
        kind: "restored",
        summary:
          input.summary ??
          `Restored version ${old.version}${isKeyRequest(input.originKey) ? " (coding agent)" : ""}`,
        operations: [{ op: "restore" }],
        restoredFrom: old.version,
        originKey: input.originKey,
        outsideSource:
          typeof provenance.outsideSource === "string"
            ? provenance.outsideSource
            : old.outsideSource,
      });
    }),
  );
});

export const savedFile = Effect.fn("AvalonDocs.savedFile")(function* (
  orgId: AvalonOrgId,
  originKey: string,
) {
  const made = yield* madeBy(orgId, originKey);
  if (made === undefined) return undefined;
  return yield* retried(orgId, made.recordId, originKey);
});

/** A new build leaves trashed files and their readers behind. Printed pages use numbered origins from zero. */
export const fileOrigin = Effect.fn("AvalonDocs.fileOrigin")(function* (
  orgId: AvalonOrgId,
  page: string,
  printFor?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const family = printFor ?? "remade";
  const rows = yield* sql<{
    origin: string;
    gone: number;
    version: number;
    key: string;
    says: string;
  }>`SELECT r.origin_key AS origin, (r.state = 'dropped' OR ${docFileGone(sql)}) AS gone,
      v.version, v.origin_key AS key, json_extract(v.file_json, '$.inputsHash') AS says
    FROM avalon_docs r JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
    WHERE r.org_id = ${orgId} AND (
      r.origin_key = ${printFor === undefined ? page : null} OR
      (r.origin_key >= ${`${family}:`} AND r.origin_key < ${`${family};`}
        AND substr(r.origin_key, -length(${page})) = ${page}))
      AND v.version = (SELECT MAX(l.version) FROM avalon_doc_versions l
        WHERE l.org_id = r.org_id AND l.record_id = r.record_id)`;
  const made = new Map(rows.map((row) => [row.origin, row]));
  const originOf = (n: number) =>
    n === 0 && printFor === undefined ? page : `${family}:${n}:${page}`;
  const all = Array.from({ length: made.size + 1 }, (_, n) => originOf(n));
  const origin = all.find((one) => made.get(one)?.gone !== 1)!;
  return { origin, last: made.get(origin) };
});

/**
 * A generated file as the next version of the doc `docOrigin` names, made with it on first use.
 * `originKey` is the build's own, so collecting the same build again changes nothing.
 */
export const fileVersion = Effect.fn("AvalonDocs.fileVersion")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  provenance: Provenance,
  input: {
    readonly docOrigin: string;
    readonly originKey: string;
    readonly title: string;
    readonly summary: string;
    readonly owner: AvalonWorkPrincipal;
    readonly sensitive: boolean;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly file: AvalonDocFile;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const again = yield* savedFile(orgId, input.originKey);
      const originKey = again?.row.originKey ?? (yield* fileOrigin(orgId, input.docOrigin)).origin;
      const { row, created } = yield* createDoc(orgId, writer, {
        originKey,
        title: input.title,
        owner: input.owner,
        ...(input.partyId === undefined ? {} : { partyId: input.partyId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.sensitive ? { sensitive: true } : {}),
      });
      if (again !== undefined) return again;
      const now = yield* Clock.currentTimeMillis;
      const current = created ? undefined : yield* versionOf(orgId, row.recordId);
      const version = {
        title: input.title,
        body: "",
        summary: input.summary,
        originKey: input.originKey,
        file: input.file,
      };
      if (current === undefined) {
        yield* insertVersion(orgId, row.recordId, writer, provenance, {
          ...version,
          version: 1,
          kind: "created",
          operations: [{ op: "create" }],
          baseVersion: null,
          now,
        });
        yield* indexDoc(orgId, row.recordId);
        return { ...(yield* settle(orgId, row.recordId)), created: true };
      }
      // A sensitive build makes the whole doc sensitive; a later plain one never unlabels it.
      if (input.sensitive && row.sensitive === 0)
        yield* updateDoc(orgId, writer, row.key, { sensitive: true });
      return yield* revise(orgId, writer, provenance, row, current, {
        ...version,
        kind: "rewritten",
        operations: [{ op: "rewrite" }],
      });
    }),
  );
});

/** Client, project, owner, label or archive: entry fields, logged, with no new version. */
export const move = Effect.fn("AvalonDocs.move")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  ref: { readonly key: string },
  patch: {
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly owner?: AvalonWorkPrincipal;
    readonly sensitive?: boolean;
    readonly archived?: boolean;
    readonly kind?: AvalonDocKind;
    /** `true` files it as the company's own, clearing its client and project. */
    readonly company?: boolean;
  },
  expectedRev?: number,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, ref, writerSees(writer));
      // An agent's character is filed, labelled and kept by its page, never moved or archived.
      if (row.originKey.startsWith(CHARACTER_ORIGIN)) return yield* notDeletable(row);
      const files =
        patch.projectId !== undefined || patch.partyId !== undefined || patch.company !== undefined;
      if (files && writer.view !== undefined) {
        const owners = yield* ownerLevelPeople(orgId);
        for (const personId of writer.view.people) {
          if (owners.has(personId)) continue;
          if (
            patch.projectId == null ||
            Object.keys(patch).some((field) => field !== "projectId") ||
            !projectFilingAllowed(
              row,
              yield* projectFilingOf(orgId, personId, [row], patch.projectId),
            )
          )
            return yield* onlyOwnerFiles;
        }
      }
      // The filing rule above decided for each person behind the turn; the view guard would refuse
      // any member's project change, so a project-only filing skips it.
      const { view: _view, ...unviewed } = writer;
      const updater = files && writer.view !== undefined ? unviewed : writer;
      // A doc has one home: the company, or a client and project.
      const toClient =
        (patch.partyId !== undefined && patch.partyId !== null) ||
        (patch.projectId !== undefined && patch.projectId !== null);
      const company = patch.company === true ? true : toClient ? false : patch.company;
      yield* updateDoc(
        orgId,
        updater,
        row.key,
        {
          ...(company === true
            ? { partyId: null, projectId: null }
            : {
                ...(patch.partyId === undefined ? {} : { partyId: patch.partyId }),
                ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
              }),
          ...(company === undefined ? {} : { fields: company ? COMPANY_HOME : { home: null } }),
          ...(patch.kind === undefined ? {} : { category: patch.kind }),
          ...(patch.owner === undefined ? {} : { owner: patch.owner }),
          ...(patch.sensitive === undefined
            ? moneyKind(patch.kind)
              ? { sensitive: true }
              : {}
            : { sensitive: patch.sensitive }),
          ...(patch.archived === undefined ? {} : { state: patch.archived ? "dropped" : "open" }),
        },
        expectedRev,
      );
      // A doc made a playbook, filed elsewhere or brought back is checked as one.
      yield* guardPlaybook(orgId, row.recordId);
      yield* refreshCards(orgId, row.recordId);
      // Filing and deleting by hand come through here too.
      yield* (yield* AvalonDocFiling).written(orgId, row.recordId);
      return yield* settle(orgId, row.recordId);
    }),
  );
});

const notDeleter = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Only an owner or someone on the doc's project can delete this doc or bring it back. Nothing was changed.",
});
const notDeletable = (row: Pick<RecordRow, "originKey">) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: row.originKey.startsWith(CHARACTER_ORIGIN)
      ? "This is an agent's character. Change it on the agent's page; nothing was changed."
      : "What we sell stays in Files. Change what it says instead; nothing was changed.",
  });

type Deletable = Pick<RecordRow, "recordId" | "originKey" | "projectId" | "category">;
const special = (row: Pick<RecordRow, "originKey">) =>
  row.originKey.startsWith(CHARACTER_ORIGIN) || row.originKey === OFFERINGS_ORIGIN;
/**
 * As `handRefusal`: the owner level, or someone on the doc's project for any but a playbook or a
 * money doc (`money`, from `moneyDocsOf`).
 */
const deletableBy = (
  row: Deletable,
  ownerLevel: boolean,
  on: ReadonlySet<string>,
  money: ReadonlySet<string> = new Set(),
) =>
  !special(row) &&
  (ownerLevel ||
    (kindOf(row) !== "playbook" &&
      !money.has(row.recordId) &&
      row.projectId !== null &&
      on.has(row.projectId)));

/** The projects of these docs this person can open. */
const projectsOf = (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rows: ReadonlyArray<Pick<RecordRow, "projectId">>,
) =>
  recordsOpen(
    orgId,
    viewerOfPeople([personId]),
    rows.map((row) => row.projectId),
  ).pipe(Effect.map((open) => new Set(open.keys())));

/** Which Files actions this viewer may run on each doc (`retitleByHand`, `fileRefusal`, `deleteRefusal`). */
export const docFileActions = Effect.fn("AvalonDocs.docFileActions")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  recordIds: ReadonlyArray<string>,
) {
  const result = new Map<
    string,
    { readonly rename: boolean; readonly move: boolean; readonly trash: boolean }
  >();
  if (recordIds.length === 0) return result;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RecordRow>`${selectDocs(sql)}
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(recordIds)}
      AND ${docSeenBy(sql, viewer)}`;
  if (viewer._tag === "ownerLevel") {
    for (const row of rows)
      if (special(row)) result.set(row.recordId, { rename: true, move: true, trash: false });
    return result;
  }
  const [one, ...more] = viewer.people;
  if (one === undefined || more.length > 0) {
    for (const row of rows) result.set(row.recordId, { rename: false, move: false, trash: false });
    return result;
  }
  if (yield* hasFiles(orgId, one)) {
    for (const row of rows)
      if (special(row)) result.set(row.recordId, { rename: true, move: true, trash: false });
    return result;
  }
  const filing = yield* projectFilingOf(orgId, one, rows);
  const on = new Set(filing.open.keys());
  const money = yield* docMoneyDocsOf(
    orgId,
    rows.map((row) => row.recordId),
  );
  for (const row of rows) {
    const rename =
      !special(row) &&
      row.projectId !== null &&
      kindOf(row) !== "playbook" &&
      !money.has(row.recordId) &&
      on.has(row.projectId);
    const move = projectFilingAllowed(row, filing);
    const trash = deletableBy(row, false, on, money);
    if (!rename || !move || !trash) result.set(row.recordId, { rename, move, trash });
  }
  return result;
});

/** Which of these docs this viewer may delete or bring back (`deleteRefusal`'s rule). */
export const deletableDocs = Effect.fn("AvalonDocs.deletableDocs")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  rows: ReadonlyArray<Deletable & { readonly recordId: string }>,
) {
  const ownerLevel = viewer._tag === "ownerLevel";
  const [one, ...more] = ownerLevel ? [] : viewer.people;
  if (!ownerLevel && (one === undefined || more.length > 0)) return new Set<string>();
  const canOrganise = ownerLevel || (one !== undefined && (yield* hasFiles(orgId, one)));
  const on =
    canOrganise || one === undefined ? new Set<string>() : yield* projectsOf(orgId, one, rows);
  const money = canOrganise
    ? new Set<string>()
    : yield* docMoneyDocsOf(
        orgId,
        rows.map((row) => row.recordId),
      );
  return new Set(
    rows.filter((row) => deletableBy(row, canOrganise, on, money)).map((row) => row.recordId),
  );
});

/**
 * Why this person may not delete this doc or bring it back, from stored rows; undefined when they
 * may. Whoever may change its text by hand may (a generated file too); an agent's character and
 * What we sell are not deleted this way, by anyone.
 */
const deleteRefusal = Effect.fn("AvalonDocs.deleteRefusal")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ownerLevel: boolean,
  row: Deletable,
) {
  if (special(row)) return notDeletable(row);
  if (ownerLevel) return undefined;
  if ((yield* docMoneyDocsOf(orgId, [row.recordId])).size > 0) return moneyDocOwners;
  return deletableBy(row, false, yield* projectsOf(orgId, personId, [row]))
    ? undefined
    : notDeleter;
});

/**
 * A person deletes a doc (`deleted`) or brings one back, through `move`'s archive as an agent's
 * does. Who may is read here, in the write's transaction; a second delete or restore changes nothing.
 */
export const deleteByHand = Effect.fn("AvalonDocs.deleteByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
  deleted: boolean,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const ownerLevel = yield* isOwner(orgId, personId);
      const row = yield* docRow(
        orgId,
        ref,
        ownerLevel ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]),
      );
      const canOrganise = ownerLevel || (yield* hasFiles(orgId, personId));
      const refused = yield* deleteRefusal(orgId, personId, canOrganise, row);
      if (refused !== undefined) return yield* refused;
      if ((row.state === "dropped") === deleted) return yield* settle(orgId, row.recordId);
      const writer: Writer = {
        actor: { _tag: "person", personId },
        via: "owner",
        askedBy: personId,
        ...(canOrganise ? {} : { teammate: true }),
      };
      return yield* move(orgId, writer, { key: row.key }, { archived: deleted });
    }),
  );
});

/** Where a person files a doc from Files: the company, a client, a project, or nowhere. */
export type Filing =
  | { readonly _tag: "company" }
  | { readonly _tag: "client"; readonly partyId: string }
  | { readonly _tag: "project"; readonly projectId: string }
  | { readonly _tag: "unfiled" };

/**
 * Why this person may not file this doc there, from stored rows; undefined when they may. The
 * owner level files any doc they read; anyone else only one of theirs into an open project they
 * are on (`projectFilingAllowed`).
 */
export const fileRefusal = Effect.fn("AvalonDocs.fileRefusal")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
  filing: Filing,
) {
  const ownerLevel = yield* isOwner(orgId, personId);
  const row = yield* docRow(
    orgId,
    ref,
    ownerLevel ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]),
  );
  if (ownerLevel || (yield* hasFiles(orgId, personId))) return undefined;
  return filing._tag === "project" &&
    projectFilingAllowed(row, yield* projectFilingOf(orgId, personId, [row], filing.projectId))
    ? undefined
    : onlyOwnerFiles;
});

/** A person files a doc from Files, by `fileRefusal`'s rule, read in the write's transaction. */
export const fileByHand = Effect.fn("AvalonDocs.fileByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
  filing: Filing,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const refused = yield* fileRefusal(orgId, personId, ref, filing);
      if (refused !== undefined) return yield* refused;
      // The rule above decided; a teammate's own view guard would refuse a project change.
      const writer: Writer = {
        actor: { _tag: "person", personId },
        via: "owner",
        askedBy: personId,
      };
      return yield* move(
        orgId,
        writer,
        ref,
        filing._tag === "company"
          ? { company: true }
          : filing._tag === "client"
            ? { partyId: filing.partyId, projectId: null }
            : filing._tag === "project"
              ? { projectId: filing.projectId }
              : { partyId: null, projectId: null, company: false },
      );
    }),
  );
});

/**
 * An owner opens a doc that was theirs alone to whoever can open where it is kept: its label comes
 * off, and one from their own chat is shared. The caller asked whether this person may.
 */
export const openByHand = Effect.fn("AvalonDocs.openByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ref: { readonly key: string },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const writer: Writer = {
        actor: { _tag: "person", personId },
        via: "owner",
        askedBy: personId,
      };
      const { row } = yield* move(orgId, writer, ref, { sensitive: false });
      if ((yield* docsKeptByThemselves(orgId, [row.recordId])).size > 0)
        yield* updateDoc(orgId, writer, row.key, { team: true });
      yield* (yield* AvalonDocFiling).written(orgId, row.recordId);
    }),
  );
});

/** Undo of an opened doc: its label, whose it was, and its sharing are as they were before. */
export const closeByHand = Effect.fn("AvalonDocs.closeByHand")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: string,
  before: {
    readonly sensitive: number;
    readonly markedBy: string | null;
    readonly teamShared: number;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, { recordId }, AVALON_OWNER_LEVEL);
      yield* updateDoc(
        orgId,
        { actor: { _tag: "person", personId }, via: "owner", askedBy: personId },
        row.key,
        {
          sensitive: before.sensitive === 1,
          markedBy: before.markedBy === null ? null : AvalonPersonId.make(before.markedBy),
          team: before.teamShared === 1,
        },
      );
      yield* refreshCards(orgId, recordId);
    }),
  );
});

/** Who deleted each of these docs and when: the latest change that moved it to `dropped`. */
export const deletedOf = docDeletedOf;

/** Links a doc to records and other docs. Two docs link both ways, so each shows the other. */
export const link = Effect.fn("AvalonDocs.link")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  ref: { readonly key: string },
  targets: ReadonlyArray<string>,
  relation: AvalonRecordRelation,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const row = yield* docRow(orgId, ref, writerSees(writer));
      const sees = writerSees(writer);
      const linked: Array<{
        readonly key: string;
        readonly title: string;
        readonly added: boolean;
        readonly sensitive: boolean;
      }> = [];
      for (const key of targets) {
        const doc = yield* getDocByKey(orgId, key);
        if (
          doc !== undefined &&
          sees._tag === "people" &&
          !(yield* docVisible(orgId, sees.people, doc.recordId))
        )
          return yield* new AvalonChatError({
            reason: "not_found",
            message: `No record or doc ${key.slice(0, 40)}. Nothing was linked.`,
          });
        const named = doc === undefined ? yield* recordNamed(orgId, sees, key) : undefined;
        const other = doc ?? { ...named!, key: named!.recordId };
        if (other.recordId === row.recordId)
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "A doc can't link to itself.",
          });
        const there = yield* linkDoc(orgId, writer, row.recordId, {
          kind: "record",
          target: other.recordId,
          relation,
        });
        const back =
          doc !== undefined &&
          (yield* linkDoc(orgId, writer, doc.recordId, {
            kind: "record",
            target: row.recordId,
            relation: "relates",
          }));
        linked.push({
          key: other.key,
          title: other.title,
          added: there || back,
          sensitive: doc !== undefined && (doc.sensitive === 1 || doc.inheritedSensitive === 1),
        });
      }
      return linked;
    }),
  );
});

export const history = Effect.fn("AvalonDocs.history")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  viewer: AvalonViewer,
  page: { readonly before?: number; readonly limit: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const row = yield* getDocById(orgId, recordId);
  if (row === undefined) return [];
  const rows = yield* sql<VersionRow>`${selectVersion(sql)}
    JOIN avalon_docs r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
    WHERE pv.org_id = ${orgId} AND pv.record_id = ${recordId}
      AND (${page.before ?? null} IS NULL OR pv.version < ${page.before ?? null})
      AND ${versionAudience(sql, viewer, row)}
    ORDER BY pv.version DESC LIMIT ${page.limit}`;
  return rows;
});

/** Latest versions of many docs at once, for a list page. */
export const latestOf = Effect.fn("AvalonDocs.latestOf")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  if (recordIds.length === 0) return new Map<string, VersionRow>();
  const rows = yield* sql<
    VersionRow & { readonly recordId: string }
  >`SELECT v.record_id AS "recordId",
      v.version, v.title, v.body, v.kind, v.summary, v.operations_json AS "operationsJson",
      v.base_version AS "baseVersion", v.restored_from AS "restoredFrom",
      v.actor_kind AS "actorKind", v.actor_id AS "actorId", v.via, v.wakeup_id AS "wakeupId",
      v.chat_id AS "chatId", v.answered_message_id AS "answeredMessageId",
      v.answered_author_kind AS "answeredAuthorKind", v.answered_author_id AS "answeredAuthorId",
      v.audience, v.body_kind AS "bodyKind", v.file_json AS "fileJson",
      v.outside_source AS "outsideSource", v.created_at AS "createdAt", ${ownerCols(sql, "v")}
    FROM avalon_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id IN ${sql.in(recordIds)}
      AND v.version = (SELECT MAX(w.version) FROM avalon_doc_versions w
        WHERE w.org_id = v.org_id AND w.record_id = v.record_id)
    ORDER BY v.record_id`;
  return new Map(rows.map((row) => [row.recordId, row]));
});
