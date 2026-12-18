import { isKeyRequest } from "../chat/keySent.ts";
import {
  KIN_DOC_KINDS,
  KinChatError,
  KinChatId,
  type KinDocKind,
  type KinDocLatestSlim,
  KinMessageId,
  KinDocFile,
  type KinDocOperation,
  type KinDocRow,
  type KinDocVersion,
  type KinDocVersionKind,
  type KinOrgId,
  type KinRecordKey,
  KinPersonId,
  type KinRecordRelation,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { liveScopes } from "../access/liveScopes.ts";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinDocFiling } from "../files/docFiling.ts";
import { ownerLevel as isOwner, ownerLevelPeople, ownerLevelSql } from "../people/KinAccess.ts";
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
import { draftOnCard } from "./draftOpening.ts";
import { KinRecords, type Writer } from "./KinRecords.ts";
import { fieldText, listOf, parseFields } from "./lists.ts";
import { guardPlaybook } from "./playbooks.ts";
import {
  actorOf,
  inheritedSensitive,
  iso,
  principal,
  type RecordRow,
  selectRecords,
  toRecord,
  unavailable,
} from "./recordRows.ts";
import { indexRecord } from "./searchIndex.ts";
import {
  KIN_OWNER_LEVEL,
  inProject,
  keyedAs,
  MONEY_DOC_KINDS,
  PICTURE_DOC_ORIGIN,
  pictureVersionSeen,
  projectOpensFor,
  moneyDocsOf,
  projectsOn,
  seenBy,
  viewerOfPeople,
  viewVisible,
  type KinViewer,
} from "./teamView.ts";
import { SensitiveRefusal } from "./sensitiveReads.ts";
import { markedKey } from "./keyCall.ts";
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
 * Docs over the records engine: a doc is a `docs` entry, so owner, client, project, label, links
 * and change log are `KinRecords`'; its body is `kin_doc_versions`, every version whole. Each
 * write is one transaction: the version, the entry's change, and its search rows.
 */

/** Who made a version and in answer to what, read from stored rows by the caller. */
export type Provenance = {
  readonly answered?: {
    readonly messageId: string;
    readonly author: KinWorkPrincipal;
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
  readonly kind: KinDocVersionKind;
  readonly summary: string;
  readonly operationsJson: string;
  readonly baseVersion: number | null;
  readonly restoredFrom: number | null;
  readonly actorKind: string;
  readonly actorId: string | null;
  readonly via: KinDocVersion["provenance"]["via"];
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
};

const Operations = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ op: Schema.String, section: Schema.optional(Schema.String) })),
);
const encodeOperations = Schema.encodeEffect(Operations);
const decodeOperations = Schema.decodeUnknownOption(Operations);
const FileJson = Schema.fromJsonString(KinDocFile);
const encodeFile = Schema.encodeEffect(FileJson);
const decodeFile = Schema.decodeUnknownOption(FileJson);
const KNOWN_OPS: ReadonlyArray<KinDocOperation["op"]> = [
  "create",
  "replace_section",
  "insert_after",
  "append",
  "replace_phrase",
  "retitle",
  "rewrite",
  "restore",
];

const isChatError = Schema.is(KinChatError);
const failed = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Kin Docs failed", {
            errorTag: error._tag,
            ...(isSqlError(error) ? { message: error.message } : {}),
          }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );
const transaction = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => failed(sql.withTransaction(effect)));

/** An agent's character is a doc found by this origin (`characters.ts`), changed on its page. */
export const CHARACTER_ORIGIN = "kin-character:";
/**
 * SQL for "version `v` is an agent's, written after outside text": a character in this state is
 * never carried as instructions (`characters.ts`), and an agent's change on top of it waits for a
 * tap. Only a person's own write (their page, or their tap on the card) clears it.
 */
export const agentAfterOutsideSql = (v: string) =>
  `(${v}.actor_kind = 'agent' AND (${v}.outside_source IS NOT NULL OR EXISTS (
    SELECT 1 FROM kin_wakeup_outside_reads o WHERE o.org_id = ${v}.org_id AND o.wakeup_id = ${v}.wakeup_id)))`;
/** The company's What we sell is the doc with this origin; `offerings.ts` keeps the same, as a test pins. */
export const OFFERINGS_ORIGIN = "kin-offerings";

/** What the person a draft was filed for, alone, hears once an owner kept it to owners only. */
export const privateNowLine = (key: string, owner: string) =>
  `${key} is private now: ${owner} kept it to owners only.`;
export const docNotFound = (key: string) =>
  new KinChatError({ reason: "not_found", message: `No doc ${key.slice(0, 40)}.` });
