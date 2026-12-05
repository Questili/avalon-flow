import type { KinScheduledKey, KinScheduledListInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import { kinGuardedRead } from "./kinClient.ts";

/**
 * Scheduled's reads and changes on one app's connection. The host sends no change signal, so a
 * screen reads the list and the open item again after each change it makes.
 */
export function makeKinScheduledClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const listRead = createKinRpcCommand(runtime, {
    label: "kin:scheduled:list:read",
    tag: "kin.scheduled.list",
  });
  const readList = kinGuardedRead(listRead);
  const readItem = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:scheduled:get:read", tag: "kin.scheduled.get" }),
  );
  return {
    /** Its `permissionAtom` says whether this session may open Scheduled at all. */
    listRead,
    list: createKinQueryAtomFamily(runtime, {
      label: "kin:scheduled:list",
      execute: Effect.fn("KinScheduledClient.list")(function* (input: KinScheduledListInput) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
    }),
    get: createKinQueryAtomFamily(runtime, {
      label: "kin:scheduled:get",
      execute: Effect.fn("KinScheduledClient.get")(function* (input: KinScheduledKey) {
        return yield* readItem(input);
      }),
      staleTimeMs: 30_000,
    }),
    pause: createKinRpcCommand(runtime, {
      label: "kin:scheduled:pause",
      tag: "kin.scheduled.pause",
    }),
    resume: createKinRpcCommand(runtime, {
      label: "kin:scheduled:resume",
      tag: "kin.scheduled.resume",
    }),
    delete: createKinRpcCommand(runtime, {
      label: "kin:scheduled:delete",
      tag: "kin.scheduled.delete",
    }),
    runNow: createKinRpcCommand(runtime, {
      label: "kin:scheduled:runNow",
      tag: "kin.scheduled.runNow",
    }),
    edit: createKinRpcCommand(runtime, { label: "kin:scheduled:edit", tag: "kin.scheduled.edit" }),
  };
}

export type KinScheduledClient = ReturnType<typeof makeKinScheduledClient>;
