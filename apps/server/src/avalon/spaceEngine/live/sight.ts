import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { accessSql, isOwnerLevelSql } from "../../people/AvalonAccess.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import { empty, kindOfId, type State } from "../engine.ts";
import type { C } from "../lang.ts";
import { companyFacts } from "../service/companyFacts.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { topKind } from "../sight.ts";
import { Query } from "../sql.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import { Loader } from "../store/load.ts";
import { inTurn } from "../store/readTurns.ts";
import type { Who } from "../types.ts";
import { linksToLoad } from "./climbs.ts";

interface ActivePerson {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly owner: boolean;
  readonly access: string;
  readonly roles: ReadonlyArray<string>;
}

/** Active company people the caller may already know, respecting `avalon_reach_limits`. */
const knownPeople = Effect.fn("SpaceLive.knownPeople")(function* (asker: SpaceAsker) {
  const sql = yield* SqlClient.SqlClient;
  const orgId = asker.orgId;
  const rows = yield* sql<{ id: string; name: string; handle: string | null; access: string }>`
    SELECT person_id AS id, display_name AS name, handle, ${sql.literal(accessSql("avalon_people"))} AS access
    FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL
    ORDER BY display_name, person_id`;
  const apart = asker.who.owner
    ? new Set<string>()
    : new Set(
        (yield* sql<{ id: string }>`
            SELECT p.person_id AS id
            FROM avalon_people p JOIN avalon_people c ON c.org_id = p.org_id
              AND c.person_id = ${asker.person.personId}
            WHERE p.org_id = ${orgId} AND p.person_id <> c.person_id
              AND p.removed_at IS NULL AND c.removed_at IS NULL
              AND NOT ${sql.literal(isOwnerLevelSql("p"))}
              AND NOT ${sql.literal(isOwnerLevelSql("c"))}
              AND EXISTS (SELECT 1 FROM avalon_reach_limits rl WHERE rl.org_id = p.org_id
                AND rl.one_kind = 'person' AND rl.other_kind = 'person' AND rl.lifted_at IS NULL
                AND ((rl.one_id = c.person_id AND rl.other_id = p.person_id)
                  OR (rl.one_id = p.person_id AND rl.other_id = c.person_id)))`).map(
          (row) => row.id,
        ),
      );
  const held = yield* asker.store.holding(asker.org);
  return rows
    .filter((row) => !apart.has(row.id))
    .map((row): ActivePerson => ({
      id: row.id,
      name: row.name,
      handle: row.handle?.trim() ?? "",
      owner: row.access === "owner" || row.access === "co_owner",
      access: row.access,
      roles: held.get(row.id) ?? [],
    }));
});

/** Everyone the caller may know of who can open this record, asked of the store as each of them. */
export const peopleWhoSee = Effect.fn("SpaceLive.peopleWhoSee")(function* (
  asker: SpaceAsker,
  c: C,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const names = namesOf(yield* readCatalog(asker.org));
  const codes = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
    WHERE org_id = ${asker.org} ORDER BY code`).map((one) => one.code);
  const moment = asker.now ?? `${asker.today}T00:00`;
  const facts = yield* companyFacts(asker.org);
  const kind = kindOfId(recordId);
  const top = topKind(c, kind);
  const seen: Array<ActivePerson> = [];
  for (const person of yield* knownPeople(asker)) {
    if (!person.owner) {
      if (!person.roles.some((role) => c.roles[role]?.[top] !== undefined)) continue;
      const who: Who = { id: person.id, owner: false, roles: person.roles };
      const asked = new Query(c, names, who, moment, codes, facts).records(
        kind,
        { ids: [recordId] },
        [],
      );
      const found = yield* inTurn(
        sql,
        asker.org,
        sql.unsafe<{ rid: number }>(asked.text, asked.values as ReadonlyArray<unknown>),
        true,
      );
      if (found.length === 0) continue;
    }
    seen.push(person);
  }
  return seen;
});

/** Loads the exact records needed to evaluate every role's sight of `seedIds`. */
export const loadSightRecords = Effect.fn("SpaceLive.loadSightRecords")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  seedIds: ReadonlyArray<string>,
  loader?: Loader,
) {
  const sql = yield* SqlClient.SqlClient;
  const active = loader ?? new Loader(sql, org, c, catalog, { id: "", owner: true, roles: [] });
  const links = linksToLoad(c);
  const seen = new Set<string>();
  let next = new Set(seedIds);
  while (next.size > 0) {
    const ids = [...next];
    next = new Set();
    yield* Effect.gen(() => active.ensure(ids));
    for (const id of ids) {
      seen.add(id);
      const rec = active.recs.get(id)?.rec;
      if (rec === undefined) continue;
      for (const link of links.get(rec.kind) ?? []) {
        const to = rec.f[link];
        for (const one of Array.isArray(to) ? to : [to])
          if (typeof one === "string" && one !== "" && !seen.has(one)) next.add(one);
      }
    }
  }
  return active;
});

/** An empty company at this moment, with what its profile says about it. */
export const stateAt = (
  c: C,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
): State => ({
  ...empty(c, today),
  ...(now === undefined ? {} : { now }),
  ...(facts.home_currency === undefined ? {} : { home: facts.home_currency }),
  company: facts,
});

export const stateFromLoader = (
  c: C,
  loader: Loader,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
): State => {
  const state = stateAt(c, today, now, facts);
  for (const { rec } of [...loader.recs.values()].toSorted((a, b) => a.rid - b.rid)) {
    state.by[rec.kind]?.push(rec);
  }
  return state;
};
