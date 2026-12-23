import {
  EnvironmentId,
  AVALON_RECORD_LINKED_FROM_CAP,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  ThreadId,
  type AvalonOrgId,
  type AvalonRecord,
  type AvalonRecordDetail,
  type AvalonRecordLink,
  type AvalonRecordRelation,
  type AvalonRecordState,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { liveScopes } from "../access/liveScopes.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { changeStampKey, outsideStamp, stampEvent } from "../lead/OutsideContent.ts";
import { closeSubject } from "../open/closeSubject.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import { recordIdFor, type Writer } from "../work/AvalonRecords.ts";
import { CodingAgentTap, markedKey } from "../work/keyCall.ts";
import { keyRefusal } from "../work/keyGuard.ts";
import { parseFields, type FieldValue } from "../work/lists.ts";
import {
  actorOf,
  iso,
  parseChanges,
  principalId,
  samePrincipal,
  unavailable,
  type RecordRow,
} from "../work/recordRows.ts";
import {
  bumpTeamSeqs,
  listNumberSeenBy,
  seenBy,
  stableBinding,
  teamGuard,
  teamVisible,
  viewGuard,
  type AvalonViewer,
} from "../work/teamView.ts";
import {
  docFilesKeptToOwners,
  docHomeEntry,
  docInheritedSensitive,
  docSeenBy,
  docTeammateReaders,
} from "./access.ts";
import { nextChangeSeq } from "./history.ts";
import { indexDoc } from "./search.ts";

/**
 * Docs' own storage over `avalon_docs`, `avalon_doc_sequences`, `avalon_doc_links`, `avalon_doc_changes`, and
 * `avalon_doc_search`. Zero reads or writes of `avalon_records` for docs.
 */

type FieldChange = {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
};

const FieldChanges = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      field: Schema.String,
      from: Schema.NullOr(Schema.String),
      to: Schema.NullOr(Schema.String),
    }),
  ),
);
const encodeFieldChanges = Schema.encodeEffect(FieldChanges);

const JsonRecord = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const encodeJsonRecord = Schema.encodeEffect(JsonRecord);

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const conflict = (key: string, rev: number) =>
  new AvalonChatError({
    reason: "conflict",
    message: `${key} changed since you read it; it is at revision ${rev} now. Read it again.`,
  });

const textBy = (writer: Writer) =>
  writer.actor._tag === "person" ? writer.actor.personId : (writer.askedBy ?? null);
const actorIdOf = (writer: Writer) =>
  writer.actor._tag === "agent"
    ? writer.actor.agentId
    : writer.actor._tag === "person"
      ? writer.actor.personId
      : null;
const shown = (value: string | number | boolean | null | undefined) =>
  value === null || value === undefined ? null : String(value);
const shownPrincipal = (who: AvalonWorkPrincipal | null | undefined) =>
  who === null || who === undefined ? null : `${who._tag}:${principalId(who)}`;
const issuedNumber = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? { number: value.trim() } : {};

/** Selects `avalon_docs r` in the `RecordRow` shape used by `toDocRow` and `Docs`. */
export const selectDocs = (sql: SqlClient.SqlClient) => sql`SELECT
    r.org_id AS "orgId", r.record_id AS "recordId", 'docs' AS "registerId", r.key, r.title,
    r.state, NULL AS "waitingOnKind", NULL AS "waitingOnId",
    r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", 'ours' AS side, r.category,
    NULL AS "dueAt", 0 AS "dueAllDay", r.sensitive, r.team_shared AS "teamShared", r.confirmed,
    r.notes, r.title_by AS "titleBy", r.notes_by AS "notesBy", r.rev,
    r.source_chat_id AS "sourceChatId", r.source_message_id AS "sourceMessageId",
    r.created_by_kind AS "createdByKind", r.created_by_id AS "createdById",
    r.assigned_by_person_id AS "assignedBy", r.assigned_by_agent_id AS "assignedByAgent",
    r.assigned_at AS "assignedAt",
    NULL AS "handedBackKind", NULL AS "handedBackId", NULL AS "handedBackAt",
    r.marked_by_person_id AS "markedBy", r.origin_key AS "originKey",
    r.created_at AS "createdAt", r.updated_at AS "updatedAt", r.closed_at AS "closedAt",
    r.party_id AS "partyId", r.project_id AS "projectId", NULL AS repo,
    r.fields_json AS "fieldsJson", NULL AS "amountMinor", NULL AS currency,
    NULL AS "dateAt", 0 AS "dateAllDay", NULL AS "repeatJson",
    NULL AS "stepsJson", NULL AS urgent,
    0 AS paid, 0 AS withheld, 0 AS credited, 0 AS "takesPayments",
    pa.key AS "partyKey", pa.title AS "partyTitle", pa.category AS "partyCategory",
    pj.key AS "projectKey", pj.title AS "projectTitle",
    (${docInheritedSensitive(sql)} OR ${docFilesKeptToOwners(sql)}) AS "inheritedSensitive",
    0 AS working, NULL AS "pullUrl"
  FROM avalon_docs r
  LEFT JOIN avalon_records pa ON pa.org_id = r.org_id AND pa.record_id = ${docHomeEntry(sql, "party_id")}
  LEFT JOIN avalon_records pj ON pj.org_id = r.org_id AND pj.record_id = ${docHomeEntry(sql, "project_id")}`;

