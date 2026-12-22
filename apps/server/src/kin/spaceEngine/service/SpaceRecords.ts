import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { KinOrgId } from "@t3tools/contracts";

import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore } from "../types.ts";
import { companyFacts } from "./companyFacts.ts";

/** Where every company's Space records live on this host. */
export class SpaceRecords extends Context.Service<SpaceRecords, SpaceStore>()(
  "t3/kin/spaceEngine/service/SpaceRecords",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moment = Effect.fn("SpaceRecords.moment")(
    function* (org: string) {
      const zone = yield* ownerZone(KinOrgId.make(org));
      return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const home = (org: string) =>
    homeCurrency(KinOrgId.make(org)).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const company = (org: string) =>
    companyFacts(org).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const store = yield* makeSqlSpaceStore({ moment, home, company });
  return SpaceRecords.of({
    ...store,
    // Read before anything else, so a page never claims to have seen more than it has.
    company: Effect.fn("SpaceRecords.company")(function* (org) {
      const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
        FROM kin_engine_changes WHERE org_id = ${org}`;
      return { ...(yield* store.company(org)), seq: last?.seq ?? 0 };
    }),
  });
});

const readers = new WeakMap<SqlClient.SqlClient, SpaceStore>();
/**
 * The host's store, for code that runs with only the database, such as the pulse. Without the
 * layer, one reader is kept for each database, so its Spaces are compiled once and not per read.
 */
export const spaceRecordsHere = Effect.fn("SpaceRecords.here")(function* () {
  const provided = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(provided)) return provided.value;
  const sql = yield* SqlClient.SqlClient;
  const kept = readers.get(sql);
  if (kept !== undefined) return kept;
  const store = yield* make;
  readers.set(sql, store);
  return store;
});

/** The one place the host chooses its store. */
export const layer = Layer.effect(SpaceRecords, make);
