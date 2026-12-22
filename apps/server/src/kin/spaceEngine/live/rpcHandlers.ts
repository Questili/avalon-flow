import { KinChatError, KinEngineLiveRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinServer } from "../../KinServer.ts";
import { SpaceLive } from "./SpaceLive.ts";

const group = RpcGroup.make(...KinEngineLiveRpcs);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport for `kin.engine.{live,look,sinceLooked,sight,sightChange}`. */
export const makeKinEngineLiveHandlers = Effect.fn("makeKinEngineLiveHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
    const context = kin.value.services.value;
    return {
      live: Context.get(context, SpaceLive),
      people: yield* Context.get(context, KinIdentity).resolve(session),
    };
  });

  return group.of({
    "kin.engine.live": (input) =>
      Stream.unwrap(Effect.map(services, ({ live, people }) => live.live(people, input))),
    "kin.engine.look": Effect.fn("SpaceLive.rpc.look")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.look(people, input);
    }),
    "kin.engine.sinceLooked": Effect.fn("SpaceLive.rpc.sinceLooked")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sinceLooked(people, input);
    }),
    "kin.engine.sight": Effect.fn("SpaceLive.rpc.sight")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sight(people, input);
    }),
    "kin.engine.sightChange": Effect.fn("SpaceLive.rpc.sightChange")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sightChange(people, input);
    }),
  });
});