const fileOnly = (key: string) =>
  new KinChatError({
    reason: "invalid_state",
    message: `${key} is a generated file, so its text isn't edited here. Make it again to change it; every version is kept.`,
  });
const stale = (key: string, latest: number) =>
  new KinChatError({
    reason: "conflict",
    message: `${key} is at version ${latest} now, so nothing was changed. Read it again.`,
  });

const selectVersion = (sql: SqlClient.SqlClient) => sql`SELECT version, title, body, kind, summary,
    operations_json AS "operationsJson", base_version AS "baseVersion",
    restored_from AS "restoredFrom", actor_kind AS "actorKind", actor_id AS "actorId", via,
    wakeup_id AS "wakeupId", chat_id AS "chatId", answered_message_id AS "answeredMessageId",
    answered_author_kind AS "answeredAuthorKind", answered_author_id AS "answeredAuthorId",
    audience, body_kind AS "bodyKind", file_json AS "fileJson",
    outside_source AS "outsideSource", created_at AS "createdAt"
  FROM kin_doc_versions`;

export const toVersionFor = (row: VersionRow, viewer?: SourceViewer): KinDocVersion => {
  const answeredBy = principal(row.answeredAuthorKind, row.answeredAuthorId);
  const file =
    row.bodyKind === "file" && row.fileJson !== null
      ? Option.getOrUndefined(decodeFile(row.fileJson))
      : undefined;
  const afterReading =
    row.outsideSource === null
      ? undefined
      : renderSource(row.outsideSource, viewer?.detailed ?? false, viewer?.reader);
  return {
    ...(file === undefined ? {} : { file }),
    ...(afterReading === undefined ? {} : { afterReading }),
    version: row.version,
    at: iso(row.createdAt),
    kind: row.kind,
    title: row.title as KinDocVersion["title"],
    summary: row.summary,
    baseVersion: row.baseVersion,
    restoredFrom: row.restoredFrom,
    operations: Option.getOrElse(decodeOperations(row.operationsJson), () => []).flatMap(
      (operation): ReadonlyArray<KinDocOperation> =>
        KNOWN_OPS.includes(operation.op as KinDocOperation["op"])
          ? [
              {
                op: operation.op as KinDocOperation["op"],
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
      chatId: row.chatId === null ? null : KinChatId.make(row.chatId),
      answered:
        row.answeredMessageId === null || answeredBy === null
          ? null
          : { messageId: KinMessageId.make(row.answeredMessageId), author: answeredBy },
      audience: row.audience,
    },
  };
};
export const toVersion = (row: VersionRow): KinDocVersion => toVersionFor(row);

/** A version of a doc in this org; the latest when `version` is absent. */
export const versionOf = Effect.fn("KinDocs.version")(function* (
  orgId: KinOrgId,
  recordId: string,
  version?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<VersionRow>`${selectVersion(sql)}
    WHERE org_id = ${orgId} AND record_id = ${recordId}
      AND (${version ?? null} IS NULL OR version = ${version ?? null})
    ORDER BY version DESC LIMIT 1`;
  return row;
});

/**
 * Whose view a write finds its doc and links in: a turn's people or a teammate on their own
 * screen, so what they can't see is no doc at all before anything of it is read; else everything.
 */
const writerSees = (writer: Writer): KinViewer =>
  writer.view !== undefined
    ? viewerOfPeople(writer.view.people)
    : writer.teammate === true && writer.actor._tag === "person"
      ? viewerOfPeople([writer.actor.personId])
      : KIN_OWNER_LEVEL;

/** A doc by key or id, in this org's Docs list; anything else, another org's included, is unknown. */
export const docRow = Effect.fn("KinDocs.row")(function* (
  orgId: KinOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
  /**
   * For a person, a doc they may not see is no doc at all (`personSees`); for a keyed viewer, so is
   * one a key never carries (`keyedAs`).
   */
  viewer: KinViewer,
) {
  const records = yield* KinRecords;
  const sql = yield* SqlClient.SqlClient;
  const row =
    "key" in ref ? yield* records.get(orgId, ref.key) : yield* records.getById(orgId, ref.recordId);
  const hidden =
    row !== undefined &&
    ((viewer._tag === "people" && !(yield* viewVisible(orgId, viewer.people, row.recordId))) ||
      (viewer.keyed === true &&
        (yield* sql`SELECT 1 FROM kin_records r WHERE r.org_id = ${orgId}
          AND r.record_id = ${row.recordId} AND NOT ${keyedAs(sql, viewer)}`).length > 0));
  if (hidden && viewer._tag === "people" && viewer.keyed !== true && viewer.people.length === 1) {
    const [kept] = yield* privateNow(sql, orgId, row.recordId, viewer.people[0]!);
    if (kept !== undefined)
      return yield* new KinChatError({
        reason: "not_found",
        privateNow: { by: kept.name },
        message: privateNowLine(row.key, kept.name),
      });
  }
  if (row === undefined || hidden || listOf(row.registerId) !== "docs")
    return yield* docNotFound("key" in ref ? ref.key : "with that id");
  return row;
});

/**
 * Who labelled `recordId` for owners only, when it is a live doc filed as `personId`'s own draft:
 * they knew it existed, so they alone hear it went private. Anyone else still finds no doc.
 */
const privateNow = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  recordId: string,
  personId: KinPersonId,
) =>
  sql<{ name: string }>`SELECT p.display_name AS name FROM kin_records r
    JOIN kin_people p ON p.org_id = r.org_id AND p.person_id = r.marked_by_person_id
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} AND r.register_id = 'docs'
      AND r.state <> 'dropped' AND r.sensitive = 1
      AND json_extract(r.fields_json, '$.draftFor') = ${personId}
      AND r.marked_by_person_id <> ${personId}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY r.record_id LIMIT 1`;

const versionAudience = (
  sql: SqlClient.SqlClient,
  viewer: KinViewer,
  row: Pick<RecordRow, "originKey">,
) =>
  viewer._tag === "ownerLevel" || !row.originKey.startsWith(PICTURE_DOC_ORIGIN)
    ? sql`1 = 1`
    : viewer.people.length === 0
      ? sql`0 = 1`
      : sql.and(viewer.people.map((person) => pictureVersionSeen(sql, person)));

/**
 * Which of a doc's versions the viewer reads: every one, but a picture's each by its own rule
 * (`pictureVersionSeen`), so an earlier one may be theirs or not.
 */
export const versionsSeen = Effect.fn("KinDocs.versionsSeen")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  row: Pick<RecordRow, "recordId" | "originKey">,
) {
  if (viewer._tag === "ownerLevel" || !row.originKey.startsWith(PICTURE_DOC_ORIGIN))
    return (_version: number) => true;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ version: number }>`SELECT pv.version FROM kin_doc_versions pv
    JOIN kin_records r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
    WHERE pv.org_id = ${orgId} AND pv.record_id = ${row.recordId}
      AND ${versionAudience(sql, viewer, row)}
    ORDER BY pv.version`;
  const seen = new Set(rows.map((one) => one.version));
  return (version: number) => seen.has(version);
});

