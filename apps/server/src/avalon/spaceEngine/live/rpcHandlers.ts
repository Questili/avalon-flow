import { AvalonChatError, AvalonEngineLiveRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { SpaceLive } from "./SpaceLive.ts";

const group = RpcGroup.make(...AvalonEngineLiveRpcs);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport for `avalon.engine.{live,look,sinceLooked,sight,sightChange}`. */
export const makeAvalonEngineLiveHandlers = Effect.fn("makeAvalonEngineLiveHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const context = avalon.value.services.value;
    return {
      live: Context.get(context, SpaceLive),
      people: yield* Context.get(context, AvalonIdentity).resolve(session),
    };
  });

  return group.of({
    "avalon.engine.live": (input) =>
      Stream.unwrap(Effect.map(services, ({ live, people }) => live.live(people, input))),
    "avalon.engine.look": Effect.fn("SpaceLive.rpc.look")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.look(people, input);
    }),
    "avalon.engine.sinceLooked": Effect.fn("SpaceLive.rpc.sinceLooked")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sinceLooked(people, input);
    }),
    "avalon.engine.sight": Effect.fn("SpaceLive.rpc.sight")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sight(people, input);
    }),
    "avalon.engine.sightChange": Effect.fn("SpaceLive.rpc.sightChange")(function* (input) {
      const { live, people } = yield* services;
      return yield* live.sightChange(people, input);
    }),
  });
});