export const getDocByKey = Effect.fn("AvalonDocsStore.byKey")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RecordRow>`${selectDocs(sql)}
    WHERE r.org_id = ${orgId} AND r.key = ${key} ORDER BY r.record_id`;
  return row;
});

export const getDocById = Effect.fn("AvalonDocsStore.byId")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RecordRow>`${selectDocs(sql)}
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} ORDER BY r.record_id`;
  return row;
});

const nextDocKey = Effect.fn("AvalonDocsStore.nextKey")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ num: number }>`INSERT INTO avalon_doc_sequences (org_id, next_number)
    VALUES (${orgId}, 2)
    ON CONFLICT (org_id) DO UPDATE SET next_number = next_number + 1
    RETURNING next_number - 1 AS num`;
  return AvalonRecordKey.make(`D-${row?.num ?? 1}`);
});

const ownerExists = Effect.fn("AvalonDocsStore.ownerExists")(function* (
  orgId: AvalonOrgId,
  owner: AvalonWorkPrincipal,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    owner._tag === "person"
      ? yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${owner.personId}`
      : yield* sql`SELECT 1 FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${owner.agentId}`;
  if (rows.length === 0)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: `No ${owner._tag} ${principalId(owner).slice(0, 40)} in this organisation.`,
    });
});

const targetEntry = Effect.fn("AvalonDocsStore.targetEntry")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  list: "clients" | "projects",
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    key: string;
    title: string;
    partyId: string | null;
    state: AvalonRecordState;
  }>`SELECT key, title, party_id AS "partyId", state FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${recordId} AND register_id = ${list}`;
  if (row === undefined)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: `No ${list === "clients" ? "client" : "project"} ${recordId.slice(0, 40)} here.`,
    });
  return row;
});

const logDocChange = Effect.fn("AvalonDocsStore.logChange")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  doc: { readonly recordId: string; readonly rev: number },
  kind: "created" | "updated" | "linked",
  fields: ReadonlyArray<FieldChange>,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const seq = yield* nextChangeSeq();
  yield* sql`INSERT INTO avalon_doc_changes (
      seq, org_id, record_id, rev, at, actor_kind, actor_id, via, kind, fields_json,
      wakeup_id, chat_id, asked_by_person_id, coding_agent_key
    ) VALUES (
      ${seq}, ${orgId}, ${doc.recordId}, ${doc.rev}, ${now}, ${writer.actor._tag}, ${actorIdOf(writer)},
      ${writer.via}, ${kind}, ${yield* encodeFieldChanges(fields)},
      ${writer.wakeupId ?? null}, ${writer.chatId ?? null},
      ${writer.actor._tag === "agent" ? (writer.askedBy ?? null) : null},
      ${(yield* markedKey(writer)) ?? null}
    )`;
  // What the agent's turn had read from outside, so another turn told of this change is told that.
  if (writer.actor._tag === "agent")
    yield* stampEvent(
      orgId,
      changeStampKey(doc.recordId, seq),
      writer.outside ??
        (writer.wakeupId === undefined
          ? undefined
          : yield* outsideStamp({ orgId, wakeupId: writer.wakeupId })),
    );
  yield* liveScopes(sql).followRecordFacts(orgId, [doc.recordId]);
});

export const createDoc = Effect.fn("AvalonDocsStore.create")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  input: {
    readonly originKey: string;
    readonly title: string;
    readonly owner: AvalonWorkPrincipal;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly category?: string;
    readonly fields?: Readonly<Record<string, FieldValue>>;
    readonly sensitive?: boolean;
    readonly source?: { readonly chatId: AvalonChatId; readonly messageId: AvalonMessageId };
    readonly requestHash?: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const recordId = recordIdFor(orgId, input.originKey);
  const existing = yield* getDocById(orgId, recordId);
  const guardInput = { list: "docs" as const, ...input };
  if (writer.teammate === true && writer.actor._tag === "person")
    yield* teamGuard(orgId, writer.actor.personId, {
      row: existing,
      changes: false,
      input: guardInput,
    });
  const guarded =
    writer.view === undefined
      ? undefined
      : yield* viewGuard(
          orgId,
          writer.view,
          { row: existing, changes: false, input: guardInput },
          writer.actor._tag === "agent" && writer.wakeupId !== undefined
            ? {
                agentId: writer.actor.agentId,
                wakeupId: writer.wakeupId,
                headStartFor: writer.headStartFor,
                draftCard: writer.draftCard,
              }
            : undefined,
        );
  if (existing !== undefined) {
    const [stored] = yield* sql<{ hash: string | null }>`SELECT request_hash AS hash
      FROM avalon_docs WHERE org_id = ${orgId} AND record_id = ${recordId}`;
    if (
      input.requestHash !== undefined &&
      stored?.hash != null &&
      stored.hash !== input.requestHash
    )
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "That retry key already created a different entry.",
      });
    return { row: existing, created: false };
  }
  const title = input.title.trim();
  if (title === "" || title.length > 200)
    return yield* invalid("A doc title must be between 1 and 200 characters.");
  yield* ownerExists(orgId, input.owner);
  const projectId = input.projectId ?? null;
  const project = projectId === null ? undefined : yield* targetEntry(orgId, projectId, "projects");
  const inherited = project?.partyId ?? null;
  const partyId =
    input.partyId !== undefined
      ? input.partyId
      : guarded !== undefined &&
          inherited !== null &&
          !(yield* teamVisible(orgId, guarded.draftFor, [inherited])).has(inherited)
        ? null
        : inherited;
  const party = partyId === null ? undefined : yield* targetEntry(orgId, partyId, "clients");
  const baseFields: Record<string, unknown> = { ...input.fields };
  if (guarded !== undefined) baseFields.draftFor = guarded.draftFor;
  const now = yield* Clock.currentTimeMillis;
  const key = yield* nextDocKey(orgId);
  const author = textBy(writer);
  const assignedBy = writer.askedBy ?? null;
  const givenAway =
    !(writer.actor._tag === "agent" && samePrincipal(writer.actor, input.owner)) &&
    !(writer.actor._tag === "person" && samePrincipal(writer.actor, input.owner));
  yield* sql`INSERT INTO avalon_docs (
      org_id, record_id, key, title, state, owner_kind, owner_id, party_id, project_id,
      category, sensitive, team_shared, confirmed, notes, fields_json, rev,
      source_chat_id, source_message_id, created_by_kind, created_by_id,
      assigned_by_person_id, assigned_by_agent_id, assigned_at,
      marked_by_person_id, asked_by_person_id, title_by, notes_by, request_hash,
      origin_key, created_at, updated_at, closed_at
    ) VALUES (
      ${orgId}, ${recordId}, ${key}, ${title}, 'open',
      ${input.owner._tag}, ${principalId(input.owner)}, ${partyId}, ${projectId},
      ${input.category ?? null}, ${input.sensitive === true ? 1 : 0},
      ${writer.teamShared === true ? 1 : 0}, 1, '',
      ${yield* encodeJsonRecord(baseFields)}, 1,
      ${input.source?.chatId ?? null}, ${input.source?.messageId ?? null},
      ${writer.actor._tag}, ${actorIdOf(writer)},
      ${assignedBy},
      ${givenAway && writer.actor._tag === "agent" && writer.askedBy == null ? writer.actor.agentId : null},
      ${assignedBy === null ? null : now},
      ${input.sensitive === true && guarded === undefined ? author : null},
      ${author}, ${author}, NULL, ${input.requestHash ?? null},
      ${input.originKey}, ${now}, ${now}, NULL
    )`;
  if (input.source !== undefined) {
    yield* sql`INSERT INTO avalon_doc_links (org_id, record_id, kind, target, relation, chat_id, label, created_at)
      VALUES (${orgId}, ${recordId}, 'message', ${input.source.messageId}, 'source', ${input.source.chatId}, NULL, ${now})
      ON CONFLICT DO NOTHING`;
  }
  const changes: Array<FieldChange> = [
    { field: "title", from: null, to: title },
    { field: "state", from: null, to: "open" },
    { field: "owner", from: null, to: shownPrincipal(input.owner) },
    ...(party === undefined ? [] : [{ field: "party", from: null, to: party.key }]),
    ...(project === undefined ? [] : [{ field: "project", from: null, to: project.key }]),
    ...(input.category === undefined
      ? []
      : [{ field: "category", from: null, to: input.category }]),
    ...(input.sensitive === true ? [{ field: "sensitive", from: null, to: "true" }] : []),
  ];
  yield* logDocChange(orgId, writer, { recordId, rev: 1 }, "created", changes, now);
  yield* indexDoc(orgId, recordId);
  const readers = yield* docTeammateReaders(orgId, recordId);
  yield* bumpTeamSeqs(orgId, readers);
  const row = yield* getDocById(orgId, recordId);
  if (row === undefined) return yield* unavailable;
  return { row, created: true };
});

/**
 * An agent never writes over what a person changed on the doc since its turn was last addressed
 * (`Writer.since`). The text itself keeps to its own base version (`docs.ts`).
 */
const keptForPerson = Effect.fn("AvalonDocsStore.keptForPerson")(function* (
  orgId: AvalonOrgId,
  since: NonNullable<Writer["since"]>,
  row: RecordRow,
  writes: ReadonlySet<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ seq: number; at: number; actorId: string; fieldsJson: string }>`
    SELECT seq, at, actor_id AS "actorId", fields_json AS "fieldsJson" FROM avalon_doc_changes
    WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND actor_kind = 'person'
      AND actor_id IS NOT NULL AND kind = 'updated' AND at >= ${since.at} AND wakeup_id IS NULL
    ORDER BY seq DESC`;
  const changed = rows.some(
    (change) =>
      !since.woke.includes(change.seq) &&
      !(change.actorId === since.tappedBy && change.at <= since.at) &&
      parseChanges(change.fieldsJson).some((one) => writes.has(one.field)),
  );
  if (changed)
    return yield* new AvalonChatError({
      reason: "conflict",
      message: `Nothing changed on ${row.key}: someone changed it since you were asked. Tell whoever asked, and change it only if they say so.`,
    });
});

export const updateDoc = Effect.fn("AvalonDocsStore.update")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  key: string,
  patch: {
    readonly title?: string;
    readonly partyId?: string | null;
    readonly projectId?: string | null;
    readonly fields?: Readonly<Record<string, FieldValue | null>>;
    readonly category?: string | null;
    readonly owner?: AvalonWorkPrincipal;
    readonly sensitive?: boolean;
    readonly team?: boolean;
    readonly state?: "open" | "dropped";
  },
  expectedRev?: number,
  extraChanges: ReadonlyArray<FieldChange> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* getDocByKey(orgId, key);
      if (row === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: `No doc ${key.slice(0, 40)}.`,
        });
      if ((yield* markedKey(writer)) !== undefined && (yield* CodingAgentTap) === undefined) {
        const refused = keyRefusal({
          list: "docs",
          money: { paidOverTime: false, carriesAmount: false },
          state: patch.state ?? row.state,
          numbered: false,
        });
        if (refused !== undefined) return yield* refused;
      }
      // Who may change it is settled before its revision is said: a hidden doc answers as none.
      const write = { row, changes: true, input: patch };
      if (writer.teammate === true && writer.actor._tag === "person")
        yield* teamGuard(orgId, writer.actor.personId, write);
      if (writer.view !== undefined) yield* viewGuard(orgId, writer.view, write);
      if (expectedRev !== undefined && row.rev !== expectedRev)
        return yield* conflict(row.key, row.rev);

      const beforeReaders = yield* docTeammateReaders(orgId, row.recordId);
      const now = yield* Clock.currentTimeMillis;
      const author = textBy(writer);
      const sets: Record<string, unknown> = {};
      const changes: Array<FieldChange> = [...extraChanges];

      if (patch.title !== undefined) {
        const title = patch.title.trim();
        if (title === "" || title.length > 200)
          return yield* invalid("A doc title must be between 1 and 200 characters.");
        if (title !== row.title) {
          changes.push({ field: "title", from: row.title, to: title });
          sets.title = title;
          sets.title_by = author ?? row.titleBy;
        }
      }
      const project =
        patch.projectId == null
          ? undefined
          : yield* targetEntry(orgId, patch.projectId, "projects");
      const projectId = patch.projectId === undefined ? row.projectId : patch.projectId;
      // Filed under another project, a doc with the old project's client, or none, takes the new one's.
      const [was] =
        project === undefined || projectId === row.projectId || row.projectId === null
          ? []
          : yield* sql<{ partyId: string | null }>`SELECT party_id AS "partyId" FROM avalon_records
              WHERE org_id = ${orgId} AND record_id = ${row.projectId}`;
      const partyId =
        patch.partyId !== undefined
          ? patch.partyId
          : project !== undefined &&
              (row.partyId === null || (was !== undefined && was.partyId === row.partyId))
            ? project.partyId
            : row.partyId;
      if (partyId !== row.partyId) {
        const party = partyId === null ? undefined : yield* targetEntry(orgId, partyId, "clients");
        changes.push({ field: "party", from: row.partyKey, to: party?.key ?? null });
        sets.party_id = partyId;
      }
      if (projectId !== row.projectId) {
        changes.push({ field: "project", from: row.projectKey, to: project?.key ?? null });
        sets.project_id = projectId;
      }
      if (patch.fields !== undefined) {
        const current: Record<string, unknown> = { ...parseFields(row.fieldsJson) };
        let changed = false;
        for (const [field, value] of Object.entries(patch.fields)) {
          const before = current[field] ?? null;
          if (before === value) continue;
          if (value === null) delete current[field];
          else current[field] = value;
          changes.push({
            field,
            from: before === null ? null : String(before),
            to: value === null ? null : String(value),
          });
          changed = true;
        }
        if (changed) sets.fields_json = yield* encodeJsonRecord(current);
      }
      if (patch.category !== undefined && patch.category !== row.category) {
        changes.push({ field: "category", from: row.category, to: patch.category });
        sets.category = patch.category;
      }
      const state = patch.state ?? row.state;
      if (patch.owner !== undefined) {
        const held = actorOf(row.ownerKind, row.ownerId);
        if (held._tag === "system" || !samePrincipal(held, patch.owner)) {
          if (state === "dropped")
            return yield* invalid(
              `${row.key} is deleted. Bring it back before giving it to someone.`,
            );
          yield* ownerExists(orgId, patch.owner);
          changes.push({
            field: "owner",
            from: held._tag === "system" ? null : shownPrincipal(held),
            to: shownPrincipal(patch.owner),
          });
          sets.owner_kind = patch.owner._tag;
          sets.owner_id = principalId(patch.owner);
          // Whoever asked for this change gave it, never whoever gave it last time.
          const assignedBy = writer.askedBy ?? null;
          sets.assigned_by_person_id = assignedBy;
          sets.assigned_at = assignedBy === null ? null : now;
          sets.assigned_by_agent_id =
            writer.actor._tag === "agent" &&
            assignedBy === null &&
            !samePrincipal(writer.actor, patch.owner)
              ? writer.actor.agentId
              : null;
        }
      }
      // An owner-level label with no one to name is the owner's: it ends a draft's read.
      const labelBy = Effect.gen(function* () {
        if (author !== null || writer.view !== undefined || writer.teammate === true) return author;
        const [owner] = yield* sql<{ id: string }>`SELECT p.person_id AS id FROM avalon_people p
          WHERE p.org_id = ${orgId} AND ${sql.literal(accessSql("p"))} = 'owner'
          ORDER BY p.access = 'owner' DESC, p.person_id LIMIT 1`;
        return owner === undefined ? null : AvalonPersonId.make(owner.id);
      });
      if (patch.sensitive === true && row.sensitive === 0) {
        changes.push({ field: "sensitive", from: "false", to: "true" });
        sets.sensitive = 1;
        sets.marked_by_person_id = yield* labelBy;
      } else if (patch.sensitive === true && row.markedBy === null) {
        sets.marked_by_person_id = yield* labelBy;
      } else if (
        patch.sensitive === false &&
        row.sensitive === 1 &&
        writer.actor._tag === "person"
      ) {
        changes.push({ field: "sensitive", from: "true", to: "false" });
        sets.sensitive = 0;
        sets.marked_by_person_id = null;
      }
      if (patch.team !== undefined && (patch.team ? 1 : 0) !== row.teamShared) {
        changes.push({ field: "team", from: shown(row.teamShared === 1), to: shown(patch.team) });
        sets.team_shared = patch.team ? 1 : 0;
      }
      if (state !== row.state) {
        changes.push({ field: "state", from: row.state, to: state });
        sets.state = state;
        sets.closed_at = state === "dropped" ? now : null;
      }

      if (changes.length === 0 && Object.keys(sets).length === 0) return row;
      if (writer.since !== undefined)
        yield* keptForPerson(
          orgId,
          writer.since,
          row,
          new Set(changes.map((one) => one.field).filter((field) => field !== "version")),
        );

      const save = Effect.fnUntraced(function* (
        by: Writer,
        rev: number,
        values: Record<string, unknown>,
        fields: ReadonlyArray<FieldChange>,
      ) {
        const saved = yield* sql`UPDATE avalon_docs
          SET ${sql.update({ ...values, rev: rev + 1, updated_at: now })}
          WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND rev = ${rev}
          RETURNING rev`;
        if (saved.length === 0) return yield* conflict(row.key, rev);
        yield* logDocChange(
          orgId,
          by,
          { recordId: row.recordId, rev: rev + 1 },
          "updated",
          fields,
          now,
        );
      });
      yield* save(writer, row.rev, sets, changes);
      // Only a person lowers what is sensitive. Moved by anything else out of a labelled client or
      // project, a doc takes the label itself, as Avalon Flow's own change.
      if (writer.actor._tag !== "person" && (row.sensitive === 1 || row.inheritedSensitive === 1)) {
        const moved = yield* getDocById(orgId, row.recordId);
        if (moved !== undefined && moved.sensitive === 0 && moved.inheritedSensitive === 0)
          yield* save(
            {
              actor: { _tag: "system" },
              via: writer.via,
              ...(writer.wakeupId === undefined ? {} : { wakeupId: writer.wakeupId }),
              ...(writer.chatId === undefined ? {} : { chatId: writer.chatId }),
            },
            moved.rev,
            { sensitive: 1 },
            [{ field: "sensitive", from: "false", to: "true" }],
          );
      }
      yield* indexDoc(orgId, row.recordId);

      if (state === "dropped" && row.state !== "dropped") {
        const chat = yield* Effect.serviceOption(AvalonChatService);
        if (Option.isSome(chat)) {
          yield* closeSubject(
            {
              orgId,
              recordId: row.recordId,
              key: row.key,
              registerId: "docs",
              state,
              sparing: writer.answering ?? [],
              now,
            },
            chat.value,
          );
          yield* chat.value.mootAsks({ orgId, reason: { kind: "record", key: row.key, state } });
        }
      }

      const afterReaders = yield* docTeammateReaders(orgId, row.recordId);
      yield* bumpTeamSeqs(orgId, [...new Set([...beforeReaders, ...afterReaders])]);
      const updated = yield* getDocById(orgId, row.recordId);
      if (updated === undefined) return yield* unavailable;
      return updated;
    }),
  );
});

/** Adds a link from doc `recordId` in `avalon_doc_links`; returns true if newly inserted. */
export const linkDoc = Effect.fn("AvalonDocsStore.link")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  recordId: string,
  link: {
    readonly kind: AvalonRecordLink["kind"];
    readonly target: string;
    readonly relation: AvalonRecordRelation;
    readonly chatId?: string;
    readonly label?: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const inserted = yield* sql`INSERT INTO avalon_doc_links (
      org_id, record_id, kind, target, relation, chat_id, label, created_at
    ) VALUES (
      ${orgId}, ${recordId}, ${link.kind}, ${link.target}, ${link.relation},
      ${link.chatId ?? null}, ${link.label ?? null}, ${now}
    ) ON CONFLICT DO NOTHING RETURNING record_id`;
  if (inserted.length === 0) return false;
  const [doc] = yield* sql<{ rev: number }>`SELECT rev FROM avalon_docs
    WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  if (doc !== undefined) {
    yield* logDocChange(
      orgId,
      writer,
      { recordId, rev: doc.rev },
      "linked",
      [{ field: link.kind, from: null, to: link.label ?? link.target }],
      now,
    );
    yield* bumpTeamSeqs(orgId, yield* docTeammateReaders(orgId, recordId));
  }
  return true;
});

