import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { AvalonAgentId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { people, seedCompany } from "./docSeed.testkit.ts";
import { orgId, rhea } from "./files.testkit.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as AvalonFiles from "./AvalonFiles.ts";

/**
 * The server's own Files and doc engine together, as a host runs them: the Files layer over the
 * host's blob store, a fresh migrated database and a fresh state folder per test.
 */
const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person", orgId, personId: rhea },
  isAgentThread: () => true,
  isLeadThread: () => true,
});
const engine = Layer.mergeAll(AvalonRecords.layer, identity, Layer.mock(AvalonLevelGate)({})).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);
const config = ServerConfig.layerTest(process.cwd(), { prefix: "avalon-files-flow-" }).pipe(
  Layer.provide(NodeServices.layer),
);
export const flowLayer = () =>
  AvalonFiles.layer.pipe(
    Layer.provideMerge(BlobStore.hostLayer),
    Layer.provideMerge(config),
    Layer.provideMerge(engine),
  );

export const flowTest = <E>(
  name: string,
  body: () => Effect.Effect<void, E, Layer.Success<ReturnType<typeof flowLayer>> | Scope.Scope>,
) => it.effect(name, () => body().pipe(Effect.provide(flowLayer())));

/** The seeded company of `docSeed.testkit.ts`, as main left it: no doc in Files yet. */
export const seedFlow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Tidewater Freight', 1)`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', '2026-11-01T00:00:00Z', 'owner'),
      (${people.coOwner}, ${orgId}, 'ravi', 'Ravi', '2026-11-01T00:00:00Z', 'co_owner')`;
  yield* seedCompany(attachmentsDir);
  // Each teammate signed in on a device, as a teammate's own write needs.
  for (const [n, personId] of Object.values(people).entries())
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${`session-${n}`}, ${orgId}, ${personId}, '2026-11-01T00:00:00Z')`;
  return { files: yield* AvalonFiles.AvalonFiles };
});

export const agentOn = (person: keyof typeof people) => ({
  _tag: "agent" as const,
  agentId: AvalonAgentId.make("finance"),
  people: [people[person]],
  wakeupId: `turn-${person}`,
});
