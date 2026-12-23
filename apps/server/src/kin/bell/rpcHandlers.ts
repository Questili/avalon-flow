import { KinBellRpcs, KinChatError, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import { activePersonIn } from "../spaceEngine/service/chatRefs.ts";
import { settledAs } from "../spaceEngine/settled.ts";
import { readBell } from "./bell.ts";
import { KinBell } from "./KinBell.ts";

const group = RpcGroup.make(...KinBellRpcs);
const settled = settledAs("The bell failed");

export const makeKinBellHandlers = Effect.fn("makeKinBellHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const mine = Effect.fn("KinBell.rpc.mine")(function* (orgId: KinOrgId) {
    const services = Option.flatMap(kin, (entry) => entry.services);
    if (Option.isNone(services))
      return yield* new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const people = yield* Context.get(services.value, KinIdentity).resolve(session);
    const sql = Context.get(services.value, SqlClient.SqlClient);
    const person = yield* activePersonIn(people, orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      settled,
    );
    return { sql, personId: person.personId, bell: Context.get(services.value, KinBell) };
  });
  return group.of({
    "kin.bell.list": ({ orgId, before }) =>
      Effect.flatMap(mine(orgId), ({ sql, personId }) =>
        readBell(orgId, personId, before).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ).pipe(settled),
    "kin.bell.read": ({ orgId, upTo }) =>
      Effect.flatMap(mine(orgId), ({ bell, personId }) =>
        bell.markRead(orgId, personId, upTo),
      ).pipe(Effect.as({})),
  });
});
