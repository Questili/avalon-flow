import { KinChatError, KinScheduledRpcs, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinServer } from "../KinServer.ts";
import { KinScheduled } from "./KinScheduled.ts";

const group = RpcGroup.make(...KinScheduledRpcs);

export const makeKinScheduledHandlers = Effect.fn("makeKinScheduledHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const resolve = Effect.fn("KinScheduled.rpc.resolve")(function* (orgId: KinOrgId) {
    const services = Option.flatMap(kin, (entry) => entry.services);
    if (Option.isNone(services))
      return yield* new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const actor = (yield* Context.get(services.value, KinIdentity).resolve(session)).find(
      (person) => person.orgId === orgId,
    );
    if (actor === undefined)
      return yield* new KinChatError({
        reason: "not_found",
        message: "Avalon Flow couldn't find that scheduled item.",
      });
    return {
      actor,
      scheduled: Context.get(services.value, KinScheduled),
      refresh: Context.get(services.value, KinRefreshObserver),
    };
  });
  const call = <A>(
    orgId: KinOrgId,
    run: (
      scheduled: KinScheduled["Service"],
      actor: PersonIdentity,
    ) => Effect.Effect<A, KinChatError>,
  ) =>
    resolve(orgId).pipe(
      // The service's writes tell open Scheduled screens through Kin's own refresh hub.
      Effect.flatMap(({ scheduled, actor, refresh }) =>
        run(scheduled, actor).pipe(Effect.provideService(KinRefreshObserver, refresh)),
      ),
    );

  return group.of({
    "kin.scheduled.list": (input) =>
      call(input.orgId, (service, actor) => service.list(actor, input)),
    "kin.scheduled.get": (input) =>
      call(input.orgId, (service, actor) => service.get(actor, input)),
    "kin.scheduled.pause": (input) =>
      call(input.orgId, (service, actor) => service.pause(actor, input)),
    "kin.scheduled.resume": (input) =>
      call(input.orgId, (service, actor) => service.resume(actor, input)),
    "kin.scheduled.delete": (input) =>
      call(input.orgId, (service, actor) => service.delete(actor, input)),
    "kin.scheduled.runNow": (input) =>
      call(input.orgId, (service, actor) => service.runNow(actor, input)),
    "kin.scheduled.edit": (input) =>
      call(input.orgId, (service, actor) => service.edit(actor, input)),
  });
});
