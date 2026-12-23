// oxlint-disable effecttsgo/global-date -- fixed invented dates.
// Loaded first: the chat and trigger modules import each other.
import "./chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonChatError, AvalonOrgId, AvalonPersonId, AvalonRefreshes } from "@t3tools/contracts";
import { scopesNamed } from "./access/AvalonScopes.testkit.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { AvalonIdentity, type PersonIdentity } from "./chat/AvalonIdentity.ts";
import * as RefreshHub from "./chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "./lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "./lead/LevelGate.ts";
import * as AvalonPersistence from "./persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "./persistence/migratedSqlite.testkit.ts";

// The wire budget's invented company: three kinds of person, shared with
// scripts/avalon-company-scale.ts, which adds 22 more and their chats.

export const orgId = AvalonOrgId.make("org");
export const ownerId = AvalonPersonId.make("owner");
export const coOwnerId = AvalonPersonId.make("meera");
export const memberId = AvalonPersonId.make("zoya");
export const NOW = Date.parse("2026-11-12T06:00:00.000Z");
export const created = "2026-01-01T00:00:00.000Z";
export const day = (offset: number) =>
  new Date(NOW + offset * 86_400_000).toISOString().slice(0, 10);
export const ownerWriter = {
  actor: { _tag: "person" as const, personId: ownerId },
  via: "owner" as const,
};

export const seed = Effect.fn("AvalonWireBudget.seed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', ${created})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [ownerId, "owner"],
    [coOwnerId, "co_owner"],
    [memberId, "member"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_docs, sees_clients)
      VALUES (${person}, ${orgId}, ${person}, ${person}, ${created}, ${access}, 1, 1)`;
  yield* scopesNamed(orgId);
  // Change numbers are kept for teammates who have signed in.
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('session-zoya', ${orgId}, ${memberId}, 0)`;
});

export const as = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId },
];

export const successOf = (
  rpcs: ReadonlyArray<{ readonly _tag: string; readonly successSchema: Schema.Top }>,
  tag: string,
) => rpcs.find((rpc) => rpc._tag === tag)!.successSchema;
/** Bytes of the JSON the socket carries: the RPC's success schema, encoded. */
export const wireBytes = (schema: Schema.Top, value: unknown) =>
  Buffer.byteLength(
    JSON.stringify(Schema.encodeUnknownSync(schema as Schema.Codec<unknown>)(value)),
  );

export const SCHEMAS = { refreshes: AvalonRefreshes };

export type Services = Layer.Success<typeof layer>;
export const rowsOf = (value: object, field: string | undefined) => {
  if (field === undefined) return 1;
  const held: unknown = (value as Record<string, unknown>)[field];
  return Array.isArray(held) ? held.length : 0;
};

export const VIEWERS = [
  ["owner", ownerId],
  ["coOwner", coOwnerId],
  ["member", memberId],
] as const;

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
export const layerStoredIn = (storage: "memory" | "file") =>
  Layer.mergeAll(identity, gate).pipe(
    Layer.provideMerge(RefreshHub.layer),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(makeMigratedSqliteLayer({ storage })),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-wire-budget-" })),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  );
export const layer = layerStoredIn("memory");
