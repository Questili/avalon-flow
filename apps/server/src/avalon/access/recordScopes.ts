import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

const asJson = (value: unknown) => JSON.stringify(value);

/**
 * A scope for every record of a Space that one of the app's own rows is filed under: a doc, a
 * folder, a task's discussion. With `docs` or `chat`, only what those are filed under. Answers the
 * records that had none.
 */
export const nameRecordScopes = Effect.fn("AvalonScopes.nameRecordScopes")(function* (
  orgId: AvalonOrgId,
  only?:
    | { readonly docs: ReadonlyArray<string> }
    | { readonly chat: string }
    | { readonly record: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const docs = (column: "party_id" | "project_id") =>
    sql`SELECT ${sql.literal(column)} AS id FROM avalon_docs WHERE org_id = ${orgId}
      ${only !== undefined && "docs" in only ? sql`AND record_id IN (SELECT value FROM json_each(${asJson(only.docs)}))` : sql``}`;
  const chats = sql`SELECT task_record_id AS id FROM avalon_chats WHERE org_id = ${orgId}
    ${only !== undefined && "chat" in only ? sql`AND chat_id = ${only.chat}` : sql``}`;
  // oxlint-disable-next-line t3code/avalon-file-reads -- the record each folder is for, read to name its scope; shown to no one.
  const folders = sql`SELECT CASE WHEN instr(role, '~') > 0
      THEN substr(role, instr(role, ':') + 1, instr(role, '~') - instr(role, ':') - 1)
      ELSE substr(role, instr(role, ':') + 1) END AS id
    FROM avalon_files WHERE org_id = ${orgId}
      AND (role LIKE 'client:%' OR role LIKE 'project:%' OR role LIKE 'task:%')`;
  const filed =
    only === undefined
      ? sql`${docs("party_id")} UNION ${docs("project_id")} UNION ${chats} UNION ${folders}`
      : "docs" in only
        ? sql`${docs("party_id")} UNION ${docs("project_id")}`
        : "chat" in only
          ? chats
          : sql`SELECT ${only.record} AS id`;
  const rows = yield* sql<{ id: string }>`INSERT INTO avalon_scopes
      (org_id, scope_id, kind, label, ref_id, created_at)
    SELECT ${orgId}, 'project:' || i.id, 'project', i.id, i.id, ${yield* Clock.currentTimeMillis}
    FROM (${filed}) w JOIN avalon_engine_ids i ON i.org_id = ${orgId} AND i.id = w.id
    WHERE NOT EXISTS (SELECT 1 FROM avalon_scopes s WHERE s.org_id = ${orgId}
      AND s.ref_id = i.id AND s.kind = 'project')
    ON CONFLICT DO NOTHING RETURNING ref_id AS id`;
  return rows.map((row) => row.id);
});

/** Of the records with a scope (or of `ids`), which each person below the owner level may open. */
export const recordOpenings = Effect.fn("AvalonScopes.recordOpenings")(function* (
  orgId: AvalonOrgId,
  ids?: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const records = (yield* sql<{ id: string }>`SELECT s.ref_id AS id FROM avalon_scopes s
    JOIN avalon_engine_ids i ON i.org_id = s.org_id AND i.id = s.ref_id
    WHERE s.org_id = ${orgId} AND s.kind = 'project'
      ${ids === undefined ? sql`` : sql`AND s.ref_id IN (SELECT value FROM json_each(${asJson(ids)}))`}
    ORDER BY s.ref_id`).map((row) => row.id);
  if (records.length === 0) return [];
  const people = yield* sql<{ id: string }>`SELECT p.person_id AS id FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND NOT ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY p.person_id`;
  const store = yield* spaceStore();
  // What the record is called now, for whoever is told what a doc is filed under.
  const titles = yield* store.titles(orgId, systemWho(), records);
  yield* sql`UPDATE avalon_scopes SET label = t.title FROM (SELECT json_extract(value, '$[0]') AS id,
      json_extract(value, '$[1]') AS title FROM json_each(${asJson([...titles])})) t
    WHERE org_id = ${orgId} AND kind = 'project' AND ref_id = t.id AND t.title <> ''
      AND label <> t.title`;
  const out: Array<readonly [record: string, person: string]> = [];
  for (const { id } of people) {
    const who = yield* store.who(orgId, { id, owner: false });
    for (const record of (yield* store.titles(orgId, who, records)).keys()) out.push([record, id]);
  }
  return out;
});