/** Takes one link off doc `recordId`, by what its history shows or by its target. */
export const unlinkDoc = Effect.fn("AvalonDocsStore.unlink")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  recordId: string,
  link:
    | { readonly kind: string; readonly shown: string; readonly at: number }
    | { readonly kind: string; readonly target: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const [gone] = yield* sql<{ target: string; shown: string }>`DELETE FROM avalon_doc_links
    WHERE org_id = ${orgId} AND record_id = ${recordId} AND kind = ${link.kind}
      AND ${
        "target" in link
          ? sql`target = ${link.target}`
          : sql`created_at = ${link.at} AND COALESCE(label, target) = ${link.shown}`
      }
    RETURNING target, COALESCE(label, target) AS shown`;
  if (gone === undefined) return undefined;
  const doc = yield* getDocById(orgId, recordId);
  if (doc !== undefined) {
    const now = yield* Clock.currentTimeMillis;
    yield* logDocChange(
      orgId,
      writer,
      doc,
      "linked",
      [{ field: link.kind, from: gone.shown, to: null }],
      now,
    );
    yield* bumpTeamSeqs(orgId, yield* docTeammateReaders(orgId, recordId));
  }
  return gone.target;
});

type DocLinkRow = {
  readonly kind: AvalonRecordLink["kind"];
  readonly relation: AvalonRecordLink["relation"];
  readonly target: string;
  readonly chatId: string | null;
  readonly label: string | null;
  readonly createdAt: number;
  readonly otherId: string | null;
  readonly otherKey: AvalonRecordKey | null;
  readonly otherTitle: string | null;
  readonly otherNumber: unknown;
  readonly otherDeleted: number | null;
  readonly workerId: string | null;
  readonly workerThreadId: string | null;
  readonly workerEnvironmentId: string | null;
  readonly workerEndedAt: number | null;
  readonly workerPullUrl: string | null;
  readonly workerPullNumber: number | null;
};

