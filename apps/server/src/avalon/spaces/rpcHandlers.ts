import { AvalonChatError, AvalonSpaceRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as AvalonSpaces from "./AvalonSpaces.ts";

const group = RpcGroup.make(...AvalonSpaceRpcs);
const isChatError = Schema.is(AvalonChatError);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

/** Thin transport: resolve the session's people, then one AvalonSpaces call. */
export const makeAvalonSpaceHandlers = Effect.fn("makeAvalonSpaceHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const context = avalon.value.services.value;
    return { context, people: yield* Context.get(context, AvalonIdentity).resolve(session) };
  });
  const caller = Effect.fn("AvalonSpaces.rpc.caller")(function* (
    people: Parameters<typeof AvalonSpaces.personCaller>[0],
    orgId: Parameters<typeof AvalonSpaces.personCaller>[1],
    tag: Parameters<typeof AvalonSpaces.personCaller>[2],
  ) {
    const found = AvalonSpaces.personCaller(people, orgId, tag);
    return isChatError(found) ? yield* found : found;
  });
  return group.of({
    "avalon.spaces.list": Effect.fn("AvalonSpaces.rpc.list")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.list(people, input.orgId).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.setBar": Effect.fn("AvalonSpaces.rpc.setBar")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.setBar(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.subscribe": (input) =>
      Stream.unwrap(
        Effect.map(services, ({ context, people }) =>
          AvalonSpaces.subscribe(people, input).pipe(Stream.provideContext(context)),
        ),
      ),
    "avalon.spaces.rows": Effect.fn("AvalonSpaces.rpc.rows")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.rows(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.childRows": Effect.fn("AvalonSpaces.rpc.childRows")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.childRows(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.childMutate": Effect.fn("AvalonSpaces.rpc.childMutate")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.childMutate(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.change": Effect.fn("AvalonSpaces.rpc.change")(function* (input) {
      const { context, people } = yield* services;
      const asker = yield* caller(people, input.orgId, "avalon.spaces.change");
      return yield* AvalonSpaces.change(asker, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.proposeAction": Effect.fn("AvalonSpaces.rpc.proposeAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.proposeAction(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.confirmAction": Effect.fn("AvalonSpaces.rpc.confirmAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.confirmAction(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.cancelAction": Effect.fn("AvalonSpaces.rpc.cancelAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* AvalonSpaces.cancelAction(people, input).pipe(Effect.provideContext(context));
    }),
    "avalon.spaces.shape": Effect.fn("AvalonSpaces.rpc.shape")(function* (input) {
      const { context, people } = yield* services;
      const asker = yield* caller(people, input.orgId, "avalon.spaces.shape");
      return yield* AvalonSpaces.shape(asker, input).pipe(Effect.provideContext(context));
    }),
  });
});