export const versionsSinceLooked = Effect.fn("KinLooks.docChanges")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  row: Pick<RecordRow, "recordId" | "originKey">,
  viewer: KinViewer,
  mark: number,
  latest: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const visible = sql`FROM kin_doc_versions pv
    JOIN kin_records r ON r.org_id = pv.org_id AND r.record_id = pv.record_id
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
    versions: rows.map((row): KinDocLatestSlim => ({
      version: row.version,
      at: iso(row.createdAt),
      kind: row.kind,
      summary: row.summary,
      provenance: { by: actorOf(row.actorKind, row.actorId) },
      ...(row.askedBy === null ? {} : { askedBy: KinPersonId.make(row.askedBy) }),
      ...(row.outsideSource === null
        ? {}
        : {
            afterReading: renderSource(row.outsideSource, viewer._tag === "ownerLevel", personId),
          }),
    })),
  };
});

/** A doc's kind as stored; one stored before kinds, or by no one, is `other`. */
export const kindOf = (row: Pick<RecordRow, "category">): KinDocKind =>
  KIN_DOC_KINDS.find((kind) => kind === row.category) ?? "other";
/** Filed as the company's own: its `home` field, and no client or project. */
export const isCompanyDoc = (row: Pick<RecordRow, "fieldsJson" | "partyId" | "projectId">) =>
  row.partyId === null &&
  row.projectId === null &&
  fieldText(parseFields(row.fieldsJson), "home") === "company";
const COMPANY_HOME = { home: "company" } as const;

const onlyOwnerFiles = new KinChatError({
  reason: "not_allowed",
  message: "Only the owner can file this document",
});

export const projectFilingOf = Effect.fn("KinDocs.projectFilingOf")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* sql<{
    recordId: string;
    key: KinRecordKey;
    partyId: string | null;
    state: RecordRow["state"];
  }>`SELECT r.record_id AS "recordId", r.key, r.party_id AS "partyId", r.state
      FROM kin_records r JOIN kin_people p ON p.org_id = r.org_id AND p.person_id = ${personId}
      WHERE r.org_id = ${orgId} AND ${projectOpensFor(sql, personId)} AND p.removed_at IS NULL
        AND NOT ${inheritedSensitive(sql)}
      ORDER BY r.record_id`;
  // An agent's unfiled doc is theirs when the server recorded them as its turn's asker.
  const asked = yield* sql<{ recordId: string }>`SELECT record_id AS "recordId" FROM kin_records
      WHERE org_id = ${orgId} AND register_id = 'docs' AND project_id IS NULL AND party_id IS NULL
        AND created_by_kind = 'agent' AND asked_by_person_id = ${personId}
      ORDER BY record_id`;
  return { personId, projects, asked: new Set(asked.map((row) => row.recordId)) };
});

export type ProjectFiling = Effect.Success<ReturnType<typeof projectFilingOf>>;

export const projectFilingAllowed = (
  row: RecordRow,
  filing: ProjectFiling | undefined,
  destination?: string,
) => {
  if (filing === undefined) return false;
  const kind = kindOf(row);
  const { personId, projects, asked } = filing;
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
  if (
    row.projectId === null
      ? row.partyId !== null || !theirs
      : !projects.some((project) => project.recordId === row.projectId)
  )
    return false;
  return projects.some(
    (project) =>
      project.state === "open" &&
      (destination === undefined || project.recordId === destination) &&
      (row.partyId === null || project.partyId === row.partyId),
  );
};

export const toDocRow = (
  row: RecordRow,
  latest: VersionRow,
  now: number,
  viewer?: SourceViewer,
): KinDocRow => {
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
const refusedOn = (row: RecordRow, error: KinChatError) =>
  row.sensitive === 1 || row.inheritedSensitive === 1
    ? new SensitiveRefusal({ reason: error.reason, message: error.message })
    : error;

const tooLong = (length: number) =>
  new KinChatError({
    reason: "invalid_state",
    message: `A doc holds at most ${DOC_BODY_MAX} characters; this is ${length}.`,
  });

const insertVersion = Effect.fn("KinDocs.insertVersion")(function* (
  orgId: KinOrgId,
  recordId: string,
  writer: Writer,
  provenance: Provenance,
  version: {
    readonly version: number;
    readonly title: string;
    readonly body: string;
    readonly kind: KinDocVersionKind;
    readonly summary: string;
    readonly operations: ReadonlyArray<KinDocOperation>;
    readonly baseVersion: number | null;
    readonly restoredFrom?: number;
    readonly originKey: string;
    readonly now: number;
    readonly file?: KinDocFile;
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
      : (provenance.outsideSource ?? null);
  if (file === undefined)
    yield* keepDocFiles(orgId, recordId, writer, version.body, outsideSource, version.originKey);
  yield* sql`INSERT INTO kin_doc_versions (org_id, record_id, version, body_kind, body, title, kind,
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
  yield* liveScopes(sql).followRecordFacts(orgId, [recordId]);
  yield* (yield* KinDocFiling).written(orgId, recordId);
});

