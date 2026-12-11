import {
  AgentScope,
  type AgentFenceRequest,
  type AgentScopeShape,
} from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AgentFence, type AgentFenceShape, layer as agentFenceLayer } from "./AgentFence.ts";
import { agentFenceSwitchedOn } from "./switch.ts";

/** The server's one AgentFence, shared by Kin's services and the agent scope below. */
export const fenceLayer = agentFenceLayer();

/**
 * The fence a Kin session's provider process starts in (`KinSessionPlan.fence`), set by the
 * provider's Kin hook around its launch: T3's adapters call `AgentScope.wrap` without one.
 */
export const KinSessionFence = Context.Reference<AgentFenceRequest | undefined>(
  "t3/kin/fence/KinSessionFence",
  { defaultValue: () => undefined },
);

/**
 * Routes a launch that asks for a fence through AgentFence, which refuses to start it when the
 * fence is on but unavailable. With the owner's switch off, every launch runs as it does today.
 */
export const fencedScope = (
  inner: AgentScopeShape,
  fence: AgentFenceShape,
  switchedOn: boolean,
): AgentScopeShape => {
  if (!switchedOn)
    return {
      ...inner,
      wrap: (input) =>
        inner.wrap(input.fence === undefined ? input : { ...input, fence: undefined }),
    };
  const decorated = fence.decorateScope(inner);
  return {
    ...decorated,
    wrap: Effect.fn("KinAgentScope.wrap")(function* (input) {
      const request = input.fence ?? (yield* KinSessionFence);
      return yield* decorated.wrap(request === undefined ? input : { ...input, fence: request });
    }),
  };
};

/** The server's agent scope, with Kin's fence on the launches that carry one. */
export const agentScope = <A, E, R>(live: Layer.Layer<A, E, R>) =>
  Layer.effect(
    AgentScope,
    Effect.gen(function* () {
      return fencedScope(
        yield* AgentScope,
        yield* AgentFence,
        agentFenceSwitchedOn(yield* HostProcess.Environment),
      );
    }),
  ).pipe(Layer.provideMerge(live), Layer.provide(fenceLayer));
