import {
  type AvalonAgentChange,
  type AvalonAgentId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonAgentId as AgentId,
  AvalonRecordKey,
  AvalonRecordSide,
  AvalonRecordState,
  type AvalonWorkPrincipal,
  AVALON_DISMISSED_FIELD,
  AVALON_TAKEN_DEFAULT_FIELD,
  AVALON_WAITED_DONE_FIELD,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { Patch } from "../work/AvalonRecords.ts";
import { isClosed, parseChanges } from "../work/recordRows.ts";
import { everyChange, recordOrDocSeen } from "../docs/history.ts";
import { type AvalonViewer, listMoneySeenBy, privateListField } from "../work/teamView.ts";

/** How many of an agent's changes its page lists. */
const AGENT_CHANGES_SHOWN = 20;

type FieldChange = {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
};
export const isState = Schema.is(AvalonRecordState);
const isSide = Schema.is(AvalonRecordSide);

/** "person:<id>" or "agent:<id>", as a change records who held or waited. */
const principalOf = (shown: string): AvalonWorkPrincipal | undefined => {
  const [tag, ...rest] = shown.split(":");
  const id = rest.join(":");
  if (id === "") return undefined;
  return tag === "person"
    ? { _tag: "person", personId: AvalonPersonId.make(id) }
    : tag === "agent"
      ? { _tag: "agent", agentId: AgentId.make(id) }
      : undefined;
};
export const millisOf = (shown: string | null) => {
  if (shown === null) return null;
  const at = Date.parse(shown);
  return Number.isFinite(at) ? at : undefined;
};

/**
 * Words that ride along with a move and go when it is put back; nothing to restore of their own.
 * `AVALON_TAKEN_DEFAULT_FIELD` names the question whose default made the change (`defaultTaken.ts`),
 * `AVALON_DISMISSED_FIELD` the one whose dismissal did (`dismissed.ts`), `AVALON_WAITED_DONE_FIELD` the
 * card on which the person it waited on said it was done (`factCards.ts`).
 */
export const ALONG = new Set([
  "reason",
  "handedBack",
  "untold",
  AVALON_TAKEN_DEFAULT_FIELD,
  AVALON_DISMISSED_FIELD,
  AVALON_WAITED_DONE_FIELD,
]);

/**
 * What putting back one change's old values writes, or undefined when Avalon can't do it on its own:
 * amounts, list details, a client or project moved (kept by key) and a doc's text. Links: `linkOf`.
 */
export const reversal = (change: {
  readonly kind: string;
  readonly registerId: string;
  readonly state: string;
  readonly fields: ReadonlyArray<FieldChange>;
}): Patch | undefined => {
  if (change.kind === "created")
    return ["work", "clients", "projects"].includes(change.registerId) &&
      isState(change.state) &&
      !isClosed(change.state)
      ? { state: "dropped" }
      : undefined;
  if (change.kind !== "updated") return undefined;
  const patch: Record<string, unknown> = {};
  for (const { field, from } of change.fields) {
    if (ALONG.has(field)) continue;
    switch (field) {
      case "title":
        if (from === null || from.trim() === "") return undefined;
        patch.title = from;
        break;
      case "notes":
        patch.notes = from ?? "";
        break;
      case "state":
        if (from === null || !isState(from)) return undefined;
        patch.state = from;
        break;
      case "owner": {
        const owner = from === null ? undefined : principalOf(from);
        if (owner === undefined) return undefined;
        patch.owner = owner;
        break;
      }
      case "waitingOn": {
        const waitingOn = from === null ? null : principalOf(from);
        if (waitingOn === undefined) return undefined;
        patch.waitingOn = waitingOn;
        break;
      }
      case "due":
      case "date": {
        const at = millisOf(from);
        if (at === undefined) return undefined;
        patch[field === "due" ? "dueAt" : "dateAt"] = at;
        break;
      }
      case "dueAllDay":
        if (from !== "true" && from !== "false") return undefined;
        patch.dueAllDay = from === "true";
        break;
      case "category":
        patch.category = from;
        break;
      case "side":
        if (from === null || !isSide(from)) return undefined;
        patch.side = from;
        break;
      case "repo":
        patch.repo = from;
        break;
      case "alsoOn":
        patch.fields = { alsoOn: from === null ? null : from.split(", ") };
        break;
      default:
        return undefined;
    }
  }
  return Object.keys(patch).length === 0 ? undefined : (patch as Patch);
};

/** What a "linked" change put on, for Undo to take off. */
export const linkOf = (change: {
  readonly kind: string;
  readonly at: number;
  readonly fields: ReadonlyArray<FieldChange>;
}) => {
  const [made] = change.fields;
  return change.kind === "linked" && made !== undefined && made.to !== null
    ? { kind: made.field, shown: made.to, at: change.at }
    : undefined;
};

export type Row = {
  readonly seq: number;
  readonly recordId: string;
  readonly at: number;
  readonly key: string;
  readonly title: string;
  readonly registerId: string;
  readonly state: string;
  readonly kind: "created" | "updated" | "linked";
  readonly fieldsJson: string;
  readonly wakeupId: string | null;
  readonly since: number;
  readonly sinceOther: number;
  readonly nextJson: string | null;
  readonly linkLive: number;
  readonly otherKey: string | null;
  readonly otherTitle: string | null;
  readonly otherSeen: number;
};

/** Whether `next` put back exactly what `change` replaced, as an Undo of it writes. */
export const putBack = (
  change: { readonly kind: string; readonly fields: ReadonlyArray<FieldChange> },
  next: ReadonlyArray<FieldChange>,
) => {
  if (change.kind === "created")
    return next.some((one) => one.field === "state" && one.to === "dropped");
  const own = change.fields.filter((one) => !ALONG.has(one.field));
  return (
    own.length > 0 &&
    own.every((one) =>
      next.some((back) => back.field === one.field && back.from === one.to && back.to === one.from),
    )
  );
};

// Creating a child doesn't edit its parent. Check incoming references even when this viewer
// can't see the child, returning only a blocker, never its identity (as in importUndo.usersOf).
const creationBlocked = (
  sql: SqlClient.SqlClient,
) => sql`CASE WHEN c.kind = 'created' AND r.register_id IN ('clients','projects') THEN
    r.rev <> c.rev
    OR EXISTS (SELECT 1 FROM avalon_records child WHERE child.org_id = r.org_id AND child.party_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_records child WHERE child.org_id = r.org_id AND child.project_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_docs child WHERE child.org_id = r.org_id AND child.party_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_docs child WHERE child.org_id = r.org_id AND child.project_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_record_links k WHERE k.org_id = r.org_id AND k.kind = 'record' AND k.target = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_doc_links k WHERE k.org_id = r.org_id AND k.kind = 'record' AND k.target = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_doc_jobs d WHERE d.org_id = r.org_id AND d.entry_record_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_client_touches t WHERE t.org_id = r.org_id AND t.party_id = r.record_id)
    OR EXISTS (SELECT 1 FROM avalon_records child, json_each(child.fields_json) field
      WHERE child.org_id = r.org_id AND child.record_id <> r.record_id AND instr(child.fields_json, r.record_id)
        AND field.type = 'text' AND field.value = r.record_id)
    ELSE 0 END`;

/** Whether this viewer sees the entry or doc change `c` is on. */
export const changeSeen = (sql: SqlClient.SqlClient, viewer: AvalonViewer) =>
  recordOrDocSeen(sql, viewer, { org: sql`c.org_id`, record: sql`c.record_id` });

/** What every listed change reads, `c` (`everyChange`) with its entry `r` or doc `d`, as this viewer may see it. */
export const changeSql = (sql: SqlClient.SqlClient, viewer: AvalonViewer) => {
  // What stands in the way of undoing `c`: for an add, any later change; for an update, a later
  // one to the same field. A link is its own thing: it goes back while it is there.
  const later = (only: Statement.Fragment) =>
    sql`FROM ${everyChange(
      sql,
      sql`org_id = c.org_id AND record_id = c.record_id AND seq > c.seq AND actor_kind <> 'system'`,
    )} l WHERE ${only}`;
  const inTheWay = sql`(c.kind = 'created' OR (c.kind = 'updated' AND l.kind <> 'linked'
    AND EXISTS (SELECT 1 FROM json_each(l.fields_json) lf, json_each(c.fields_json) cf
      WHERE json_extract(lf.value, '$.field') = json_extract(cf.value, '$.field')
        AND json_extract(cf.value, '$.field') NOT IN ${sql.in([...ALONG])})))`;
  const linked = sql`json_extract(c.fields_json, '$[0].to')`;
  const fields =
    viewer._tag === "ownerLevel"
      ? sql`c.fields_json`
      : sql`CASE WHEN ${listMoneySeenBy(sql, viewer)} THEN c.fields_json ELSE (
      SELECT json_group_array(json(f.value)) FROM json_each(c.fields_json) f
      WHERE json_extract(f.value, '$.field') NOT IN ('amount', 'payment', 'payments')
        AND NOT ${privateListField(sql, sql`json_extract(f.value, '$.field')`)}
    ) END`;
  return {
    columns: sql`c.seq, c.record_id AS "recordId", c.at, COALESCE(r.key, d.key) AS key,
        COALESCE(r.title, d.title) AS title, COALESCE(r.register_id, 'docs') AS "registerId",
        COALESCE(r.state, d.state) AS state, c.kind,
        CASE WHEN c.doc = 1 THEN c.fields_json ELSE ${fields} END AS "fieldsJson",
        c.wakeup_id AS "wakeupId",
        c.kind <> 'linked' AND (EXISTS (SELECT 1 ${later(inTheWay)}) OR ${creationBlocked(sql)}) AS since,
        EXISTS (SELECT 1 ${later(sql`l.kind <> 'linked'`)}) AS "sinceOther",
        (SELECT l.fields_json ${later(inTheWay)} ORDER BY l.seq LIMIT 1) AS "nextJson",
        c.kind = 'linked' AND EXISTS (SELECT 1 FROM (
            SELECT * FROM avalon_record_links UNION ALL SELECT * FROM avalon_doc_links) k
          WHERE k.org_id = c.org_id AND k.record_id = c.record_id AND k.kind = json_extract(c.fields_json, '$[0].field')
          AND k.created_at = c.at AND COALESCE(k.label, k.target) = ${linked}) AS "linkLive",
        COALESCE(o.key, od.key) AS "otherKey", COALESCE(o.title, od.title) AS "otherTitle",
        ${recordOrDocSeen(sql, viewer, {
          org: sql`c.org_id`,
          record: sql`COALESCE(o.record_id, od.record_id)`,
        })} AS "otherSeen"`,
    // A link both ways is one change: the half back to the entry linked first isn't listed.
    listed: sql`NOT (c.kind = 'linked' AND EXISTS (SELECT 1 FROM ${everyChange(
      sql,
      sql`org_id = c.org_id AND kind = 'linked' AND actor_kind = c.actor_kind
        AND actor_id = c.actor_id AND seq < c.seq AND at BETWEEN c.at - 5000 AND c.at
        AND record_id = ${linked} AND json_extract(fields_json, '$[0].to') = c.record_id`,
    )} p))`,
  };
};

/** A record link names the other end by id, or by key when it was given a label. */
export const otherEnd = (sql: SqlClient.SqlClient) => {
  const linked = sql`json_extract(c.fields_json, '$[0].to')`;
  const other = (o: Statement.Fragment) => sql`c.kind = 'linked'
    AND json_extract(c.fields_json, '$[0].field') = 'record' AND ${o}.org_id = c.org_id
    AND (${o}.record_id = ${linked} OR ${o}.key = ${linked})`;
  return sql`LEFT JOIN avalon_records o ON ${other(sql`o`)}
    LEFT JOIN avalon_docs od ON ${other(sql`od`)}`;
};

export const rowsOf = Effect.fn("AvalonAgentChanges.rows")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  seq?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const change = changeSql(sql, viewer);
  return yield* sql<Row>`SELECT ${change.columns}
      FROM ${everyChange(
        sql,
        sql`org_id = ${orgId} AND actor_kind = 'agent' AND actor_id = ${agentId}
          ${seq === undefined ? sql`` : sql`AND seq = ${seq}`}`,
      )} c
      LEFT JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      LEFT JOIN avalon_docs d ON d.org_id = c.org_id AND d.record_id = c.record_id
      ${otherEnd(sql)}
      WHERE ${changeSeen(sql, viewer)} AND ${change.listed}
      ORDER BY c.seq DESC LIMIT ${AGENT_CHANGES_SHOWN}`;
});

