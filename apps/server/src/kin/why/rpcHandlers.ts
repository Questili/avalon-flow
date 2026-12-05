import { KinChatError, KinWhyRpcs, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { readHealth } from "./health.ts";
import { KinServer, type Services } from "../KinServer.ts";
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
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const run = Effect.fn("KinWhy.rpc")(
    function* <A, E, R extends Services>(orgId: KinOrgId, read: Effect.Effect<A, E, R>) {
      const services = Option.flatMap(kin, (value) => value.services);
      if (Option.isNone(services)) return yield* unavailable;
      const identity = Context.get(services.value, KinIdentity);
      if (
        identity.owner.orgId !== orgId ||
        !(yield* identity.resolve(session)).some((person) => person.orgId === orgId)
      )
        return yield* notFound;
      return yield* read.pipe(Effect.provideContext(services.value));
    },
    Effect.mapError((error) => (isKinError(error) ? error : unavailable)),
  );
  return group.of({
    "kin.why.health": (input) =>
      run(
        input.orgId,
        Effect.gen(function* () {
          const current = Option.isNone(settings)
            ? undefined
            : yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => undefined));
          return yield* readHealth(input, current);
        }),
      ),
    "kin.why.push": (input) => run(input.orgId, KinWhy.read(input, "push")),
    "kin.why.held": (input) => run(input.orgId, KinWhy.read(input, "held")),
    "kin.why.chat": (input) => run(input.orgId, KinWhy.read(input, "chat")),
    "kin.why.turns": (input) => run(input.orgId, KinWhy.read(input, "turns")),
    "kin.why.triggers": (input) => run(input.orgId, KinWhy.read(input, "triggers")),
  });
});
