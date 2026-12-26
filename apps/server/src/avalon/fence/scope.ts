import {
  AgentScope,
  type AgentFenceProviderId,
  type AgentFenceRequest,
  type AgentScopeShape,
} from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { AgentFence, type AgentFenceShape, layer as agentFenceLayer } from "./AgentFence.ts";
import { agentFenceSwitchedOn } from "./switch.ts";

/** The server's one AgentFence, shared by Avalon's services and the agent scope below. */
export const fenceLayer = agentFenceLayer();

/** A registry agent never borrows a first-party sign-in. */
export const agentFenceProvider = (driver: string): AgentFenceProviderId =>
  driver === "claudeAgent"
    ? "claude"
    : driver === "codex" || driver === "opencode" || driver === "antigravity"
      ? driver
      : "none";

/**
 * The fence an Avalon session's provider process starts in (`AvalonSessionPlan.fence`), set by the
 * provider's Avalon hook around its launch (`launchInFence`): T3's adapters call `AgentScope.wrap`
 * without one. `claimed` records that a launch actually went through the fence.
 */
export interface AvalonSessionFenceSlot {
  readonly request: AgentFenceRequest;
  claimed: boolean;
}

export const AvalonSessionFence = Context.Reference<AvalonSessionFenceSlot | undefined>(
  "t3/avalon/fence/AvalonSessionFence",
  { defaultValue: () => undefined },
);

/** A delegated task's launch that would run outside the fence the owner switched on. */
export class AvalonUnfencedLaunch extends Schema.TaggedError<
  AvalonUnfencedLaunch,
  { readonly brand: unique symbol }
>()("AvalonUnfencedLaunch", { reason: Schema.String }) {
  override get message(): string {
    return `The agent fence is on, so this agent run didn't start: ${this.reason}`;
  }
}

export const isAvalonUnfencedLaunch = Schema.is(AvalonUnfencedLaunch);

/**
 * Runs a delegated launch with its fence in reach of `AgentScope.wrap`. With a fence asked for,
 * the launch must go through it: one that never reached the fence (an adapter that skipped the
 * scope, or spawned from a callback outside this fiber) is released and refused.
 */
export const launchInFence = <A, E, R>(
  fence: AgentFenceRequest | undefined,
  launch: Effect.Effect<A, E, R>,
  release: (opened: A) => Effect.Effect<void>,
): Effect.Effect<A, E | AvalonUnfencedLaunch, R> =>
  fence === undefined
    ? launch
    : Effect.gen(function* () {
        const slot: AvalonSessionFenceSlot = { request: fence, claimed: false };
        const opened = yield* launch.pipe(Effect.provideService(AvalonSessionFence, slot));
        if (slot.claimed) return opened;
        yield* release(opened);
        return yield* new AvalonUnfencedLaunch({
          reason: "the provider started its process without passing through the fence.",
        });
      });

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
    wrap: Effect.fn("AvalonAgentScope.wrap")(function* (input) {
      const slot = input.fence === undefined ? yield* AvalonSessionFence : undefined;
      const request = input.fence ?? slot?.request;
      const launched = yield* decorated.wrap(
        request === undefined ? input : { ...input, fence: request },
      );
      if (slot !== undefined) slot.claimed = true;
      return launched;
    }),
  };
};

/** The server's agent scope, with Avalon's fence on the launches that carry one. */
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
