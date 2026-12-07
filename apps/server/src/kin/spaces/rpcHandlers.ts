import { KinChatError, KinSpaceRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import * as KinSpaces from "./KinSpaces.ts";

const group = RpcGroup.make(...KinSpaceRpcs);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport: resolve the session's people, then one KinSpaces call. */
export const makeKinSpaceHandlers = Effect.fn("makeKinSpaceHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
    const context = kin.value.services.value;
    return { context, people: yield* Context.get(context, KinIdentity).resolve(session) };
  });
  return group.of({
    "kin.space.subscribe": (input) =>
      Stream.unwrap(
        Effect.map(services, ({ context, people }) =>
          KinSpaces.subscribe(people, input).pipe(Stream.provideContext(context)),
        ),
      ),
    "kin.space.set": Effect.fn("KinSpaces.rpc.set")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.set(people, input).pipe(Effect.provideContext(context));
    }),
  });
});
