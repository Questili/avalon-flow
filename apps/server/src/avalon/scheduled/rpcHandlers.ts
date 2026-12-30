import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonScheduledRpcs } from "@t3tools/contracts/avalonScheduled";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonScheduled } from "./AvalonScheduled.ts";

const group = RpcGroup.make(...AvalonScheduledRpcs);

export const makeAvalonScheduledHandlers = Effect.fn("makeAvalonScheduledHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const resolve = Effect.fn("AvalonScheduled.rpc.resolve")(function* (orgId: AvalonOrgId) {
    const services = Option.flatMap(avalon, (entry) => entry.services);
    if (Option.isNone(services))
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const actor = (yield* Context.get(services.value, AvalonIdentity).resolve(session)).find(
      (person) => person.orgId === orgId,
    );
    if (actor === undefined)
      return yield* new AvalonChatError({
        reason: "not_found",
        message: "Avalon Flow couldn't find that scheduled item.",
      });
    return {
      actor,
      scheduled: Context.get(services.value, AvalonScheduled),
      refresh: Context.get(services.value, AvalonRefreshObserver),
    };
  });
  const call = <A>(
    orgId: AvalonOrgId,
    run: (
      scheduled: AvalonScheduled["Service"],
      actor: PersonIdentity,
    ) => Effect.Effect<A, AvalonChatError>,
  ) =>
    resolve(orgId).pipe(
      // The service's writes tell open Scheduled screens through Avalon's own refresh hub.
      Effect.flatMap(({ scheduled, actor, refresh }) =>
        run(scheduled, actor).pipe(Effect.provideService(AvalonRefreshObserver, refresh)),
      ),
    );

  return group.of({
    "avalon.scheduled.list": (input) =>
      call(input.orgId, (service, actor) => service.list(actor, input)),
    "avalon.scheduled.get": (input) =>
      call(input.orgId, (service, actor) => service.get(actor, input)),
    "avalon.scheduled.pause": (input) =>
      call(input.orgId, (service, actor) => service.pause(actor, input)),
    "avalon.scheduled.resume": (input) =>
      call(input.orgId, (service, actor) => service.resume(actor, input)),
    "avalon.scheduled.delete": (input) =>
      call(input.orgId, (service, actor) => service.delete(actor, input)),
    "avalon.scheduled.runNow": (input) =>
      call(input.orgId, (service, actor) => service.runNow(actor, input)),
    "avalon.scheduled.edit": (input) =>
      call(input.orgId, (service, actor) => service.edit(actor, input)),
  });
});
