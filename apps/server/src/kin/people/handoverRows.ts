import {
  KIN_HANDOVERS,
  KinHandoverThing,
  KinPersonId,
  type KinHandover,
  type KinOrgId,
  type KinPersonHandover,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { isOwnerLevelSql, ownerLevelSql } from "./KinAccess.ts";

// The handover store's read, apart from `KinHandovers.ts` so the gates that ask it (the RPC gate,
// Operations, `KinAccess.mayDo`) import no chat or work service and form no import cycle.

/** The handovers kept as a `kin_people` switch, by column. */
const SWITCHES = { money: "sees_money", clients: "sees_clients" } as const;
type Switch = keyof typeof SWITCHES;
export const isSwitch = (thing: KinHandoverThing): thing is Switch => thing in SWITCHES;
const isThing = Schema.is(KinHandoverThing);
const quoted = (thing: KinHandoverThing) => `'${thing}'`;
const order = (thing: string) => KIN_HANDOVERS.indexOf(thing as KinHandoverThing);

/**
 * SQL over trusted column names, for `sql.literal`: `person` of `org` holds `thing` now. `scope` is
 * a trusted SQL expression for the item (a shared mailbox's connection id); left out, any counts.
 */
export const holdsSql = (org: string, person: string, thing: KinHandoverThing, scope?: string) => {
  // `thing` is checked against the list so no caller's text reaches the SQL.
  if (!isThing(thing)) throw new Error(`not a handover: ${String(thing)}`);
  const held = isSwitch(thing)
    ? `EXISTS (SELECT 1 FROM kin_people hp WHERE hp.org_id = ${org} AND hp.person_id = ${person}
        AND hp.removed_at IS NULL AND (hp.${SWITCHES[thing]} = 1${
          thing === "money"
            ? ` OR EXISTS (SELECT 1 FROM kin_handovers bh WHERE bh.org_id = hp.org_id
                AND bh.person_id = hp.person_id AND bh.thing = 'books')`
            : ""
        }))`
    : `EXISTS (SELECT 1 FROM kin_handovers h JOIN kin_people hp ON hp.org_id = h.org_id
        AND hp.person_id = h.person_id AND hp.removed_at IS NULL
        WHERE h.org_id = ${org} AND h.person_id = ${person} AND h.thing = ${quoted(thing)}
        ${scope === undefined ? "" : `AND h.scope = ${scope}`})`;
  return `(${ownerLevelSql(org, person)} OR ${held})`;
};

/** Whether this person holds `thing` (and `scope`, when given) now. */
export const holds = Effect.fn("KinHandovers.holds")(
  function* (orgId: KinOrgId, personId: KinPersonId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ held: number }>`SELECT ${sql.literal(
      holdsSql("o.org_id", "o.person_id", thing, scope === undefined ? undefined : "o.scope"),
    )} AS held FROM (SELECT ${orgId} AS org_id, ${personId} AS person_id, ${scope ?? ""} AS scope) o`;
    return row?.held === 1;
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holds")),
);

/** Who holds `thing` now, owners included: whom a card about it goes to. */
export const holders = Effect.fn("KinHandovers.holders")(
  function* (orgId: KinOrgId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
      FROM kin_people p, (SELECT ${scope ?? ""} AS scope) o
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(
        holdsSql("p.org_id", "p.person_id", thing, scope === undefined ? undefined : "o.scope"),
      )}
      ORDER BY p.person_id`;
    return new Set(rows.map((row) => KinPersonId.make(row.personId)));
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holders")),
);

/** Teammates' handovers, one row each, from the Money and Clients switches and `kin_handovers`. */
export const handoverRows = Effect.fn("KinHandovers.rows")(
  function* (orgId: KinOrgId, personId?: KinPersonId) {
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
      FROM kin_people p
      JOIN (SELECT 'money' AS thing UNION ALL SELECT 'clients') s
        ON (s.thing = 'money' AND p.sees_money = 1) OR (s.thing = 'clients' AND p.sees_clients = 1)
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      UNION ALL
      SELECT h.person_id, h.thing, h.scope, h.given_by, h.given_at
      FROM kin_handovers h JOIN kin_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
      WHERE h.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      ORDER BY 1, 2, 3`;
    return rows
      .filter((row) => isThing(row.thing))
      .toSorted((a, b) => a.personId.localeCompare(b.personId) || order(a.thing) - order(b.thing))
      .map((row): KinPersonHandover => ({
        personId: KinPersonId.make(row.personId),
        thing: row.thing as KinHandoverThing,
        ...(row.scope === "" ? {} : { scope: row.scope }),
        ...(row.givenBy === null ? {} : { givenBy: KinPersonId.make(row.givenBy) }),
        ...(row.givenAt === null
          ? {}
          : { givenAt: DateTime.formatIso(DateTime.makeUnsafe(row.givenAt)) }),
      }));
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.rows")),
);

/** One person's handovers as `KinHandover`s: none for the owner level, who holds all. */
export const heldHandovers = Effect.fn("KinHandovers.held")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  return (yield* handoverRows(orgId, personId)).map(({ thing, scope }): KinHandover =>
    scope === undefined ? { thing } : { thing, scope },
  );
});

/** Whether this person holds `thing` (and `scope`, when given) now. */
export const holds = Effect.fn("KinHandovers.holds")(
  function* (orgId: KinOrgId, personId: KinPersonId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ held: number }>`SELECT ${sql.literal(
      holdsSql("o.org_id", "o.person_id", thing, scope === undefined ? undefined : "o.scope"),
    )} AS held FROM (SELECT ${orgId} AS org_id, ${personId} AS person_id, ${scope ?? ""} AS scope) o`;
    return row?.held === 1;
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holds")),
);

/** Who holds `thing` now, owners included: whom a card about it goes to. */
export const holders = Effect.fn("KinHandovers.holders")(
  function* (orgId: KinOrgId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
      FROM kin_people p, (SELECT ${scope ?? ""} AS scope) o
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(
        holdsSql("p.org_id", "p.person_id", thing, scope === undefined ? undefined : "o.scope"),
      )}
      ORDER BY p.person_id`;
    return new Set(rows.map((row) => KinPersonId.make(row.personId)));
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holders")),
);
