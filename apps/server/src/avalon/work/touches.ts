import { keyRequestSql } from "../chat/keySent.ts";
import { shortHash } from "../shortHash.ts";
import {
  AvalonChatError,
  AvalonRecordId,
  type AvalonClientTouch,
  type AvalonOrgId,
  type AvalonTouchKind,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { type playbookThreshold, playbookThresholds } from "./playbooks.ts";
import { daysOverdue, iso, issuedNumber, keptEntry, ownerZone, startOfDay } from "./recordRows.ts";
import { crmSeenBy, AVALON_OWNER_LEVEL, type AvalonViewer } from "./teamView.ts";
import { addDays } from "../dayText.ts";
import { dayIn } from "./money.ts";
import { DAY_MS, HOUR_MS } from "../durations.ts";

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

/** A client's contacts, newest first. */
export const touchesOf = Effect.fn("AvalonTouches.of")(function* (
  orgId: AvalonOrgId,
  partyId: string,
  now: number,
  limit: number,
  viewer: AvalonViewer = AVALON_OWNER_LEVEL,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<TouchSql>`${touchUnion(sql, orgId, [partyId], now, viewer)}
    ORDER BY at DESC, id LIMIT ${limit}`;
  return rows.map((row) => toTouch(row, viewer));
});

/**
 * A client's newest contacts, with how many its log holds for this viewer: counted in the same
 * query as the rows, so the count is only ever of what this reader sees.
 */
export const touchesCounted = Effect.fn("AvalonTouches.counted")(function* (
  orgId: AvalonOrgId,
  partyId: string,
  now: number,
  limit: number,
  viewer: AvalonViewer = AVALON_OWNER_LEVEL,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<TouchSql & { matching: number; contact: number }>`SELECT * FROM (
    SELECT *, ${personal(sql)} AS contact,
      COUNT(*) OVER (PARTITION BY ${personal(sql)}) AS matching,
      ROW_NUMBER() OVER (PARTITION BY ${personal(sql)} ORDER BY at DESC, id) AS position
    FROM (${touchUnion(sql, orgId, [partyId], now, viewer, true)})
  ) WHERE position <= ${limit} ORDER BY at DESC, id`;
  const contacts = rows.filter((row) => row.contact === 1);
  return {
    touches: contacts.map((row) => toTouch(row, viewer)),
    total: contacts[0]?.matching ?? 0,
    activity: rows.filter((row) => row.contact === 0).map((row) => toTouch(row, viewer)),
  };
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

export const quietLine = (lastAt: number | null, days: number) => {
  if (lastAt === null) return "No personal contact logged.";
  return days < 7 ? null : `No personal contact logged for ${days} days`;
};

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

/** Who logged a contact still showing, and on which client; undefined for any other id. */
export const loggedBy = Effect.fn("AvalonTouches.loggedBy")(function* (
  orgId: AvalonOrgId,
  touchId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ partyId: string; byKind: string; byId: string }>`SELECT
      party_id AS "partyId", logged_by_kind AS "byKind", logged_by_id AS "byId"
    FROM avalon_client_touches
    WHERE org_id = ${orgId} AND touch_id = ${touchId} AND removed_at IS NULL`;
  return row;
});

/** Only a logged one goes; what Avalon knows from its records stays as long as they do. */
export const removeTouch = Effect.fn("AvalonTouches.remove")(function* (
  orgId: AvalonOrgId,
  touchId: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ touchId: string }>`UPDATE avalon_client_touches SET removed_at = ${now}
    WHERE org_id = ${orgId} AND touch_id = ${touchId} AND removed_at IS NULL
    RETURNING touch_id AS "touchId"`;
  return rows.length > 0;
});

type ClientLimitKey = "client_checkin_days" | "client_cold_after_days" | "reply_owed_hours";

export type ClientSense = {
  readonly sense: "client_quiet" | "client_cold" | "client_waiting_on_us";
  readonly partyId: string;
  readonly key: string;
  readonly name: string;
  readonly sensitive: boolean;
  /** Last contact, epoch ms, and what it was, or null when there has been none. */
  readonly lastAt: number | null;
  readonly lastKind: AvalonClientTouch["kind"] | null;
  readonly days: number;
  readonly from: "contact" | "added";
  /** When it became true, epoch ms. */
  readonly since: number;
  /** What makes this one episode: a new contact starts another. */
  readonly episode: string;
  /** Hours the oldest thing we owe them is past due, and when it fell due. */
  readonly late?: number;
  readonly dueAt?: number;
  /** The playbook value it crossed, and where that value came from. */
  readonly limit: Effect.Success<ReturnType<typeof playbookThreshold>>;
};

/**
 * Each open client or prospect with its project and owed-work facts. Grouped once per register,
 * not per client: a correlated subquery per client walks every open work row on the register index.
 */
export const clientRows = Effect.fn("AvalonTouches.clientRows")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    partyId: string;
    key: string;
    title: string;
    sensitive: number;
    prospect: number;
    createdAt: number;
    openProjects: number;
    dueAt: number | null;
  }>`SELECT c.record_id AS "partyId", c.key, c.title, c.sensitive, c.created_at AS "createdAt",
      COALESCE(c.category, 'client') = 'prospect' AS prospect,
      COALESCE(p.open, 0) AS "openProjects", w.due_at AS "dueAt"
    FROM avalon_records c
    LEFT JOIN (SELECT party_id, COUNT(*) AS open
      FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'projects' AND state = 'open'
      GROUP BY party_id) p ON p.party_id = c.record_id
    LEFT JOIN (SELECT party_id, MIN(due_at) AS due_at FROM avalon_records
      WHERE org_id = ${orgId} AND register_id = 'work' AND side = 'ours'
        AND category = 'obligation' AND state IN ('open', 'doing', 'waiting') AND due_at < ${now}
      GROUP BY party_id) w ON w.party_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.register_id = 'clients' AND c.state = 'open'
      AND COALESCE(c.category, 'client') IN ('client', 'prospect')
    ORDER BY c.key`;
});

