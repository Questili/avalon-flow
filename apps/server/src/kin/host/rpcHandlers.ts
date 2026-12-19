import { KinChatError, KinHostRpcs, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as UsageService from "../../usage/UsageService.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import { KinHostCare } from "./KinHostCare.ts";
import * as QualityDaily from "./qualityDaily.ts";
import * as CacheDaily from "./cacheDaily.ts";

const group = RpcGroup.make(...KinHostRpcs);
const isKinError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new KinChatError({ reason: "not_found", message: "No such org here." });

/**
 * Thin transport: the session's person in that org, then one `KinHostCare` call. Who may call
 * each method is `KIN_RPC_ACCESS` (owner level), checked before this runs.
 */
export const makeKinHostHandlers = Effect.fn("makeKinHostHandlers")(function* (
  session: AuthenticatedSession,
  usage: UsageService.UsageService["Service"] | undefined,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const run = Effect.fn("KinHostCare.rpc")(
    function* <A, E>(
      orgId: KinOrgId,
      method: (care: KinHostCare["Service"], personId: KinPersonId) => Effect.Effect<A, E>,
    ) {
      const services = Option.flatMap(kin, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      const people = yield* Context.get(services.value, KinIdentity).resolve(session);
      const viewer = people.find((one) => one.orgId === orgId);
      if (viewer === undefined) return yield* notFound;
      return yield* method(Context.get(services.value, KinHostCare), viewer.personId);
    },
    Effect.mapError((error) => (isKinError(error) ? error : unavailable)),
  );
  const services = Option.flatMap(kin, (k) => k.services);
  const daily = Option.isNone(services)
    ? undefined
    : {
        orgId: Context.get(services.value, KinIdentity).owner.orgId,
        sql: Context.get(services.value, SqlClient.SqlClient),
      };
  return group.of({
    "kin.host.qualityDaily": (input) =>
      daily === undefined
        ? Effect.fail(unavailable)
        : QualityDaily.KinQualityDaily.pipe(
            Effect.flatMap((quality) => quality.day({ ...input, orgId: daily.orgId })),
            Effect.provide(QualityDaily.layer),
            Effect.provideService(SqlClient.SqlClient, daily.sql),
            Effect.mapError(() => unavailable),
          ),
    "kin.host.cacheDaily": (input) =>
      daily === undefined || usage === undefined
        ? Effect.fail(unavailable)
        : CacheDaily.KinCacheDaily.pipe(
            Effect.flatMap((cache) => cache.day({ ...input, orgId: daily.orgId })),
            Effect.provide(CacheDaily.layer),
            Effect.provideService(SqlClient.SqlClient, daily.sql),
            Effect.provideService(UsageService.UsageService, usage),
            Effect.mapError(() => unavailable),
          ),
    "kin.host.status": (input) =>
      run(input.orgId, (care, personId) => care.status(input.orgId, personId)),
    "kin.host.statusList": (input) => run(input.orgId, (care) => care.statusList(input.orgId)),
    "kin.host.freeSpace": (input) => run(input.orgId, (care) => care.freeSpace(input.orgId)),
    "kin.host.backUpNow": (input) => run(input.orgId, (care) => care.backUpNow(input.orgId)),
    "kin.host.retry": (input) => run(input.orgId, (care) => care.retry(input.orgId)),
    "kin.host.restartHandled": (input) =>
      run(input.orgId, (care) => care.restartHandled(input.orgId, input.episode)),
  });
});
