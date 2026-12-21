import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  KinEventId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
});
