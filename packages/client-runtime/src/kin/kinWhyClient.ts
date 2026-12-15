import {
  KIN_WHY_HEALTH_LATER_KINDS,
  type KinWhyChatInput,
  type KinWhyHeldInput,
  type KinWhyHealthInput,
  type KinWhyPushInput,
  type KinWhyTurnsInput,
  type KinWhyTriggersInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";
import { createKinRefreshTriggers } from "./kinRefresh.ts";

export function makeKinWhy<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const turns = createKinRpcCommand(runtime, { label: "kin:why:turns", tag: "kin.why.turns" });
  const readTurns = guardedRead(turns);
  const triggers = createKinRpcCommand(runtime, {
    label: "kin:why:triggers",
    tag: "kin.why.triggers",
  });
  const readTriggers = guardedRead(triggers);
  const chat = createKinRpcCommand(runtime, { label: "kin:why:chat", tag: "kin.why.chat" });
  const readChat = guardedRead(chat);
  const push = createKinRpcCommand(runtime, { label: "kin:why:push", tag: "kin.why.push" });
  const readPush = guardedRead(push);
  const held = createKinRpcCommand(runtime, { label: "kin:why:held", tag: "kin.why.held" });
  const readHeld = guardedRead(held);
  const health = createKinRpcCommand(runtime, { label: "kin:why:health", tag: "kin.why.health" });
  const readHealth = guardedRead(health);
  // Only these two reads have a topic the host already moves; the rest read again on open and focus.
  const refreshOn = createKinRefreshTriggers(runtime);
  return {
    whyTurnsRead: turns,
    whyTurns: createKinQueryAtomFamily(runtime, {
      label: "kin:why:turns",
      execute: Effect.fn("KinClient.whyTurns")(function* (input: KinWhyTurnsInput) {
        return yield* readTurns(input);
      }),
      staleTimeMs: 15_000,
    }),
    whyHealthRead: health,
    whyHealth: createKinQueryAtomFamily(runtime, {
      label: "kin:why:health",
      execute: Effect.fn("KinClient.whyHealth")(function* (input: KinWhyHealthInput) {
        return yield* readHealth({
          ...input,
          acceptKinds: input.acceptKinds ?? KIN_WHY_HEALTH_LATER_KINDS,
        });
      }),
      staleTimeMs: 15_000,
      refreshTrigger: refreshOn("budget"),
    }),
    whyHeldRead: held,
    whyHeld: createKinQueryAtomFamily(runtime, {
      label: "kin:why:held",
      execute: Effect.fn("KinClient.whyHeld")(function* (input: KinWhyHeldInput) {
        return yield* readHeld(input);
      }),
      staleTimeMs: 15_000,
    }),
    whyPushRead: push,
    whyPush: createKinQueryAtomFamily(runtime, {
      label: "kin:why:push",
      execute: Effect.fn("KinClient.whyPush")(function* (input: KinWhyPushInput) {
        return yield* readPush(input);
      }),
      staleTimeMs: 15_000,
    }),
    whyTriggersRead: triggers,
    whyTriggers: createKinQueryAtomFamily(runtime, {
      label: "kin:why:triggers",
      execute: Effect.fn("KinClient.whyTriggers")(function* (input: KinWhyTriggersInput) {
        return yield* readTriggers(input);
      }),
      staleTimeMs: 15_000,
      refreshTrigger: refreshOn("scheduled"),
    }),
    whyChatRead: chat,
    whyChat: createKinQueryAtomFamily(runtime, {
      label: "kin:why:chat",
      execute: Effect.fn("KinClient.whyChat")(function* (input: KinWhyChatInput) {
        return yield* readChat(input);
      }),
      staleTimeMs: 15_000,
    }),
  };
}
