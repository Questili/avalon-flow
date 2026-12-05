import { KinChatError, KinWhyRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import * as KinWhy from "./KinWhy.ts";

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
    function* (input: KinWhy.WhyFilter, section: KinWhy.WhySection) {
      const services = Option.flatMap(kin, (value) => value.services);
      if (Option.isNone(services)) return yield* unavailable;
      const identity = Context.get(services.value, KinIdentity);
      if (
        identity.owner.orgId !== input.orgId ||
        !(yield* identity.resolve(session)).some((person) => person.orgId === input.orgId)
      )
        return yield* notFound;
      return yield* KinWhy.read(input, section).pipe(
        Effect.provideService(
          SqlClient.SqlClient,
          Context.get(services.value, SqlClient.SqlClient),
        ),
      );
    },
    Effect.mapError((error) => (isKinError(error) ? error : unavailable)),
  );
  return group.of({
    "kin.why.push": (input) => run(input, "push"),
    "kin.why.held": (input) => run(input, "held"),
    "kin.why.chat": (input) => run(input, "chat"),
    "kin.why.turns": (input) => run(input, "turns"),
    "kin.why.triggers": (input) => run(input, "triggers"),
  });
});
