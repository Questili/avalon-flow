import { AvalonPushError, AvalonPushRpcs } from "@t3tools/contracts/avalonPush";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonDesktopNotices } from "./AvalonDesktopNotices.ts";
import { AvalonPushDevices, personIn } from "./AvalonPushDevices.ts";
import { AvalonPushPresence } from "./AvalonPushPresence.ts";
import { AvalonPushSender } from "./AvalonPushSender.ts";

const group = RpcGroup.make(...AvalonPushRpcs);
const disabled = Effect.fail(
  new AvalonPushError({ reason: "disabled", message: "Avalon Flow is not running on this host." }),
);

export const makeAvalonPushHandlers = Effect.fn("makeAvalonPushHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const caller = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const services = avalon.value.services.value;
    const people = yield* Context.get(services, AvalonIdentity).resolve(session);
    return {
      devices: Context.get(services, AvalonPushDevices),
      sender: Context.get(services, AvalonPushSender),
      presence: Context.get(services, AvalonPushPresence),
      caller: { session, people },
      services,
    };
  });
  return group.of({
    "avalon.push.registerDevice": (input) =>
      caller.pipe(
        Effect.flatMap(({ devices, sender, caller }) =>
          devices.register(caller, input).pipe(
            Effect.map(({ deviceId }) => ({
              deviceId,
              sending: sender.statusFor(input.platform),
            })),
          ),
        ),
      ),
    "avalon.push.unregisterDevice": (input) =>
      caller.pipe(Effect.flatMap(({ devices, caller }) => devices.unregister(caller, input))),
    // Only the caller's own topics are answered, each from what they may still see.
    "avalon.push.reconcile": (input) =>
      caller.pipe(
        Effect.flatMap(({ sender, caller }) =>
          personIn(caller, input.orgId).pipe(
            Effect.flatMap((person) =>
              sender.reconcile(input.orgId, person.personId, input.topics),
            ),
          ),
        ),
      ),
    "avalon.push.desktopNotices": (input) =>
      Stream.unwrap(
        caller.pipe(
          Effect.flatMap(({ services, caller }) =>
            personIn(caller, input.orgId).pipe(
              Effect.flatMap(({ personId }) =>
                Context.get(services, AvalonDesktopNotices).listen(
                  input.orgId,
                  personId,
                  session.sessionId,
                ),
              ),
            ),
          ),
          Effect.map(Stream.fromQueue),
        ),
      ),
    "avalon.push.watch": (input) =>
      Stream.unwrap(
        caller.pipe(Effect.map(({ presence, caller }) => presence.watch(caller, input.chatId))),
      ),
  });
});
