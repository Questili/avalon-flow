import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  KinEventId,
  KinWakeupId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfig } from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as RefreshHub from "../chat/KinRefreshHub.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import * as Provision from "../lead/KinLeadProvision.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as HostCare from "./KinHostCare.ts";

const baseLayer = Provision.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(
    ServerSettings.layerTest({
      providerInstances: {
        [ProviderInstanceId.make("work")]: { driver: ProviderDriverKind.make("claudeAgent") },
      },
    }),
  ),
);

const testLayer = HostCare.layer.pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(Layer.effectDiscard(pairSession("phone")).pipe(Layer.provideMerge(baseLayer))),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "kin-host-care-" })),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  Layer.provide(NodeServices.layer),
);

const owner: Provision.LeadCreator = {
  _tag: "session",
  session: {
    sessionId: AuthSessionId.make("phone"),
    subject: "phone",
    method: "bearer-access-token",
    scopes: AuthStandardClientScopes,
  },
};

describe("KinHostCare", () => {
  it.effect("points signin trouble actions to Settings → Team & agents → AI accounts", () =>
    Effect.gen(function* () {
      const lead = (yield* Provision.create({
        creator: owner,
        name: "Chief of staff",
        domain: "chief-of-staff",
        charter: "",
        model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
        workerProjects: [],
      })).lead;
      const care = yield* HostCare.KinHostCare;
      yield* care.failed({
        orgId: lead.orgId,
        agentId: lead.agentId,
        cause: "signin",
        eventIds: [KinEventId.make("signin-event-1")],
      });
      const rows = yield* care.statusList(lead.orgId);
      const agentsRow = rows.find((row) => row.area === "agents");
      assert.isDefined(agentsRow);
      assert.strictEqual(agentsRow.state, "failing");
      assert.strictEqual(
        agentsRow.action,
        "Sign in again in Settings → Team & agents → AI accounts.",
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("keeps skipped unreadable work out of an agent's recovery until someone tries it", () =>
    Effect.gen(function* () {
      const { orgId, agentId, ownerChatId } = (yield* Provision.create({
        creator: owner,
        name: "Chief of staff",
        domain: "chief-of-staff",
        charter: "",
        model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
        workerProjects: [],
      })).lead;
      const care = yield* HostCare.KinHostCare;
      const queue = yield* KinEventQueue.KinEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const eventId = KinEventId.make("unreadable");
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'watchdog', 'P3', 'not json', 0, 0)`;
      const state = Effect.map(
        sql<{ state: string }>`SELECT state FROM kin_events`,
        ([row]) => row?.state,
      );
      yield* queue.readyLeads(orgId);
      const tell = care.failed({ orgId, agentId, cause: "unknown", eventIds: [eventId] });
      assert.isTrue(yield* tell);
      const notices = sql`SELECT body FROM kin_messages WHERE chat_id = ${ownerChatId}
        AND author_kind = 'system' AND widget_id IS NOT NULL`;
      assert.deepStrictEqual(yield* notices, [
        {
          body: "Avalon Flow couldn't read one piece of work waiting for Chief of staff, so it was skipped. Everything else carries on.",
        },
      ]);

      // The agent's next good turns say nothing about this one: no retry, no second notice.
      yield* care.succeeded(orgId, agentId);
      yield* care.succeeded(orgId, agentId);
      assert.strictEqual(yield* state, "failed");
      assert.isTrue(yield* care.troubleOpen(orgId, "unknown"));

      assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 1 });
      const wakeupId = KinWakeupId.make("retry");
      yield* queue
        .claim({ orgId, agentId, wakeupId, model: "fixture" })
        .pipe(Effect.scoped, Effect.forkChild);
      yield* TestClock.adjust("3 minutes");
      assert.strictEqual(yield* state, "expired");
      yield* care.succeeded(orgId, agentId);
      assert.isFalse(yield* care.troubleOpen(orgId, "unknown"));
      assert.lengthOf(yield* notices, 1);
    }).pipe(Effect.provide(testLayer)),
  );
});
