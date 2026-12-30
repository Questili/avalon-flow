import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import {
  antigravitySeatProfile,
  antigravityProfile,
} from "../avalon/lead/turn/providers/antigravitySeatProfile.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import { describeAntigravitySubagentLaunches } from "../provider/acp/AntigravityChildWork.ts";
import {
  CHILD,
  invokeStep,
  LAUNCH,
  makeProfile,
  ROOT,
} from "../provider/acp/AntigravityChildWork.testkit.ts";
import * as NativeChildWorkQuery from "./NativeChildWorkQuery.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const instanceId = ProviderInstanceId.make("antigravity-seat");
const childThreadId = ThreadId.make("thread-seat-child");

/** One provider-native subagent batch, launched in agent session ROOT. */
const records = {
  thread: {
    id: childThreadId,
    creationSource: "provider",
    lineage: { parentThreadId: "thread-seat", relationshipToParent: "subagent" },
    forkedFrom: { type: "node", nodeId: "subagent-seat" },
  },
  subagents: [
    {
      id: "subagent-seat",
      childThreadId,
      driver: "antigravity",
      origin: "provider_native",
      providerInstanceId: instanceId,
      runId: "run-seat",
      nativeTaskRef: { nativeId: "35bea692fa95447fbdae6333fec5515f" },
      ...describeAntigravitySubagentLaunches([LAUNCH]),
    },
  ],
  runs: [{ id: "run-seat", providerThreadId: "provider-seat", activeAttemptId: "attempt-seat" }],
  attempts: [{ id: "attempt-seat", nativeThreadId: ROOT }],
  providerThreads: [
    { id: "provider-seat", providerInstanceId: instanceId, nativeThreadRef: { nativeId: ROOT } },
  ],
};

it.layer(
  Layer.mergeAll(
    NodeServices.layer,
    NodeCrypto.layer,
    ServerConfig.layerTest(process.cwd(), { prefix: "avalon-native-child-work-" }).pipe(
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
)("NativeChildWorkQuery for a company seat", (it) => {
  it.effect.each([true, false])(
    "reads a seat's subagent work with isolated API profile %s",
    (isolated) =>
      Effect.gen(function* () {
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const { profile } = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
        yield* makeProfile({
          profile: antigravitySeatProfile(antigravityProfile(profile, isolated)),
          steps: (logUri) => [
            [
              2,
              127,
              invokeStep({ callId: "x", launches: [LAUNCH], children: [{ id: CHILD, logUri }] }),
            ],
          ],
        });
        const query = yield* NativeChildWorkQuery.NativeChildWorkQuery.pipe(
          Effect.provide(
            NativeChildWorkQuery.layer.pipe(
              Layer.provide(
                Layer.mock(ThreadManagement.ThreadManagementService)({
                  getThreadRecords: () => Effect.succeed(records as never),
                }),
              ),
            ),
          ),
        );
        const { children } = yield* query.getNativeChildWork({ threadId: childThreadId });
        expect(children.map((child) => child.conversationId)).toEqual([CHILD]);
      }),
  );
});
