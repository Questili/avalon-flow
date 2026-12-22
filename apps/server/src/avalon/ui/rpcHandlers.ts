import { AvalonChatError, AvalonUiRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as Actions from "./actions.ts";
import * as Bind from "./bind.ts";

const group = RpcGroup.make(...AvalonUiRpcs);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport: the session's people, then one call that checks the rest. */
export const makeAvalonUiHandlers = Effect.fn("makeAvalonUiHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const context = avalon.value.services.value;
    return { context, people: yield* Context.get(context, AvalonIdentity).resolve(session) };
  });
  return group.of({
    "avalon.ui.subscribe": (input) =>
      Stream.unwrap(
        Effect.map(services, ({ context, people }) =>
          Bind.subscribe(people, input).pipe(Stream.provideContext(context)),
        ),
      ),
    "avalon.ui.propose": Effect.fn("AvalonUi.rpc.propose")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.propose(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.ui.confirm": Effect.fn("AvalonUi.rpc.confirm")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.confirm(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.ui.cancel": Effect.fn("AvalonUi.rpc.cancel")(function* (input) {
      const { context, people } = yield* services;
      return yield* Actions.cancel(people, input).pipe(Effect.provideContext(context));
    }),
  });
});
