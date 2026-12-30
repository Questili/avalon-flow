import { AvalonBellRpcs } from "@t3tools/contracts/avalonBell";
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { activePersonIn } from "../spaceEngine/service/chatRefs.ts";
import { settledAs } from "../spaceEngine/settled.ts";
import { AvalonBell } from "./AvalonBell.ts";

const group = RpcGroup.make(...AvalonBellRpcs);
const settled = settledAs("The bell failed");

export const makeAvalonBellHandlers = Effect.fn("makeAvalonBellHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const mine = Effect.fn("AvalonBell.rpc.mine")(function* (orgId: AvalonOrgId) {
    const services = Option.flatMap(avalon, (entry) => entry.services);
    if (Option.isNone(services))
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      });
    const people = yield* Context.get(services.value, AvalonIdentity).resolve(session);
    const sql = Context.get(services.value, SqlClient.SqlClient);
    const person = yield* activePersonIn(people, orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      settled,
    );
    return { personId: person.personId, bell: Context.get(services.value, AvalonBell) };
  });
  return group.of({
    "avalon.bell.list": ({ orgId, before }) =>
      Effect.flatMap(mine(orgId), ({ bell, personId }) => bell.list(orgId, personId, before)),
    "avalon.bell.read": ({ orgId, upTo }) =>
      Effect.flatMap(mine(orgId), ({ bell, personId }) =>
        bell.markRead(orgId, personId, upTo),
      ).pipe(Effect.as({})),
  });
});