/** The version an identical earlier call made, so a retry returns it and changes nothing. */
const madeBy = Effect.fn("KinDocs.madeBy")(function* (orgId: KinOrgId, originKey: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ recordId: string; version: number }>`SELECT record_id AS "recordId",
      version FROM kin_doc_versions WHERE org_id = ${orgId} AND origin_key = ${originKey}
    ORDER BY version LIMIT 1`;
  return row;
});

export type Written = {
  readonly row: RecordRow;
  readonly version: VersionRow;
  readonly created: boolean;
};

const settle = Effect.fn("KinDocs.settle")(function* (orgId: KinOrgId, recordId: string) {
  const records = yield* KinRecords;
  const row = yield* records.getById(orgId, recordId);
  const version = yield* versionOf(orgId, recordId);
  if (row === undefined || version === undefined) return yield* unavailable;
  return { row, version };
});

/**
 * Kinds that carry prices or terms: private from the start. Any other doc is private only by its
 * own label, never by what the turn that wrote it had read; agents keep prices out of the rest.
 */
const moneyKind = (kind: KinDocKind | undefined) =>
  kind !== undefined && MONEY_DOC_KINDS.includes(kind);

export const create = Effect.fn("KinDocs.create")(function* (
  orgId: KinOrgId,
  writer: Writer,
  provenance: Provenance,
  input: {
    readonly title: string;
    readonly body: string;
    readonly owner: KinWorkPrincipal;
    readonly summary: string;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly kind?: KinDocKind;
    /** The company's own; ignored with a client or project. */
    readonly company?: boolean;
    readonly sensitive?: boolean;
    readonly originKey: string;
    readonly source?: { readonly chatId: KinChatId; readonly messageId: KinMessageId };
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
      const records = yield* KinRecords;
      const sensitive = input.sensitive ?? moneyKind(input.kind);
      const { row, created } = yield* records.create(orgId, writer, {
        list: "docs",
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
      if (listOf(row.registerId) !== "docs") return yield* unavailable;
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
      yield* indexRecord(orgId, row.recordId);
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
const hasUnreplacedOutsideSection = Effect.fn("KinDocs.hasUnreplacedOutsideSection")(function* (
  orgId: KinOrgId,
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
        SELECT 1 FROM kin_wakeup_outside_reads wor
        WHERE wor.org_id = v.org_id AND wor.wakeup_id = v.wakeup_id
      ) AS "turnOutside"
    FROM kin_doc_versions v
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
const characterHeld = Effect.fn("KinDocs.characterHeld")(function* (
  orgId: KinOrgId,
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
      "outsideSource" FROM kin_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id = ${row.recordId} AND v.version = ${current.version}
      AND ${sql.literal(agentAfterOutsideSql("v"))}`;
  return built === undefined ? {} : { after: built.outsideSource };
});

/** A new version from the current one, logged on the entry; `title` renames it with it. */
const revise = Effect.fn("KinDocs.revise")(function* (
  orgId: KinOrgId,
  writer: Writer,
  provenance: Provenance,
  row: RecordRow,
  current: VersionRow,
  next: {
    readonly title: string;
    readonly body: string;
    readonly kind: KinDocVersionKind;
    readonly summary: string;
    readonly operations: ReadonlyArray<KinDocOperation>;
    readonly restoredFrom?: number;
    readonly originKey: string;
    readonly file?: KinDocFile;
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
  const records = yield* KinRecords;
  const now = yield* Clock.currentTimeMillis;
  const version = current.version + 1;
  const requestedOutside =
    next.outsideSource !== undefined ? next.outsideSource : provenance.outsideSource;
  const isHandEdit = isDirectPersonHandEdit(
    writer.actor._tag,
    isKeyRequest(next.originKey) || (yield* markedKey(writer)) !== undefined,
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
  yield* records.update(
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
const refreshCards = Effect.fn("KinDocs.refreshCards")(function* (
  orgId: KinOrgId,
  recordId: string,
  next?: { readonly text: string; readonly version: number; readonly key: string },
) {
  const chats = yield* Effect.serviceOption(KinChatService);
  if (Option.isSome(chats))
    yield* chats.value.refreshDocCards({
      orgId,
      recordId,
      ...(next === undefined ? {} : draftOnCard(next.text, next.version, next.key)),
    });
});

/** The same call again in the same turn returns what it made; anything else starts fresh. */
const retried = Effect.fn("KinDocs.retried")(function* (
  orgId: KinOrgId,
  recordId: string,
  originKey: string,
) {
  const made = yield* madeBy(orgId, originKey);
  if (made === undefined) return undefined;
  if (made.recordId !== recordId)
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "That retry names another doc.",
    });
  const records = yield* KinRecords;
  const row = yield* records.getById(orgId, recordId);
  const version = yield* versionOf(orgId, recordId, made.version);
  if (row === undefined || version === undefined) return yield* unavailable;
  return { row, version, created: false };
});

export const edit = Effect.fn("KinDocs.edit")(function* (
  orgId: KinOrgId,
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

export const rewrite = Effect.fn("KinDocs.rewrite")(function* (
  orgId: KinOrgId,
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
export const replaceBody = Effect.fn("KinDocs.replaceBody")(function* (
  orgId: KinOrgId,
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
      const row = yield* docRow(orgId, ref, KIN_OWNER_LEVEL);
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

const moneyDocOwners = new KinChatError({
  reason: "not_allowed",
  message:
    "Only an owner changes, renames or deletes a quote, proposal or invoice doc. Nothing was changed.",
});

const notHandEditor = new KinChatError({
  reason: "not_allowed",
  message:
    "Only an owner or someone on the doc's project can change this doc by hand. Suggest a change instead; nothing was changed.",
});
const characterByHand = new KinChatError({
  reason: "invalid_state",
  message: "This is an agent's character. Change it on the agent's page; nothing was changed.",
});
const sectionMoved = new KinChatError({
  reason: "conflict",
  message:
    "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.",
});

const hasFiles = (orgId: KinOrgId, personId: KinPersonId) =>
  holds(orgId, personId, "files").pipe(Effect.mapError(() => unavailable));

/** Who may change a doc by hand (D3): owner level, or anyone on its project for non-playbooks. */
const handAuthorRefusal = Effect.fn("KinDocs.handAuthorRefusal")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ownerLevel: boolean,
  row: Pick<RecordRow, "recordId" | "key" | "originKey" | "projectId" | "category">,
) {
  if (row.originKey.startsWith(CHARACTER_ORIGIN)) return characterByHand;
  if (ownerLevel) return undefined;
  if (row.projectId === null || kindOf(row) === "playbook" || row.originKey === OFFERINGS_ORIGIN)
    return notHandEditor;
  if (!(yield* inProject(orgId, personId, row.projectId))) return notHandEditor;
  return (yield* moneyDocsOf(orgId, [row.recordId])).size === 0 ? undefined : moneyDocOwners;
});

/**
 * Why this person may not change this doc's text by hand, from stored rows (D3); undefined when
 * they may. The owner level may change any text doc they read but an agent's character, which its
 * page changes; anyone else only one filed under a project they are on now, never a playbook or What
 * we sell: those steer agents past the project, for its client or the whole company.
 */
export const handRefusal = Effect.fn("KinDocs.handRefusal")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ownerLevel: boolean,
  row: Pick<RecordRow, "recordId" | "key" | "originKey" | "projectId" | "category">,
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
export const editSectionByHand = Effect.fn("KinDocs.editSectionByHand")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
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
        ownerLevel ? KIN_OWNER_LEVEL : viewerOfPeople([personId]),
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
          isKeyRequest(input.originKey) || (yield* markedKey(writer)) !== undefined,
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
export const retitleByHand = Effect.fn("KinDocs.retitleByHand")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ref: { readonly key: string },
  input: { readonly title: string; readonly fileName?: string; readonly originKey: string },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const ownerLevel = yield* isOwner(orgId, personId);
      const row = yield* docRow(
        orgId,
        ref,
        ownerLevel ? KIN_OWNER_LEVEL : viewerOfPeople([personId]),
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
export const restore = Effect.fn("KinDocs.restore")(function* (
  orgId: KinOrgId,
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
      const row = yield* docRow(orgId, ref, writerSees(writer));
      if (isKeyRequest(input.originKey) && row.originKey.startsWith(CHARACTER_ORIGIN))
        return yield* characterByHand;
      const again = yield* retried(orgId, row.recordId, input.originKey);
      if (again !== undefined) return again;
      const current = yield* versionOf(orgId, row.recordId);
      if (current === undefined) return yield* unavailable;
      if (current.bodyKind === "file") return yield* fileOnly(row.key);
      if (current.version !== input.latest) return yield* stale(row.key, current.version);
      const old = yield* versionOf(orgId, row.recordId, input.version);
      if (old === undefined)
        return yield* new KinChatError({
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

export const savedFile = Effect.fn("KinDocs.savedFile")(function* (
  orgId: KinOrgId,
  originKey: string,
) {
  const made = yield* madeBy(orgId, originKey);
  if (made === undefined) return undefined;
  return yield* retried(orgId, made.recordId, originKey);
});

/**
 * A generated file as the next version of the doc `docOrigin` names, made with it on first use.
 * `originKey` is the build's own, so collecting the same build again changes nothing.
 */
export const fileVersion = Effect.fn("KinDocs.fileVersion")(function* (
  orgId: KinOrgId,
  writer: Writer,
  provenance: Provenance,
  input: {
    readonly docOrigin: string;
    readonly originKey: string;
    readonly title: string;
    readonly summary: string;
    readonly owner: KinWorkPrincipal;
    readonly sensitive: boolean;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly file: KinDocFile;
  },
) {
  return yield* transaction(
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const { row, created } = yield* records.create(orgId, writer, {
        list: "docs",
        originKey: input.docOrigin,
        title: input.title,
        owner: input.owner,
        ...(input.partyId === undefined ? {} : { partyId: input.partyId }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.sensitive ? { sensitive: true } : {}),
      });
      if (listOf(row.registerId) !== "docs") return yield* unavailable;
      const again = yield* retried(orgId, row.recordId, input.originKey);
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
        yield* indexRecord(orgId, row.recordId);
        return { ...(yield* settle(orgId, row.recordId)), created: true };
      }
      // A sensitive build makes the whole doc sensitive; a later plain one never unlabels it.
      if (input.sensitive && row.sensitive === 0)
        yield* records.update(orgId, writer, row.key, { sensitive: true });
      return yield* revise(orgId, writer, provenance, row, current, {
        ...version,
        kind: "rewritten",
        operations: [{ op: "rewrite" }],
      });
    }),
  );
});

/** Client, project, owner, label or archive: entry fields, logged, with no new version. */
export const move = Effect.fn("KinDocs.move")(function* (
  orgId: KinOrgId,
  writer: Writer,
  ref: { readonly key: string },
  patch: {
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly owner?: KinWorkPrincipal;
    readonly sensitive?: boolean;
    readonly archived?: boolean;
    readonly kind?: KinDocKind;
    /** `true` files it as the company's own, clearing its client and project. */
    readonly company?: boolean;
  },
  expectedRev?: number,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const records = yield* KinRecords;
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
            !projectFilingAllowed(row, yield* projectFilingOf(orgId, personId), patch.projectId)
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
      yield* records.update(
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
      yield* (yield* KinDocFiling).written(orgId, row.recordId);
      return yield* settle(orgId, row.recordId);
    }),
  );
});

const notDeleter = new KinChatError({
  reason: "not_allowed",
  message:
    "Only an owner or someone on the doc's project can delete this doc or bring it back. Nothing was changed.",
});
const notDeletable = (row: Pick<RecordRow, "originKey">) =>
  new KinChatError({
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
  on: ReadonlyArray<{ readonly recordId: string }>,
  money: ReadonlySet<string> = new Set(),
) =>
  !special(row) &&
  (ownerLevel ||
    (kindOf(row) !== "playbook" &&
      !money.has(row.recordId) &&
      on.some((project) => project.recordId === row.projectId)));

/** Which Files actions this viewer may run on each doc (`retitleByHand`, `fileRefusal`, `deleteRefusal`). */
export const docFileActions = Effect.fn("KinDocs.docFileActions")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  recordIds: ReadonlyArray<string>,
) {
  const result = new Map<
    string,
    { readonly rename: boolean; readonly move: boolean; readonly trash: boolean }
  >();
  if (recordIds.length === 0) return result;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND r.register_id = 'docs' AND r.record_id IN ${sql.in(recordIds)}
      AND ${seenBy(sql, viewer)}`;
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
  const on = yield* projectsOn(orgId, one);
  const filing = yield* projectFilingOf(orgId, one);
  const money = yield* moneyDocsOf(
    orgId,
    rows.map((row) => row.recordId),
  );
  for (const row of rows) {
    const rename =
      !special(row) &&
      row.projectId !== null &&
      kindOf(row) !== "playbook" &&
      !money.has(row.recordId) &&
      on.some((project) => project.recordId === row.projectId);
    const move = projectFilingAllowed(row, filing);
    const trash = deletableBy(row, false, on, money);
    if (!rename || !move || !trash) result.set(row.recordId, { rename, move, trash });
  }
  return result;
});

/** Which of these docs this viewer may delete or bring back (`deleteRefusal`'s rule). */
export const deletableDocs = Effect.fn("KinDocs.deletableDocs")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  rows: ReadonlyArray<Deletable & { readonly recordId: string }>,
) {
  const ownerLevel = viewer._tag === "ownerLevel";
  const [one, ...more] = ownerLevel ? [] : viewer.people;
  if (!ownerLevel && (one === undefined || more.length > 0)) return new Set<string>();
  const canOrganise = ownerLevel || (one !== undefined && (yield* hasFiles(orgId, one)));
  const on = canOrganise || one === undefined ? [] : yield* projectsOn(orgId, one);
  const money = canOrganise
    ? new Set<string>()
    : yield* moneyDocsOf(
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
const deleteRefusal = Effect.fn("KinDocs.deleteRefusal")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ownerLevel: boolean,
  row: Deletable,
) {
  if (special(row)) return notDeletable(row);
  if (ownerLevel) return undefined;
  if ((yield* moneyDocsOf(orgId, [row.recordId])).size > 0) return moneyDocOwners;
  return deletableBy(row, false, yield* projectsOn(orgId, personId)) ? undefined : notDeleter;
});

/**
 * A person deletes a doc (`deleted`) or brings one back, through `move`'s archive as an agent's
 * does. Who may is read here, in the write's transaction; a second delete or restore changes nothing.
 */
export const deleteByHand = Effect.fn("KinDocs.deleteByHand")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ref: { readonly key: string },
  deleted: boolean,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const ownerLevel = yield* isOwner(orgId, personId);
      const row = yield* docRow(
        orgId,
        ref,
        ownerLevel ? KIN_OWNER_LEVEL : viewerOfPeople([personId]),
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
  | { readonly _tag: "project"; readonly projectId: string; readonly partyId: string | null }
  | { readonly _tag: "unfiled" };

/**
 * Why this person may not file this doc there, from stored rows; undefined when they may. The
 * owner level files any doc they read; anyone else only one of theirs into an open project they
 * are on (`projectFilingAllowed`).
 */
export const fileRefusal = Effect.fn("KinDocs.fileRefusal")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ref: { readonly key: string },
  filing: Filing,
) {
  const ownerLevel = yield* isOwner(orgId, personId);
  const row = yield* docRow(orgId, ref, ownerLevel ? KIN_OWNER_LEVEL : viewerOfPeople([personId]));
  if (ownerLevel || (yield* hasFiles(orgId, personId))) return undefined;
  return filing._tag === "project" &&
    projectFilingAllowed(row, yield* projectFilingOf(orgId, personId), filing.projectId)
    ? undefined
    : onlyOwnerFiles;
});

/** A person files a doc from Files, by `fileRefusal`'s rule, read in the write's transaction. */
export const fileByHand = Effect.fn("KinDocs.fileByHand")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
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
              ? { partyId: filing.partyId, projectId: filing.projectId }
              : { partyId: null, projectId: null, company: false },
      );
    }),
  );
});

