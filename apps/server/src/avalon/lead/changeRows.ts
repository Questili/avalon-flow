import {
  type AvalonAgentId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonAgentId as AgentId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonAgentChange } from "@t3tools/contracts/avalonLead";
import type { AvalonWorkPrincipal } from "@t3tools/contracts/avalonWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { docSeenBy } from "../docs/access.ts";
import type { updateDoc } from "../docs/store.ts";
import { recentChangesFor, type RecentChange } from "../spaceEngine/history/recent.ts";
import { parseChanges } from "../work/recordRows.ts";
import type { AvalonViewer } from "../work/teamView.ts";

/** How many of an agent's changes its page lists. */
const AGENT_CHANGES_SHOWN = 20;

type FieldChange = {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
};
type DocPatch = Parameters<typeof updateDoc>[3];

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
/**
 * What putting back one change's old values writes, or undefined when Avalon Flow can't do it on
 * its own: a doc made, its text, or the client or project it was filed under. Links: `linkOf`.
 */
export const reversal = (change: {
  readonly kind: string;
  readonly fields: ReadonlyArray<FieldChange>;
}): DocPatch | undefined => {
  if (change.kind !== "updated") return undefined;
  const patch: { -readonly [K in keyof DocPatch]: DocPatch[K] } = {};
  for (const { field, from } of change.fields) {
    if (field === "title") {
      if (from === null || from.trim() === "") return undefined;
      patch.title = from;
    } else if (field === "state") {
      if (from !== "open" && from !== "dropped") return undefined;
      patch.state = from;
    } else if (field === "owner") {
      const owner = from === null ? undefined : principalOf(from);
      if (owner === undefined) return undefined;
      patch.owner = owner;
    } else if (field === "category") patch.category = from;
    else return undefined;
  }
  return Object.keys(patch).length === 0 ? undefined : patch;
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
  readonly agentId: string;
  readonly recordId: string;
  readonly at: number;
  readonly key: string;
  readonly title: string;
  readonly kind: "created" | "updated" | "linked";
  readonly fieldsJson: string;
  readonly wakeupId: string | null;
  readonly since: number;
  readonly nextJson: string | null;
  readonly linkLive: number;
  readonly otherKey: string | null;
  readonly otherTitle: string | null;
  readonly newOwner: string | null;
  /** It names something this viewer can't open: made while the doc was private, or a link to it. */
  readonly closed: number;
};

/** Whether `next` put back exactly what `change` replaced, as an Undo of it writes. */
const putBack = (
  change: { readonly fields: ReadonlyArray<FieldChange> },
  next: ReadonlyArray<FieldChange>,
) =>
  change.fields.length > 0 &&
  change.fields.every((one) =>
    next.some((back) => back.field === one.field && back.from === one.to && back.to === one.from),
  );

/** The doc changes `where` keeps, `c` with its doc `d`, newest first, as this viewer may see them. */
export const docChangeRows = Effect.fn("AvalonAgentChanges.docRows")(function* (
  viewer: AvalonViewer,
  where: (sql: SqlClient.SqlClient) => Statement.Fragment,
  limit: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const linked = sql`json_extract(c.fields_json, '$[0].to')`;
  const later = sql`FROM avalon_doc_changes l
    WHERE l.org_id = c.org_id AND l.record_id = c.record_id AND l.seq > c.seq
      AND l.actor_kind <> 'system' AND l.kind <> 'linked' AND EXISTS (
        SELECT 1 FROM json_each(l.fields_json) lf, json_each(c.fields_json) cf
        WHERE json_extract(lf.value, '$.field') = json_extract(cf.value, '$.field'))`;
  // Its text then was the owners', or something since may have opened it.
  const wasPrivate = sql`(COALESCE((SELECT v.owner_only FROM avalon_doc_versions v
      WHERE v.org_id = c.org_id AND v.record_id = c.record_id AND v.created_at <= c.at
      ORDER BY v.version DESC LIMIT 1), 0) = 1
    OR EXISTS (SELECT 1 FROM avalon_doc_changes l, json_each(l.fields_json) lf
      WHERE l.org_id = c.org_id AND l.record_id = c.record_id AND l.seq >= c.seq
        AND (json_extract(lf.value, '$.field') IN ('party', 'project')
          OR (json_extract(lf.value, '$.field') = 'sensitive' AND json_extract(lf.value, '$.to') = 'false')
          OR (json_extract(lf.value, '$.field') = 'team' AND json_extract(lf.value, '$.to') = 'true'))))`;
  const unseenEnd = sql`(c.kind = 'linked' AND o.key IS NULL
    AND json_extract(c.fields_json, '$[0].field') NOT IN ('url', 'pull_request'))`;
  return yield* sql<Row>`SELECT c.seq, c.actor_id AS "agentId", c.record_id AS "recordId", c.at,
      d.key, d.title, c.kind, c.fields_json AS "fieldsJson", c.wakeup_id AS "wakeupId",
      c.kind <> 'linked' AND EXISTS (SELECT 1 ${later}) AS since,
      (SELECT l.fields_json ${later} ORDER BY l.seq LIMIT 1) AS "nextJson",
      c.kind = 'linked' AND EXISTS (SELECT 1 FROM avalon_doc_links k
        WHERE k.org_id = c.org_id AND k.record_id = c.record_id
          AND k.kind = json_extract(c.fields_json, '$[0].field') AND k.created_at = c.at
          AND COALESCE(k.label, k.target) = ${linked}) AS "linkLive",
      o.key AS "otherKey", o.title AS "otherTitle",
      (SELECT COALESCE(p.display_name, a.display_name) FROM json_each(c.fields_json) f
        LEFT JOIN avalon_people p ON p.org_id = c.org_id
          AND 'person:' || p.person_id = json_extract(f.value, '$.to')
        LEFT JOIN avalon_agents a ON a.org_id = c.org_id
          AND 'agent:' || a.agent_id = json_extract(f.value, '$.to')
        WHERE json_extract(f.value, '$.field') = 'owner' LIMIT 1) AS "newOwner",
      ${viewer._tag === "ownerLevel" ? sql`0` : sql`(${wasPrivate} OR ${unseenEnd})`} AS closed
    FROM avalon_doc_changes c
    JOIN avalon_docs d ON d.org_id = c.org_id AND d.record_id = c.record_id
    LEFT JOIN avalon_docs o ON c.kind = 'linked' AND json_extract(c.fields_json, '$[0].field') = 'record'
      AND o.org_id = c.org_id AND (o.record_id = ${linked} OR o.key = ${linked})
      AND EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = o.org_id AND r.record_id = o.record_id
        AND ${docSeenBy(sql, viewer)})
    WHERE ${where(sql)} AND c.actor_kind = 'agent'
      AND EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = c.org_id AND r.record_id = c.record_id
        AND ${docSeenBy(sql, viewer)})
      ${
        viewer._tag === "ownerLevel"
          ? sql``
          : sql`AND NOT EXISTS (SELECT 1 FROM avalon_doc_versions ov
        WHERE ov.org_id = c.org_id AND ov.record_id = c.record_id AND ov.owner_only = 1
          AND ((c.kind = 'created' AND ov.version = 1) OR EXISTS (SELECT 1 FROM json_each(c.fields_json) cf
            WHERE json_extract(cf.value, '$.field') = 'version' AND CAST(json_extract(cf.value, '$.to') AS INTEGER) = ov.version)))`
      }
      -- A link both ways is one change: the half back to the doc linked first isn't listed.
      AND NOT (c.kind = 'linked' AND EXISTS (SELECT 1 FROM avalon_doc_changes p
        WHERE p.org_id = c.org_id AND p.kind = 'linked' AND p.actor_kind = c.actor_kind
          AND p.actor_id = c.actor_id AND p.seq < c.seq AND p.at BETWEEN c.at - 5000 AND c.at
          AND p.record_id = ${linked} AND json_extract(p.fields_json, '$[0].to') = c.record_id))
    ORDER BY c.at DESC, c.seq DESC LIMIT ${limit}`;
});

