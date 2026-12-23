import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { keyRequestSql } from "../../../chat/keySent.ts";
import { shortHash } from "../../../shortHash.ts";
import {
  AvalonChatError,
  AvalonRecordId,
  type AvalonClientTouch,
  type AvalonOrgId,
  type AvalonTouchKind,
} from "@t3tools/contracts";
import { iso, issuedNumber, keptEntry } from "./recordRows.ts";
import { crmSeenBy, AVALON_OWNER_LEVEL, type AvalonViewer } from "./teamView.ts";
import { DAY_MS } from "../../../durations.ts";

// The history includes financial activity. Only personal exchanges reset a check-in.
const personal = (sql: Sql) => sql`(logged = 1 OR kind = 'meeting')`;

type Sql = SqlClient.SqlClient;

type TouchSql = {
  readonly partyId: string;
  readonly id: string;
  readonly at: number;
  readonly kind: AvalonClientTouch["kind"];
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
  /** When Avalon learned of it: a contact logged for yesterday today is new to the dream today. */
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
    FROM avalon_client_touches t
    LEFT JOIN avalon_people wp ON wp.org_id = t.org_id AND wp.person_id = t.person_id
    LEFT JOIN avalon_people lp ON t.logged_by_kind = 'person' AND lp.org_id = t.org_id
      AND lp.person_id = t.logged_by_id`;

/**
 * Every contact with these clients, or all of them, up to `now`, one row each, unordered. What
 * Avalon read from an entry counts only where `viewer` sees that entry in Clients (`crmSeenBy`).
 */
const touchUnion = (
  sql: Sql,
  orgId: AvalonOrgId,
  partyIds: ReadonlyArray<string> | "all" | { readonly within: Statement.Fragment },
  now: number,
  viewer: AvalonViewer,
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
  const issued = sql`COALESCE(r.date_at, (SELECT n.issued_at FROM avalon_issued_numbers n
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
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND ${of(sql`r.party_id`)} AND (
      (r.register_id IN ('invoices', 'quotes') AND r.state IN ('waiting', 'done')
        AND ${keptEntry(sql)})
      OR (r.category = 'meeting' AND r.state != 'dropped' AND r.date_at IS NOT NULL))
      AND ${seen}
    UNION ALL
    SELECT r.party_id, 'payment:' || p.payment_id, ${paidAt(sql)}, 'payment', r.title, NULL, 0,
      NULL, NULL, NULL, r.record_id, r.key, r.title, json_extract(r.fields_json, '$.number'),
      p.created_at
    FROM avalon_record_payments p
    JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
    WHERE p.org_id = ${orgId} AND p.voided_at IS NULL AND p.withheld = 0
      AND ${keptEntry(sql)} AND ${of(sql`r.party_id`)} AND ${seen}
  ) WHERE at <= ${now} AND ${history ? sql`1` : personal(sql)}`;
};

const toTouch = (row: TouchSql, viewer: AvalonViewer): AvalonClientTouch => ({
  id: row.id,
  at: iso(row.at),
  kind: row.kind,
  note: row.note,
  who: (row.who ?? null) as AvalonClientTouch["who"],
  logged: row.logged === 1,
  removable:
    row.logged === 1 &&
    (viewer._tag === "ownerLevel" ||
      (row.byKind === "person" && viewer.people.length === 1 && row.byId === viewer.people[0])),
  record:
    row.recordId === null || row.key === null || row.title === null
      ? null
      : {
          recordId: AvalonRecordId.make(row.recordId),
          key: row.key,
          title: row.title as NonNullable<AvalonClientTouch["record"]>["title"],
        },
  ...issuedNumber(row.number),
});

/** Each client's last contact and its kind; clients with none are absent. */
const newestContacts = Effect.fn("AvalonTouches.newest")(function* (
  orgId: AvalonOrgId,
  partyIds: ReadonlyArray<string>,
  now: number,
  viewer: AvalonViewer,
) {
  if (partyIds.length === 0) return new Map<string, { at: number; kind: TouchSql["kind"] }>();
  const sql = yield* SqlClient.SqlClient;
  // SQLite takes the bare `kind` from the row MAX(at) picks.
  const rows = yield* sql<{ partyId: string; at: number; kind: TouchSql["kind"] }>`SELECT
      "partyId", MAX(at) AS at, kind
    FROM (${touchUnion(sql, orgId, partyIds, now, viewer)})
    GROUP BY "partyId" ORDER BY "partyId"`;
  return new Map(rows.map((row) => [row.partyId, { at: row.at, kind: row.kind }]));
});

/** Each client's last contact as rows `("partyId", at)`, for the clients a subquery names. */
export const lastContactRows = (
  sql: Sql,
  orgId: AvalonOrgId,
  within: Statement.Fragment,
  now: number,
  viewer: AvalonViewer,
) => sql`SELECT "partyId", MAX(at) AS at
  FROM (${touchUnion(sql, orgId, { within }, now, viewer)}) GROUP BY "partyId"`;

/** Each client's last contact, epoch ms; clients with none are absent. */
export const lastContacts = Effect.fn("AvalonTouches.last")(function* (
  orgId: AvalonOrgId,
  partyIds: ReadonlyArray<string>,
  now: number,
  viewer: AvalonViewer = AVALON_OWNER_LEVEL,
) {
  const newest = yield* newestContacts(orgId, partyIds, now, viewer);
  return new Map([...newest].map(([partyId, one]) => [partyId, one.at]));
});

export const logTouch = Effect.fn("AvalonTouches.log")(function* (
  orgId: AvalonOrgId,
  input: {
    readonly partyId: string;
    readonly kind: AvalonTouchKind;
    readonly at: number;
    readonly note: string;
    readonly personId: string | null;
    readonly by: { readonly kind: "person" | "agent"; readonly id: string };
    readonly originKey: string;
    readonly now: number;
  },
  viewer: AvalonViewer = AVALON_OWNER_LEVEL,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!Number.isSafeInteger(input.at) || input.at < 0 || input.at > input.now + DAY_MS)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Contact is logged when it happened, not ahead of time.",
    });
  const touchId = `tch_${shortHash(`${orgId.length}:${orgId}${input.originKey}`, 20)}`;
  yield* sql`INSERT INTO avalon_client_touches (org_id, touch_id, party_id, at, kind, person_id,
      note, logged_by_kind, logged_by_id, origin_key, created_at)
    VALUES (${orgId}, ${touchId}, ${input.partyId}, ${input.at}, ${input.kind},
      ${input.personId}, ${input.note.trim()}, ${input.by.kind}, ${input.by.id},
      ${input.originKey}, ${input.now})
    ON CONFLICT (org_id, origin_key) DO NOTHING`;
  const [stored] = yield* sql<{ touchId: string; partyId: string }>`SELECT touch_id AS "touchId",
      party_id AS "partyId" FROM avalon_client_touches
    WHERE org_id = ${orgId} AND origin_key = ${input.originKey} ORDER BY touch_id`;
  if (stored === undefined || stored.partyId !== input.partyId)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "That retry names a different client.",
    });
  // Read apart from the visible union: a retry after the owner removed it answers, and stays removed.
  const [row] = yield* sql<TouchSql>`${loggedRows(sql)}
    WHERE t.org_id = ${orgId} AND t.touch_id = ${stored.touchId}`;
  return toTouch(row!, viewer);
});