/** Who deleted each of these docs and when: the latest change that moved it to `dropped`. */
export const deletedOf = Effect.fn("KinDocs.deletedOf")(function* (
  orgId: KinOrgId,
  recordIds: ReadonlyArray<string>,
) {
  const found = new Map<string, { readonly at: string; readonly by: ReturnType<typeof actorOf> }>();
  if (recordIds.length === 0) return found;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    recordId: string;
    at: number;
    actorKind: string;
    actorId: string | null;
  }>`SELECT c.record_id AS "recordId", c.at, c.actor_kind AS "actorKind", c.actor_id AS "actorId"
    FROM kin_record_changes c JOIN kin_records r ON r.org_id = c.org_id
      AND r.record_id = c.record_id AND r.state = 'dropped'
    WHERE c.org_id = ${orgId} AND c.record_id IN ${sql.in(recordIds)}
      AND EXISTS (SELECT 1 FROM json_each(c.fields_json) f
        WHERE json_extract(f.value, '$.field') = 'state'
          AND json_extract(f.value, '$.to') = 'dropped')
    ORDER BY c.seq DESC`;
  for (const row of rows)
    if (!found.has(row.recordId))
      found.set(row.recordId, { at: iso(row.at), by: actorOf(row.actorKind, row.actorId) });
  return found;
});

