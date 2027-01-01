import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfig } from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as Provision from "../lead/AvalonLeadProvision.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as HostCare from "./AvalonHostCare.ts";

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
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(Layer.effectDiscard(pairSession("phone")).pipe(Layer.provideMerge(baseLayer))),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-host-care-" })),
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

describe("AvalonHostCare", () => {
  it.effect("points signin trouble actions to Settings → AI accounts", () =>
    Effect.gen(function* () {
      const lead = (yield* Provision.create({
        creator: owner,
        name: "Chief of staff",
        domain: "chief-of-staff",
        charter: "",
        model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
      })).lead;
      const care = yield* HostCare.AvalonHostCare;
      yield* care.failed({
        orgId: lead.orgId,
        agentId: lead.agentId,
        cause: "signin",
        eventIds: [AvalonEventId.make("signin-event-1")],
      });
      const rows = yield* care.statusList(lead.orgId);
      const agentsRow = rows.find((row) => row.area === "agents");
      assert.isDefined(agentsRow);
      assert.strictEqual(agentsRow.state, "failing");
      assert.strictEqual(agentsRow.action, "Sign in again in Settings → AI accounts.");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("links an account out of credit to the page of the provider the turn ran on", () =>
    Effect.gen(function* () {
      const { orgId, agentId } = (yield* Provision.create({
        creator: owner,
        name: "Chief of staff",
        domain: "chief-of-staff",
        charter: "",
        model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
      })).lead;
      const care = yield* HostCare.AvalonHostCare;
      const link = Effect.map(
        care.status(orgId),
        ({ agents }) => agents.troubles[0]?.card.billingUrl,
      );
      const noCredit = (account?: string) =>
        care.failed({
          orgId,
          agentId,
          cause: "no_credit",
          eventIds: [AvalonEventId.make("no-credit")],
          account,
        });
      yield* noCredit();
      assert.strictEqual(yield* link, "https://platform.claude.com/settings/billing");
      yield* noCredit("codex");
      assert.strictEqual(yield* link, "https://platform.openai.com/settings/organization/billing");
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
      })).lead;
      const care = yield* HostCare.AvalonHostCare;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      const eventId = AvalonEventId.make("unreadable");
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'watchdog', 'P3', 'not json', 0, 0)`;
      const state = Effect.map(
        sql<{ state: string }>`SELECT state FROM avalon_events`,
        ([row]) => row?.state,
      );
      yield* queue.readyLeads(orgId);
      const tell = care.failed({ orgId, agentId, cause: "unknown", eventIds: [eventId] });
      assert.isTrue(yield* tell);
      const notices = sql`SELECT body FROM avalon_messages WHERE chat_id = ${ownerChatId}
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
      const wakeupId = AvalonWakeupId.make("retry");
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

  it.effect(
    "does not automatically re-run exhausted failed requests when another turn succeeds",
    () =>
      Effect.gen(function* () {
        const { orgId, agentId } = (yield* Provision.create({
          creator: owner,
          name: "Chief of staff",
          domain: "chief-of-staff",
          charter: "",
          model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
        })).lead;
        const care = yield* HostCare.AvalonHostCare;
        const sql = yield* SqlClient.SqlClient;
        const failedId = AvalonEventId.make("exhausted-failed");
        const queuedId = AvalonEventId.make("held-queued");
        const body = JSON.stringify({ _tag: "chat.message", chatId: "chat-1", body: "Send it" });
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, state, attempts, not_before, json, received_at, queued_at)
          VALUES (${failedId}, ${orgId}, ${agentId}, 'chat.message', 'P1', 'failed', 4, NULL, ${body}, 0, 0),
                 (${queuedId}, ${orgId}, ${agentId}, 'chat.message', 'P1', 'queued', 1, 600000, ${body}, 0, 0)`;

        yield* care.failed({
          orgId,
          agentId,
          cause: "unreachable",
          eventIds: [failedId, queuedId],
        });
        yield* care.succeeded(orgId, agentId);

        const afterSuccess = yield* sql<{
          eventId: string;
          state: string;
          attempts: number;
          notBefore: number | null;
        }>`SELECT event_id AS "eventId", state, attempts, not_before AS "notBefore"
          FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`;
        assert.deepStrictEqual(afterSuccess, [
          { eventId: failedId, state: "failed", attempts: 4, notBefore: null },
          { eventId: queuedId, state: "queued", attempts: 1, notBefore: 0 },
        ]);
        assert.isTrue(yield* care.troubleOpen(orgId, "unreachable"));

        assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 1 });
        const afterRetry = yield* sql<{ state: string; attempts: number }>`
          SELECT state, attempts FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${failedId}`;
        assert.deepStrictEqual(afterRetry, [{ state: "queued", attempts: 0 }]);

        yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId}`;
        yield* care.succeeded(orgId, agentId);
        assert.isFalse(yield* care.troubleOpen(orgId, "unreachable"));
      }).pipe(
        Effect.provide(
          HostCare.layer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(RefreshHub.layer),
            Layer.provideMerge(
              Layer.effectDiscard(pairSession("phone")).pipe(
                Layer.provideMerge(
                  Provision.layer.pipe(
                    Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
                    Layer.provideMerge(
                      ServerSettings.layerTest({
                        providerInstances: {
                          [ProviderInstanceId.make("work")]: {
                            driver: ProviderDriverKind.make("claudeAgent"),
                          },
                        },
                      }),
                    ),
                  ),
                ),
              ),
            ),
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-host-care-" })),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
  );
});