/** Links outgoing from doc `recordId`, without any to a doc or entry `viewer` can't see. */
export const docLinksOf = Effect.fn("AvalonDocsStore.linksOf")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<DocLinkRow>`SELECT l.kind, l.relation, l.target, l.chat_id AS "chatId",
      l.label, l.created_at AS "createdAt",
      COALESCE(d.record_id, o.record_id) AS "otherId",
      COALESCE(d.key, o.key) AS "otherKey",
      COALESCE(d.title, o.title) AS "otherTitle",
      (SELECT json_extract(r.fields_json, '$.number') FROM avalon_records r
        WHERE d.record_id IS NULL AND r.org_id = o.org_id AND r.record_id = o.record_id
          AND ${listNumberSeenBy(sql, viewer)}) AS "otherNumber",
      CASE WHEN d.record_id IS NOT NULL THEN (d.state = 'dropped') ELSE 0 END AS "otherDeleted",
      k.worker_id AS "workerId", k.thread_id AS "workerThreadId",
      k.environment_id AS "workerEnvironmentId", k.ended_at AS "workerEndedAt",
      k.pull_request_url AS "workerPullUrl", k.pull_request_number AS "workerPullNumber"
    FROM avalon_doc_links l
    LEFT JOIN avalon_docs d ON l.kind = 'record' AND d.org_id = l.org_id AND d.record_id = l.target
    LEFT JOIN avalon_records o ON l.kind = 'record' AND d.record_id IS NULL
      AND o.org_id = l.org_id AND o.record_id = l.target
    LEFT JOIN avalon_workers k ON l.kind = 'worker' AND k.org_id = l.org_id AND k.worker_id = l.target
    WHERE l.org_id = ${orgId} AND l.record_id = ${recordId}
      AND (l.kind <> 'record'
        OR EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = d.org_id
          AND r.record_id = d.record_id AND ${docSeenBy(sql, viewer)})
        OR EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = o.org_id
          AND r.record_id = o.record_id AND ${seenBy(sql, viewer)}))
    ORDER BY l.created_at, l.kind, l.target`;
  return rows.map((row): AvalonRecordLink => ({
    kind: row.kind,
    relation: row.relation,
    target: row.target,
    chatId: row.chatId === null ? null : AvalonChatId.make(row.chatId),
    label: row.label,
    createdAt: iso(row.createdAt),
    ...(row.otherId === null || row.otherKey === null || row.otherTitle === null
      ? {}
      : {
          record: {
            recordId: AvalonRecordId.make(row.otherId),
            key: row.otherKey,
            title: row.otherTitle as AvalonRecord["title"],
          },
          ...issuedNumber(row.otherNumber),
          ...(row.otherDeleted === 1 ? { deleted: true as const } : {}),
        }),
    ...(row.workerId === null
      ? {}
      : {
          worker: {
            threadId: row.workerThreadId === null ? null : ThreadId.make(row.workerThreadId),
            remoteEnvironmentId:
              row.workerEnvironmentId === null ? null : EnvironmentId.make(row.workerEnvironmentId),
            running: row.workerEndedAt === null,
            pullRequest:
              row.workerPullUrl === null || row.workerPullNumber === null
                ? null
                : { url: row.workerPullUrl, number: row.workerPullNumber },
          },
        }),
  }));
});