export const changeOf = (row: Row, closed = false): AvalonAgentChange => {
  if (closed) {
    return {
      seq: row.seq,
      at: DateTime.formatIso(DateTime.makeUnsafe(row.at)),
      key: row.key,
      title: row.title,
      registerId: "docs",
      kind: row.kind,
      fields: [],
      undo: false,
      since: false,
    };
  }
  const fields = parseChanges(row.fieldsJson).filter((change) => change.field.trim() !== "");
  const change = { ...row, fields };
  const base = {
    seq: row.seq,
    at: DateTime.formatIso(DateTime.makeUnsafe(row.at)),
    key: row.key,
    title: row.title,
    registerId: "docs",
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
              row.otherKey === null || row.otherTitle === null
                ? null
                : { key: row.otherKey, title: row.otherTitle },
          }),
    };
  }
  const back = reversal(change) !== undefined;
  // Nothing is in the way of a change that can't be put back anyway.
  const since = row.since === 1 && back;
  return {
    ...base,
    undo: !since && back,
    since,
    ...(row.nextJson !== null && putBack(change, parseChanges(row.nextJson))
      ? { undone: true }
      : {}),
  };
};

/** A change to a record, as an agent's page lists it. It is undone from the record's own history. */
const spaceChangeOf = ({ entry }: RecentChange): AvalonAgentChange => ({
  seq: entry.seq,
  at: DateTime.formatIso(DateTime.makeUnsafe(entry.at)),
  key: entry.record.id,
  title: entry.record.title,
  registerId: entry.record.kind,
  kind: entry.op === "add" ? "created" : "updated",
  fields: entry.changes.map((one) => ({ field: one.label, from: one.from, to: one.to })),
  undo: false,
  since: false,
});

/** The agent's last changes this viewer sees, on records and docs, newest first. */
export const agentChanges = Effect.fn("AvalonAgentChanges.list")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const docs = yield* docChangeRows(
    viewer,
    (sql) => sql`c.org_id = ${orgId} AND c.actor_id = ${agentId}`,
    AGENT_CHANGES_SHOWN,
  );
  const turns = yield* sql<{
    wakeupId: string;
  }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups w
    WHERE w.org_id = ${orgId} AND w.agent_id = ${agentId} AND EXISTS (
      SELECT 1 FROM avalon_engine_changes h WHERE h.org_id = w.org_id
        AND h.via >= 'turn:' AND h.via < 'turn;'
        AND h.via >= 'turn:' || w.wakeup_id AND h.via < 'turn:' || w.wakeup_id || ';')
    ORDER BY w.started_at DESC LIMIT ${AGENT_CHANGES_SHOWN}`;
  const { items } = yield* recentChangesFor(viewer, {
    orgId,
    wakeups: turns.map((one) => one.wakeupId),
    limit: AGENT_CHANGES_SHOWN,
  });
  return [...docs.map((row) => changeOf(row, row.closed === 1)), ...items.map(spaceChangeOf)]
    .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.seq - a.seq)
    .slice(0, AGENT_CHANGES_SHOWN);
});
