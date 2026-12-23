import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";

import { readable, viewerOf } from "../../files/visibility.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore, Who } from "../types.ts";
import { companyFacts } from "./companyFacts.ts";

/** Where every company's Space records live on this host. */
export class SpaceRecords extends Context.Service<SpaceRecords, SpaceStore>()(
  "t3/avalon/spaceEngine/service/SpaceRecords",
) {}

/** Which of these files this person can open now, however they come to. */
export const filesOpenTo = Effect.fn("SpaceRecords.filesOpenTo")(function* (
  orgId: AvalonOrgId,
  person: string,
  ids: ReadonlyArray<string>,
) {
  const actor = { _tag: "person", personId: AvalonPersonId.make(person), ownTap: true } as const;
  const shown = yield* readable(orgId, yield* viewerOf(orgId, actor), ids);
  return new Set([...shown].flatMap(([id, chain]) => (chain.at(-1)!.kind === "file" ? [id] : [])));
});

const stores = new WeakMap<SqlClient.SqlClient, SpaceStore>();

/**
 * The one store over this database, for the host and for any code already holding its client.
 * One each, because a store remembers compiled definitions and tells its watchers what changed.
 */
export const spaceStore = Effect.fn("SpaceRecords.store")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const had = stores.get(sql);
  if (had !== undefined) return had;
  const made = yield* make;
  const first = stores.get(sql) ?? made;
  stores.set(sql, first);
  return first;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moment = Effect.fn("SpaceRecords.moment")(
    function* (org: string) {
      const zone = yield* ownerZone(AvalonOrgId.make(org));
      return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const home = (org: string) =>
    homeCurrency(AvalonOrgId.make(org)).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const company = (org: string) =>
    companyFacts(org).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const filesOpen = (org: string, who: Who, ids: ReadonlyArray<string>) =>
    filesOpenTo(AvalonOrgId.make(org), who.id, ids).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  const store = yield* makeSqlSpaceStore({ moment, home, company, filesOpen });
  return {
    ...store,
    // Read before anything else, so a page never claims to have seen more than it has.
    company: Effect.fn("SpaceRecords.company")(function* (org) {
      const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
        FROM avalon_engine_changes WHERE org_id = ${org}`;
      return { ...(yield* store.company(org)), seq: last?.seq ?? 0 };
    }),
  } satisfies SpaceStore;
});

export const layer = Layer.effect(SpaceRecords, spaceStore());
