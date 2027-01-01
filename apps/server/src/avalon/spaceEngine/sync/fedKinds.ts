import { AvalonEngineSyncPlan } from "@t3tools/contracts/avalonEngineSync";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { Fed, Feds } from "./fed.ts";

export const decodePlan = Schema.decodeSync(Schema.fromJsonString(AvalonEngineSyncPlan));
export const encodePlan = Schema.encodeSync(Schema.fromJsonString(AvalonEngineSyncPlan));

/** The kinds a service keeps in this company now, and a key that changes when any of it does. */
export const fedKinds = Effect.fn("SpaceSync.fedKinds")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ kind: string; label: string; plan: string }>`
    SELECT kind, label, plan_json AS plan FROM avalon_engine_syncs
    WHERE org_id = ${org} AND state IN ('on', 'paused') ORDER BY kind`;
  const feds: Feds = new Map(
    rows.map(({ kind, label, plan }): [string, Fed] => [
      kind,
      { label, fields: new Set(decodePlan(plan).fields.map((one) => one.field)) },
    ]),
  );
  return {
    feds,
    key: rows.map((one) => `\n${one.label}\n${one.plan}`).join(""),
  };
});
