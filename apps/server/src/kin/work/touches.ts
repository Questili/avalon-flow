import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { keyRequestSql } from "../chat/keySent.ts";
import { KinRecordId, type KinClientTouch, type KinOrgId } from "@t3tools/contracts";
import { iso, issuedNumber, keptEntry } from "./recordRows.ts";
import { crmSeenBy, KIN_OWNER_LEVEL, type KinViewer } from "./teamView.ts";

// The history includes financial activity. Only personal exchanges reset a check-in.
const personal = (sql: Sql) => sql`(logged = 1 OR kind = 'meeting')`;

type Sql = SqlClient.SqlClient;

type TouchSql = {
  readonly partyId: string;
  readonly id: string;
  readonly at: number;
  readonly kind: KinClientTouch["kind"];
  readonly note: string;
  readonly who: string | null;
  readonly logged: number;
  readonly byKind: "person" | "agent" | null;
  readonly byId: string | null;
  readonly byName: string | null;
  readonly recordId: string | null;
  readonly key: string | null;
  readonly title: string | null;
  readonly number: unknown;
  /** When Kin learned of it: a contact logged for yesterday today is new to the dream today. */
  readonly recorded: number;
};

// `paid_on` is a day; noon UTC keeps it on that day in every zone a day count cares about.
const paidAt = (sql: Sql) =>
  sql`CAST((julianday(p.paid_on) - 2440587.5) * 86400000 AS INTEGER) + 43200000`;

const touchColumns = (sql: Sql) =>
  sql`"partyId", id, at, kind, note, who, logged, "byKind", "byId", "byName", "recordId", key, title,
    "number", recorded`;

/** One logged contact as a row of the union; removed ones only when `removed` is asked. */
const loggedRows = (sql: Sql) => sql`SELECT t.party_id AS "partyId", t.touch_id AS id, t.at,
      t.kind, t.note, COALESCE(wp.display_name, lp.display_name)
        || CASE WHEN ${sql.literal(keyRequestSql("t.origin_key"))} THEN ' (coding agent)' ELSE '' END
        AS who, 1 AS logged,
      t.logged_by_kind AS "byKind", t.logged_by_id AS "byId", COALESCE(lp.handle, t.logged_by_id) AS "byName",
      NULL AS "recordId", NULL AS key, NULL AS title, NULL AS "number", t.created_at AS recorded
    FROM kin_client_touches t
    LEFT JOIN kin_people wp ON wp.org_id = t.org_id AND wp.person_id = t.person_id
    LEFT JOIN kin_people lp ON t.logged_by_kind = 'person' AND lp.org_id = t.org_id
      AND lp.person_id = t.logged_by_id`;

/**
 * Every contact with these clients, or all of them, up to `now`, one row each, unordered. What
 * Kin read from an entry counts only where `viewer` sees that entry in Clients (`crmSeenBy`).
 */
const touchUnion = (
  sql: Sql,
  orgId: KinOrgId,
  partyIds: ReadonlyArray<string> | "all" | { readonly within: Statement.Fragment },
  now: number,
  viewer: KinViewer,
  history = false,
) => {
  const seen = crmSeenBy(sql, viewer);
  const of = (column: Statement.Fragment) =>
    partyIds === "all"
      ? sql`${column} IS NOT NULL`
      : "within" in partyIds
        ? sql`${column} IN (${partyIds.within})`
        : sql`${column} IN ${sql.in(partyIds)}`;
  // An invoice or quote with no date was sent when it was issued; later edits are not contact.
  const issued = sql`COALESCE(r.date_at, (SELECT n.issued_at FROM kin_issued_numbers n
      WHERE n.org_id = r.org_id AND n.record_id = r.record_id), r.created_at)`;
  return sql`SELECT ${touchColumns(sql)} FROM (
    ${loggedRows(sql)}
    WHERE t.org_id = ${orgId} AND t.removed_at IS NULL AND ${of(sql`t.party_id`)}
    UNION ALL
    SELECT r.party_id, 'record:' || r.key, ${issued},
      CASE r.register_id WHEN 'invoices' THEN 'invoice' WHEN 'quotes' THEN 'quote'
        ELSE 'meeting' END,
      r.title, NULL, 0, NULL, NULL, NULL, r.record_id, r.key, r.title,
      json_extract(r.fields_json, '$.number'), ${issued}
    FROM kin_records r
    WHERE r.org_id = ${orgId} AND ${of(sql`r.party_id`)} AND (
      (r.register_id IN ('invoices', 'quotes') AND r.state IN ('waiting', 'done')
        AND ${keptEntry(sql)})
      OR (r.category = 'meeting' AND r.state != 'dropped' AND r.date_at IS NOT NULL))
      AND ${seen}
    UNION ALL
    SELECT r.party_id, 'payment:' || p.payment_id, ${paidAt(sql)}, 'payment', r.title, NULL, 0,
      NULL, NULL, NULL, r.record_id, r.key, r.title, json_extract(r.fields_json, '$.number'),
      p.created_at
    FROM kin_record_payments p
    JOIN kin_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
    WHERE p.org_id = ${orgId} AND p.voided_at IS NULL AND p.withheld = 0
      AND ${keptEntry(sql)} AND ${of(sql`r.party_id`)} AND ${seen}
  ) WHERE at <= ${now} AND ${history ? sql`1` : personal(sql)}`;
};

const toTouch = (row: TouchSql, viewer: KinViewer): KinClientTouch => ({
  id: row.id,
  at: iso(row.at),
  kind: row.kind,
  note: row.note,
  who: (row.who ?? null) as KinClientTouch["who"],
  logged: row.logged === 1,
  removable:
    row.logged === 1 &&
    (viewer._tag === "ownerLevel" ||
      (row.byKind === "person" && viewer.people.length === 1 && row.byId === viewer.people[0])),
  record:
    row.recordId === null || row.key === null || row.title === null
      ? null
      : {
          recordId: KinRecordId.make(row.recordId),
          key: row.key,
          title: row.title as NonNullable<KinClientTouch["record"]>["title"],
        },
  ...issuedNumber(row.number),
});

/**
 * Every contact that happened, or that Kin learned of, in `(from, until]`, with its client, for
 * the dream. Who logged it by hand says who stated it; what Kin read from its records is Kin's.
 */
export const touchesBetween = Effect.fn("KinTouches.between")(function* (
  orgId: KinOrgId,
  from: number,
  until: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<TouchSql & { clientKey: string; clientName: string; keyed: number }>`
    SELECT u."partyId", u.id, u.at, u.kind, u.note, u.who, u.logged, u."byKind", u."byId", u."byName",
      u."recordId", u.key, u.title, c.key AS "clientKey", c.title AS "clientName",
      EXISTS (SELECT 1 FROM kin_client_touches t WHERE t.org_id = ${orgId} AND t.touch_id = u.id
        AND ${sql.literal(keyRequestSql("t.origin_key"))}) AS keyed
    FROM (${touchUnion(sql, orgId, "all", until, KIN_OWNER_LEVEL, true)}) u
    JOIN kin_records c ON c.org_id = ${orgId} AND c.record_id = u."partyId"
    WHERE (u.at > ${from} OR u.recorded > ${from}) AND u.recorded <= ${until}
    ORDER BY u.at, u.id`;
  return rows.map((row) => ({
    ...toTouch(row, KIN_OWNER_LEVEL),
    client: { key: row.clientKey, name: row.clientName },
    by: row.byKind === null ? null : { kind: row.byKind, name: row.byName ?? "someone" },
    /** Logged through a person's coding-agent key: that agent's words, not the person's. */
    keyed: row.keyed === 1,
  }));
});
