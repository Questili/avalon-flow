import type {
  AvalonScheduledKey,
  AvalonScheduledListInput,
} from "@t3tools/contracts/avalonScheduled";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "./avalonAccess.ts";
import { avalonGuardedRead } from "./avalonClient.ts";
import { createAvalonRefreshTriggers } from "./avalonRefresh.ts";

/**
 * Scheduled's reads and changes on one app's connection. The list and an open item read again when
 * the host moves its `scheduled` topic: a change here, on another device, or a run settling.
 */
export function makeAvalonScheduledClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const refreshOn = createAvalonRefreshTriggers(runtime);
  const listRead = createAvalonRpcCommand(runtime, {
    label: `${STORED_ID.prefix}scheduled:list:read`,
    tag: "avalon.scheduled.list",
  });
  const readList = avalonGuardedRead(listRead);
  const readItem = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:get:read`,
      tag: "avalon.scheduled.get",
    }),
  );
  return {
    /** Its `permissionAtom` says whether this session may open Scheduled at all. */
    listRead,
    list: createAvalonQueryAtomFamily(runtime, {
      label: `${STORED_ID.prefix}scheduled:list`,
      execute: Effect.fn("AvalonScheduledClient.list")(function* (input: AvalonScheduledListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonScheduledListInput;
      }) => refreshOn("scheduled")(target),
    }),
    get: createAvalonQueryAtomFamily(runtime, {
      label: `${STORED_ID.prefix}scheduled:get`,
      execute: Effect.fn("AvalonScheduledClient.get")(function* (input: AvalonScheduledKey) {
        return yield* readItem(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonScheduledKey;
      }) => refreshOn("scheduled")(target),
    }),
    pause: createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:pause`,
      tag: "avalon.scheduled.pause",
    }),
    resume: createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:resume`,
      tag: "avalon.scheduled.resume",
    }),
    delete: createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:delete`,
      tag: "avalon.scheduled.delete",
    }),
    runNow: createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:runNow`,
      tag: "avalon.scheduled.runNow",
    }),
    edit: createAvalonRpcCommand(runtime, {
      label: `${STORED_ID.prefix}scheduled:edit`,
      tag: "avalon.scheduled.edit",
    }),
  };
}

export type AvalonScheduledClient = ReturnType<typeof makeAvalonScheduledClient>;