/**
 * The client senses on each client's playbook values: cold (`client_cold_after_days`, no open
 * project), quiet (`client_checkin_days`, during one), waiting on us (`reply_owed_hours` past an
 * obligation's due). Days count from personal contact, else when the client was added. A
 * prospect is no client yet: never cold or quiet, though what we owe it still waits on us.
 */
export const clientSenses = Effect.fn("AvalonTouches.senses")(function* (
  orgId: AvalonOrgId,
  now: number,
  companyZone?: string,
) {
  const zone = companyZone ?? (yield* ownerZone(orgId));
  const clients = yield* clientRows(orgId, now);
  const lookup = yield* playbookThresholds(orgId);
  const last = yield* newestContacts(
    orgId,
    clients.map((client) => client.partyId),
    now,
    AVALON_OWNER_LEVEL,
  );
  const senses: Array<ClientSense> = [];
  for (const client of clients) {
    const newest = last.get(client.partyId);
    const lastAt = newest?.at ?? null;
    const from = lastAt ?? client.createdAt;
    const days = daysOverdue(from, now, zone);
    const checkInAt = (after: number) => startOfDay(addDays(dayIn(from, zone), after), zone);
    const base = {
      partyId: client.partyId,
      key: client.key,
      name: client.title,
      sensitive: client.sensitive === 1,
      lastAt,
      lastKind: newest?.kind ?? null,
      days,
      from: lastAt === null ? ("added" as const) : ("contact" as const),
      episode: `${client.key}:${lastAt ?? "never"}`,
    };
    const limit = (key: ClientLimitKey) => lookup(key, client.partyId);
    const quiet =
      client.openProjects > 0 && client.prospect === 0 ? limit("client_checkin_days") : undefined;
    if (quiet !== undefined && days >= quiet.value)
      senses.push({
        ...base,
        sense: "client_quiet",
        since: checkInAt(quiet.value),
        limit: quiet,
      });
    const cold =
      client.openProjects === 0 && client.prospect === 0
        ? limit("client_cold_after_days")
        : undefined;
    if (cold !== undefined && days >= cold.value)
      senses.push({
        ...base,
        sense: "client_cold",
        since: checkInAt(cold.value),
        limit: cold,
      });
    if (client.dueAt === null) continue;
    const owed = limit("reply_owed_hours");
    const since = client.dueAt + owed.value * HOUR_MS;
    if (now >= since)
      senses.push({
        ...base,
        sense: "client_waiting_on_us",
        since,
        late: Math.floor((now - client.dueAt) / HOUR_MS),
        dueAt: client.dueAt,
        episode: `${client.key}:late:${client.dueAt}`,
        limit: owed,
      });
  }
  return senses;
});

/**
 * Every contact that happened, or that Avalon learned of, in `(from, until]`, with its client, for
 * the dream. Who logged it by hand says who stated it; what Avalon read from its records is Avalon's.
 */
export const touchesBetween = Effect.fn("AvalonTouches.between")(function* (
  orgId: AvalonOrgId,
  from: number,
  until: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<TouchSql & { clientKey: string; clientName: string; keyed: number }>`
    SELECT u."partyId", u.id, u.at, u.kind, u.note, u.who, u.logged, u."byKind", u."byId", u."byName",
      u."recordId", u.key, u.title, c.key AS "clientKey", c.title AS "clientName",
      EXISTS (SELECT 1 FROM avalon_client_touches t WHERE t.org_id = ${orgId} AND t.touch_id = u.id
        AND ${sql.literal(keyRequestSql("t.origin_key"))}) AS keyed
    FROM (${touchUnion(sql, orgId, "all", until, AVALON_OWNER_LEVEL, true)}) u
    JOIN avalon_records c ON c.org_id = ${orgId} AND c.record_id = u."partyId"
    WHERE (u.at > ${from} OR u.recorded > ${from}) AND u.recorded <= ${until}
    ORDER BY u.at, u.id`;
  return rows.map((row) => ({
    ...toTouch(row, AVALON_OWNER_LEVEL),
    client: { key: row.clientKey, name: row.clientName },
    by: row.byKind === null ? null : { kind: row.byKind, name: row.byName ?? "someone" },
    /** Logged through a person's coding-agent key: that agent's words, not the person's. */
    keyed: row.keyed === 1,
  }));
});
