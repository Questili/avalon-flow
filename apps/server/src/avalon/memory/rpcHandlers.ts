import { AvalonChatError, AvalonMemoryRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonMemoryChanges } from "./MemoryChanges.ts";

const group = RpcGroup.make(...AvalonMemoryRpcs);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const defect = (cause: unknown) =>
  Effect.logWarning("Avalon RPC defect.", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

/** Thin transport: resolve the session's people, then one owner-checked `AvalonMemoryChanges` call. */
export const makeAvalonMemoryHandlers = Effect.fn("makeAvalonMemoryHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  return group.of({
    "avalon.memory.undo": Effect.fn("AvalonMemory.rpc.undo")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).undo(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.list": Effect.fn("AvalonMemory.rpc.list")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).list(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.setVisibility": Effect.fn("AvalonMemory.rpc.setVisibility")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).setVisibility(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.confirmSuggestions": Effect.fn("AvalonMemory.rpc.confirmSuggestions")(function* (
      input,
    ) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).confirmSuggestions(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.forget": Effect.fn("AvalonMemory.rpc.forget")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).forget(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.restore": Effect.fn("AvalonMemory.rpc.restore")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).restore(people, input);
    }, Effect.catchDefect(defect)),
    "avalon.memory.readRules": (input) =>
      Option.isNone(avalon) || Option.isNone(avalon.value.services)
        ? Effect.fail(disabled)
        : Context.get(avalon.value.services.value, AvalonMemoryChanges)
            .readRules(session, input)
            .pipe(Effect.catchDefect(defect)),
    "avalon.memory.saveRules": (input) =>
      Option.isNone(avalon) || Option.isNone(avalon.value.services)
        ? Effect.fail(disabled)
        : Context.get(avalon.value.services.value, AvalonMemoryChanges)
            .saveRules(session, input)
            .pipe(Effect.catchDefect(defect)),
    "avalon.memory.setTeamMemory": Effect.fn("AvalonMemory.rpc.setTeamMemory")(function* (input) {
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
      const services = avalon.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* Context.get(services, AvalonMemoryChanges).setTeamMemory(people, input);
    }, Effect.catchDefect(defect)),
  });
});