/** Docs and entries linking to doc `recordId` that `viewer` sees, excluding reciprocal links. */
export const docLinkedFromOf = Effect.fn("AvalonDocsStore.linkedFromOf")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const org = stableBinding(sql, orgId);
  const target = stableBinding(sql, recordId);
  const rows = yield* sql<{
    relation: AvalonRecordLink["relation"];
    createdAt: number;
    recordId: AvalonRecordId;
    key: AvalonRecordKey;
    title: AvalonRecord["title"];
    number: unknown;
    total: number;
  }>`SELECT relation, createdAt, recordId, key, title, number, COUNT(*) OVER () AS total FROM (
      SELECT l.relation, l.created_at AS createdAt, r.record_id AS recordId, r.key, r.title,
        NULL AS number
      FROM avalon_doc_links l
      JOIN avalon_docs r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${org} AND l.kind = 'record' AND l.target = ${target}
        AND NOT EXISTS (SELECT 1 FROM avalon_doc_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND ${docSeenBy(sql, viewer)}
      UNION ALL
      SELECT l.relation, l.created_at AS createdAt, r.record_id AS recordId, r.key, r.title,
        CASE WHEN ${listNumberSeenBy(sql, viewer)} THEN json_extract(r.fields_json, '$.number') END AS number
      FROM avalon_record_links l
      JOIN avalon_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${org} AND l.kind = 'record' AND l.target = ${target}
        AND NOT EXISTS (SELECT 1 FROM avalon_doc_links b WHERE b.org_id = l.org_id
          AND b.record_id = l.target AND b.kind = 'record' AND b.target = l.record_id)
        AND ${seenBy(sql, viewer)}
    )
    ORDER BY createdAt DESC, key
    LIMIT ${stableBinding(sql, AVALON_RECORD_LINKED_FROM_CAP)}`;
  const more = (rows[0]?.total ?? 0) - rows.length;
  return {
    ...(rows.length === 0
      ? {}
      : {
          linkedFrom: rows.map((row): AvalonRecordLink => ({
            kind: "record",
            relation: row.relation,
            target: row.recordId,
            chatId: null,
            label: null,
            createdAt: iso(row.createdAt),
            record: { recordId: row.recordId, key: row.key, title: row.title },
            ...issuedNumber(row.number),
          })),
        }),
    ...(more > 0 ? { linkedFromMore: more } : {}),
  } satisfies Pick<AvalonRecordDetail, "linkedFrom" | "linkedFromMore">;
});

/** Latest change sequence for doc `recordId`. */
export const docSeq = Effect.fn("AvalonDocsStore.docSeq")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM avalon_doc_changes WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  return row?.seq ?? 0;
});

/** Latest change sequence across docs for `orgId`. */
export const docsSeq = Effect.fn("AvalonDocsStore.docsSeq")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM avalon_doc_changes WHERE org_id = ${orgId}`;
  return row?.seq ?? 0;
});

/** Who deleted each of these docs and when: the latest change in `avalon_doc_changes` to `dropped`. */
export const docDeletedOf = Effect.fn("AvalonDocsStore.deletedOf")(function* (
  orgId: AvalonOrgId,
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
    FROM avalon_doc_changes c JOIN avalon_docs r ON r.org_id = c.org_id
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
