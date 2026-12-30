import { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { AvalonLevel } from "@t3tools/contracts/avalonLead";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

const Caller = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  wakeupId: AvalonWakeupId,
  level: AvalonLevel,
});
export class AvalonLeadRegistryConflict extends Schema.TaggedError<AvalonLeadRegistryConflict>()(
  "AvalonLeadRegistryConflict",
  { threadId: ThreadId },
) {}

export class AvalonLeadRegistry extends Context.Service<
  AvalonLeadRegistry,
  {
    readonly lookup: (threadId: ThreadId) => typeof Caller.Type | undefined;
    readonly register: (
      threadId: ThreadId,
      caller: typeof Caller.Type,
    ) => Effect.Effect<void, AvalonLeadRegistryConflict, Scope.Scope>;
  }
>()("t3/avalon/lead/AvalonLeadRegistry") {}

export const layer = Layer.sync(AvalonLeadRegistry, () => {
  const callers = new Map<ThreadId, typeof Caller.Type>();
  return AvalonLeadRegistry.of({
    lookup: (threadId) => callers.get(threadId),
    register: Effect.fn("AvalonLeadRegistry.register")((threadId, caller) =>
      Effect.acquireRelease(
        Effect.suspend(() => {
          if (callers.has(threadId))
            return Effect.fail(new AvalonLeadRegistryConflict({ threadId }));
          callers.set(threadId, caller);
          return Effect.void;
        }),
        () =>
          Effect.sync(() => {
            callers.delete(threadId);
          }),
      ),
    ),
  });
});
