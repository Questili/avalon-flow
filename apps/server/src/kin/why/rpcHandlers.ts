import { KinChatError, KinWhyRpcs, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import { KinWhy } from "./KinWhy.ts";

const group = RpcGroup.make(...KinWhyRpcs);
const isKinError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new KinChatError({ reason: "not_found", message: "No such org here." });

export const makeKinWhyHandlers = Effect.fn("makeKinWhyHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const run = Effect.fn("KinWhy.rpc")(
    function* <A, E>(orgId: KinOrgId, read: (why: KinWhy["Service"]) => Effect.Effect<A, E>) {
      const services = Option.flatMap(kin, (value) => value.services);
      if (Option.isNone(services)) return yield* unavailable;
      const identity = Context.get(services.value, KinIdentity);
      if (
        identity.owner.orgId !== orgId ||
        !(yield* identity.resolve(session)).some((person) => person.orgId === orgId)
      )
        return yield* notFound;
      return yield* read(Context.get(services.value, KinWhy));
    },
    Effect.mapError((error) => (isKinError(error) ? error : unavailable)),
  );
  return group.of({
    "kin.why.health": (input) => run(input.orgId, (why) => why.health(input)),
    "kin.why.push": (input) => run(input.orgId, (why) => why.push(input)),
    "kin.why.held": (input) => run(input.orgId, (why) => why.held(input)),
    "kin.why.chat": (input) => run(input.orgId, (why) => why.chat(input)),
    "kin.why.turns": (input) => run(input.orgId, (why) => why.turns(input)),
    "kin.why.triggers": (input) => run(input.orgId, (why) => why.triggers(input)),
  });
});
