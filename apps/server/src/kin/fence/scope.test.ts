import { assert, describe, it } from "@effect/vitest";
import {
  AgentScope,
  type AgentFenceRequest,
  type AgentScopeShape,
} from "@t3tools/shared/AgentScope";
import * as Effect from "effect/Effect";

import type { AgentFenceShape } from "./AgentFence.ts";
import { fencedScope, KinSessionFence } from "./scope.ts";

const request: AgentFenceRequest = {
  thread: "delegated-1",
  run: "delegated-1",
  provider: "claude",
};

const recording = () => {
  const inner: Array<AgentFenceRequest | undefined> = [];
  const fenced: Array<AgentFenceRequest | undefined> = [];
  const base = AgentScope.defaultValue();
  const scope: AgentScopeShape = {
    ...base,
    wrap: (input) => {
      inner.push(input.fence);
      return base.wrap(input);
    },
  };
  const fence = {
    decorateScope: (wrapped: AgentScopeShape): AgentScopeShape => ({
      ...wrapped,
      wrap: (input) => {
        if (input.fence === undefined) return wrapped.wrap(input);
        fenced.push(input.fence);
        return Effect.succeed({ command: "fenced", args: [] });
      },
    }),
  } as unknown as AgentFenceShape;
  return { scope, fence, inner, fenced };
};

const launch = { command: "agent", args: [], name: "acp", threadId: "delegated-1" };

describe("Kin agent scope", () => {
  it.effect("routes a session's fence through AgentFence once the owner switched it on", () =>
    Effect.gen(function* () {
      const { scope, fence, inner, fenced } = recording();
      const wrapped = fencedScope(scope, fence, true);
      const viaSession = yield* wrapped
        .wrap(launch)
        .pipe(Effect.provideService(KinSessionFence, request));
      const plain = yield* wrapped.wrap(launch);
      assert.strictEqual(viaSession.command, "fenced");
      assert.strictEqual(plain.command, "agent");
      assert.deepStrictEqual(fenced, [request]);
      assert.deepStrictEqual(inner, [undefined]);
    }),
  );

  it.effect("leaves every launch as it is with the switch off", () =>
    Effect.gen(function* () {
      const { scope, fence, inner, fenced } = recording();
      const wrapped = fencedScope(scope, fence, false);
      yield* wrapped.wrap(launch).pipe(Effect.provideService(KinSessionFence, request));
      yield* wrapped.wrap({ ...launch, fence: request });
      assert.deepStrictEqual(fenced, []);
      assert.deepStrictEqual(inner, [undefined, undefined]);
    }),
  );
});
