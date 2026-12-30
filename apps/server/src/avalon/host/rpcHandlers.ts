import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonHostRpcs } from "@t3tools/contracts/avalonHostCare";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as UsageService from "../../usage/UsageService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonHostCare } from "./AvalonHostCare.ts";
import * as CacheDaily from "./cacheDaily.ts";

const group = RpcGroup.make(...AvalonHostRpcs);
const isAvalonError = Schema.is(AvalonChatError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new AvalonChatError({ reason: "not_found", message: "No such org here." });

/**
 * Thin transport: the session's person in that org, then one `AvalonHostCare` call. Who may call
 * each method is `AVALON_RPC_ACCESS` (owner level), checked before this runs.
 */
export const makeAvalonHostHandlers = Effect.fn("makeAvalonHostHandlers")(function* (
  session: AuthenticatedSession,
  usage: UsageService.UsageService["Service"] | undefined,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const run = Effect.fn("AvalonHostCare.rpc")(
    function* <A, E>(
      orgId: AvalonOrgId,
      method: (care: AvalonHostCare["Service"], personId: AvalonPersonId) => Effect.Effect<A, E>,
    ) {
      const services = Option.flatMap(avalon, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      const people = yield* Context.get(services.value, AvalonIdentity).resolve(session);
      const viewer = people.find((one) => one.orgId === orgId);
      if (viewer === undefined) return yield* notFound;
      return yield* method(Context.get(services.value, AvalonHostCare), viewer.personId);
    },
    Effect.mapError((error) => (isAvalonError(error) ? error : unavailable)),
  );
  const services = Option.flatMap(avalon, (k) => k.services);
  const daily = Option.isNone(services)
    ? undefined
    : {
        orgId: Context.get(services.value, AvalonIdentity).owner.orgId,
        sql: Context.get(services.value, SqlClient.SqlClient),
      };
  return group.of({
    "avalon.host.cacheDaily": (input) =>
      daily === undefined || usage === undefined
        ? Effect.fail(unavailable)
        : CacheDaily.AvalonCacheDaily.pipe(
            Effect.flatMap((cache) => cache.day({ ...input, orgId: daily.orgId })),
            Effect.provide(CacheDaily.layer),
            Effect.provideService(SqlClient.SqlClient, daily.sql),
            Effect.provideService(UsageService.UsageService, usage),
            Effect.mapError(() => unavailable),
          ),
    "avalon.host.status": (input) =>
      run(input.orgId, (care, personId) => care.status(input.orgId, personId)),
    "avalon.host.statusList": (input) => run(input.orgId, (care) => care.statusList(input.orgId)),
    "avalon.host.freeSpace": (input) => run(input.orgId, (care) => care.freeSpace(input.orgId)),
    "avalon.host.backUpNow": (input) => run(input.orgId, (care) => care.backUpNow(input.orgId)),
    "avalon.host.retry": (input) => run(input.orgId, (care) => care.retry(input.orgId)),
    "avalon.host.restartHandled": (input) =>
      run(input.orgId, (care) => care.restartHandled(input.orgId, input.episode)),
  });
});