/** Links a doc and entries or other docs both ways, so each shows the other. */
export const link = Effect.fn("KinDocs.link")(function* (
  orgId: KinOrgId,
  writer: Writer,
  ref: { readonly key: string },
  targets: ReadonlyArray<string>,
  relation: KinRecordRelation,
) {
  return yield* transaction(
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const row = yield* docRow(orgId, ref, writerSees(writer));
      const linked: Array<{
        readonly key: string;
        readonly title: string;
        readonly added: boolean;
        readonly sensitive: boolean;
      }> = [];
      for (const key of targets) {
        const other = yield* records.get(orgId, key);
        const sees = writerSees(writer);
        if (
          other === undefined ||
          (sees._tag === "people" && !(yield* viewVisible(orgId, sees.people, other.recordId)))
        )
          return yield* new KinChatError({
            reason: "not_found",
            message: `No entry or doc ${key.slice(0, 40)}. Nothing was linked.`,
          });
        if (other.recordId === row.recordId)
          return yield* new KinChatError({
            reason: "invalid_state",
            message: "A doc can't link to itself.",
          });
        const there = yield* records.link(orgId, writer, row.recordId, {
          kind: "record",
          target: other.recordId,
          relation,
        });
        const back = yield* records.link(orgId, writer, other.recordId, {
          kind: "record",
          target: row.recordId,
          relation: "relates",
        });
        linked.push({
          key: other.key,
          title: other.title,
          added: there || back,
          sensitive: other.sensitive === 1 || other.inheritedSensitive === 1,
        });
      }
      return linked;
    }),
  );
});

export const history = Effect.fn("KinDocs.history")(function* (
  orgId: KinOrgId,
  recordId: string,
  page: { readonly before?: number; readonly limit: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<VersionRow>`${selectVersion(sql)}
    WHERE org_id = ${orgId} AND record_id = ${recordId}
      AND (${page.before ?? null} IS NULL OR version < ${page.before ?? null})
    ORDER BY version DESC LIMIT ${page.limit}`;
  return rows;
});

/** Latest versions of many docs at once, for a list page. */
export const latestOf = Effect.fn("KinDocs.latestOf")(function* (
  orgId: KinOrgId,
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
      v.outside_source AS "outsideSource", v.created_at AS "createdAt"
    FROM kin_doc_versions v
    WHERE v.org_id = ${orgId} AND v.record_id IN ${sql.in(recordIds)}
      AND v.version = (SELECT MAX(w.version) FROM kin_doc_versions w
        WHERE w.org_id = v.org_id AND w.record_id = v.record_id)
    ORDER BY v.record_id`;
  return new Map(rows.map((row) => [row.recordId, row]));
});
