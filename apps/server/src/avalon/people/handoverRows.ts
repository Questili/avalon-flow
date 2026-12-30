import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_HANDOVERS,
  AvalonHandoverThing,
  type AvalonHandover,
  type AvalonPersonHandover,
} from "@t3tools/contracts/avalonHandovers";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { isOwnerLevelSql, ownerLevelSql } from "./AvalonAccess.ts";

// The handover store's read, apart from `AvalonHandovers.ts` so the gates that ask it (the RPC gate,
// Operations, `AvalonAccess.mayDo`) import no chat or work service and form no import cycle.

/** The handovers kept as an `avalon_people` switch, by column. */
const SWITCHES = { money: "sees_money", clients: "sees_clients" } as const;
type Switch = keyof typeof SWITCHES;
export const isSwitch = (thing: AvalonHandoverThing): thing is Switch => thing in SWITCHES;
const isThing = Schema.is(AvalonHandoverThing);
const quoted = (thing: AvalonHandoverThing) => `'${thing}'`;

/**
 * SQL over trusted column names, for `sql.literal`: `person` of `org` holds `thing` now. `scope` is
 * a trusted SQL expression for the item (a shared mailbox's connection id); left out, any counts.
 */
export const holdsSql = (
  org: string,
  person: string,
  thing: AvalonHandoverThing,
  scope?: string,
) => {
  // `thing` is checked against the list so no caller's text reaches the SQL.
  if (!isThing(thing)) throw new Error(`not a handover: ${String(thing)}`);
  const held = isSwitch(thing)
    ? `EXISTS (SELECT 1 FROM avalon_people hp WHERE hp.org_id = ${org} AND hp.person_id = ${person}
        AND hp.removed_at IS NULL AND hp.${SWITCHES[thing]} = 1)`
    : `EXISTS (SELECT 1 FROM avalon_handovers h JOIN avalon_people hp ON hp.org_id = h.org_id
        AND hp.person_id = h.person_id AND hp.removed_at IS NULL
        WHERE h.org_id = ${org} AND h.person_id = ${person} AND h.thing = ${quoted(thing)}
        ${scope === undefined ? "" : `AND h.scope = ${scope}`})`;
  return `(${ownerLevelSql(org, person)} OR ${held})`;
};
const order = (thing: string) => AVALON_HANDOVERS.indexOf(thing as AvalonHandoverThing);

/** Teammates' handovers, one row each, from the Money and Clients switches and `avalon_handovers`. */
export const handoverRows = Effect.fn("AvalonHandovers.rows")(
  function* (orgId: AvalonOrgId, personId?: AvalonPersonId) {
    const sql = yield* SqlClient.SqlClient;
    const only = personId === undefined ? sql`1 = 1` : sql`p.person_id = ${personId}`;
    const rows = yield* sql<{
      personId: string;
      thing: string;
      scope: string;
      givenBy: string | null;
      givenAt: number | null;
    }>`SELECT p.person_id AS "personId", s.thing, '' AS scope,
        NULL AS "givenBy", NULL AS "givenAt"
      FROM avalon_people p
      JOIN (SELECT 'money' AS thing UNION ALL SELECT 'clients') s
        ON (s.thing = 'money' AND p.sees_money = 1) OR (s.thing = 'clients' AND p.sees_clients = 1)
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      UNION ALL
      SELECT h.person_id, h.thing, h.scope, h.given_by, h.given_at
      FROM avalon_handovers h JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
      WHERE h.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      ORDER BY 1, 2, 3`;
    return rows
      .filter((row) => isThing(row.thing))
      .toSorted((a, b) => a.personId.localeCompare(b.personId) || order(a.thing) - order(b.thing))
      .map((row): AvalonPersonHandover => ({
        personId: AvalonPersonId.make(row.personId),
        thing: row.thing as AvalonHandoverThing,
        ...(row.scope === "" ? {} : { scope: row.scope }),
        ...(row.givenBy === null ? {} : { givenBy: AvalonPersonId.make(row.givenBy) }),
        ...(row.givenAt === null
          ? {}
          : { givenAt: DateTime.formatIso(DateTime.makeUnsafe(row.givenAt)) }),
      }));
  },
  Effect.mapError(toPersistenceSqlError("AvalonHandovers.rows")),
);

/** One person's handovers as `AvalonHandover`s: none for the owner level, who holds all. */
export const heldHandovers = Effect.fn("AvalonHandovers.held")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  return (yield* handoverRows(orgId, personId)).map(({ thing, scope }): AvalonHandover =>
    scope === undefined ? { thing } : { thing, scope },
  );
});

/** Whether this person holds `thing` (and `scope`, when given) now. */
export const holds = Effect.fn("AvalonHandovers.holds")(
  function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    thing: AvalonHandoverThing,
    scope?: string,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ held: number }>`SELECT ${sql.literal(
      holdsSql("o.org_id", "o.person_id", thing, scope === undefined ? undefined : "o.scope"),
    )} AS held FROM (SELECT ${orgId} AS org_id, ${personId} AS person_id, ${scope ?? ""} AS scope) o`;
    return row?.held === 1;
  },
  Effect.mapError(toPersistenceSqlError("AvalonHandovers.holds")),
);

/** Who holds `thing` now, owners included: whom a card about it goes to. */
export const holders = Effect.fn("AvalonHandovers.holders")(
  function* (orgId: AvalonOrgId, thing: AvalonHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
      FROM avalon_people p, (SELECT ${scope ?? ""} AS scope) o
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(
        holdsSql("p.org_id", "p.person_id", thing, scope === undefined ? undefined : "o.scope"),
      )}
      ORDER BY p.person_id`;
    return new Set(rows.map((row) => AvalonPersonId.make(row.personId)));
  },
  Effect.mapError(toPersistenceSqlError("AvalonHandovers.holders")),
);
