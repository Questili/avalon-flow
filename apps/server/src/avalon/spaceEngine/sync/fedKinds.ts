import { AvalonEngineSyncPlan } from "@t3tools/contracts/avalonEngineSync";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type { Fed, Feds } from "./fed.ts";

export const decodePlan = Schema.decodeSync(Schema.fromJsonString(AvalonEngineSyncPlan));
export const encodePlan = Schema.encodeSync(Schema.fromJsonString(AvalonEngineSyncPlan));
const decodeFeds = Schema.decodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.String]))),
);

/** The kinds a service keeps in this company now, as one value: part of a query every read makes already. */
export const fedSql = (sql: SqlClient.SqlClient, org: string) =>
  sql`(SELECT json_group_array(json_array(kind, label, plan_json) ORDER BY kind)
    FROM avalon_engine_syncs WHERE org_id = ${org} AND state IN ('on', 'paused'))`;

export const fedsFrom = (text: string): Feds =>
  new Map(
    decodeFeds(text).map(([kind, label, plan]): [string, Fed] => [
      kind,
      { label, fields: new Set(decodePlan(plan).fields.map((one) => one.field)) },
    ]),
  );
