import { KinChatError, KinUiRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import * as Actions from "./actions.ts";
import * as Bind from "./bind.ts";

const group = RpcGroup.make(...KinUiRpcs);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport: the session's people, then one call that checks the rest. */
export const makeKinUiHandlers = Effect.fn("makeKinUiHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
    const context = kin.value.services.value;
    return { context, people: yield* Context.get(context, KinIdentity).resolve(session) };
  });
  return group.of({
    "kin.ui.subscribe": (input) =>
      Stream.unwrap(
        Effect.map(services, ({ context, people }) =>
          Bind.subscribe(people, input).pipe(Stream.provideContext(context)),
        ),
      ),
    "kin.ui.propose": Effect.fn("KinUi.rpc.propose")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.propose(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.ui.confirm": Effect.fn("KinUi.rpc.confirm")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.confirm(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.ui.cancel": Effect.fn("KinUi.rpc.cancel")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.cancel(people, input).pipe(Effect.provideContext(context));
    }),
  });
});