export const changeOf = (row: Row): AvalonAgentChange => {
  const fields = parseChanges(row.fieldsJson).filter((change) => change.field.trim() !== "");
  const change = { ...row, fields };
  const base = {
    seq: row.seq,
    at: DateTime.formatIso(DateTime.makeUnsafe(row.at)),
    key: AvalonRecordKey.make(row.key),
    title: row.title,
    registerId: row.registerId,
    kind: row.kind,
    fields: fields.map((one) => ({ field: one.field, from: one.from, to: one.to })),
  };
  if (row.kind === "linked") {
    const live = row.linkLive === 1 && linkOf(change) !== undefined;
    return {
      ...base,
      undo: live,
      since: false,
      ...(live ? {} : { undone: true }),
      ...(fields[0]?.field !== "record"
        ? {}
        : {
            linkedTo:
              row.otherKey === null || row.otherTitle === null || row.otherSeen !== 1
                ? null
                : { key: AvalonRecordKey.make(row.otherKey), title: row.otherTitle },
          }),
    };
  }
  // Nothing is in the way of a change Avalon can't put back anyway.
  const since = row.since === 1 && reversal(change) !== undefined;
  return {
    ...base,
    undo: !since && reversal(change) !== undefined,
    since,
    ...(row.nextJson !== null && putBack(change, parseChanges(row.nextJson))
      ? { undone: true }
      : {}),
    ...(since && row.kind === "created" && row.sinceOther !== 1 ? { linkedSince: true } : {}),
  };
};
