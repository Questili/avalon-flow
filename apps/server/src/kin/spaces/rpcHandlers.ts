import { KinChatError, KinSpaceRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import * as KinSpaces from "./KinSpaces.ts";

const group = RpcGroup.make(...KinSpaceRpcs);
const isChatError = Schema.is(KinChatError);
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
  const caller = Effect.fn("KinSpaces.rpc.caller")(function* (
    people: Parameters<typeof KinSpaces.personCaller>[0],
    orgId: Parameters<typeof KinSpaces.personCaller>[1],
    tag: Parameters<typeof KinSpaces.personCaller>[2],
  ) {
    const found = KinSpaces.personCaller(people, orgId, tag);
    return isChatError(found) ? yield* found : found;
  });
  return group.of({
    "kin.spaces.list": Effect.fn("KinSpaces.rpc.list")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.list(people, input.orgId).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.setBar": Effect.fn("KinSpaces.rpc.setBar")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.setBar(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.catalogue": Effect.fn("KinSpaces.rpc.catalogue")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.catalogue(people, input.orgId).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.subscribe": (input) =>
      Stream.unwrap(
        Effect.map(services, ({ context, people }) =>
          KinSpaces.subscribe(people, input).pipe(Stream.provideContext(context)),
        ),
      ),
    "kin.spaces.rows": Effect.fn("KinSpaces.rpc.rows")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.rows(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.childRows": Effect.fn("KinSpaces.rpc.childRows")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.childRows(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.childMutate": Effect.fn("KinSpaces.rpc.childMutate")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.childMutate(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.change": Effect.fn("KinSpaces.rpc.change")(function* (input) {
      const { context, people } = yield* services;
      const asker = yield* caller(people, input.orgId, "kin.spaces.change");
      return yield* KinSpaces.change(asker, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.proposeAction": Effect.fn("KinSpaces.rpc.proposeAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.proposeAction(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.confirmAction": Effect.fn("KinSpaces.rpc.confirmAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.confirmAction(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.cancelAction": Effect.fn("KinSpaces.rpc.cancelAction")(function* (input) {
      const { context, people } = yield* services;
      return yield* KinSpaces.cancelAction(people, input).pipe(Effect.provideContext(context));
    }),
    "kin.spaces.shape": Effect.fn("KinSpaces.rpc.shape")(function* (input) {
      const { context, people } = yield* services;
      const asker = yield* caller(people, input.orgId, "kin.spaces.shape");
      return yield* KinSpaces.shape(asker, input).pipe(Effect.provideContext(context));
    }),
  });
});
