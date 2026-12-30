import { AvalonBillSenderRpcs } from "@t3tools/contracts/avalonBillSenders";
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../../AvalonServer.ts";
import { readSince } from "./billCatchUp.ts";
import * as BillSenders from "./billSenders.ts";

const group = RpcGroup.make(...AvalonBillSenderRpcs);
const isAvalonError = Schema.is(AvalonChatError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new AvalonChatError({ reason: "not_found", message: "No such org here." });

export const makeAvalonBillSenderHandlers = Effect.fn("makeAvalonBillSenderHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const run = Effect.fn("AvalonBillSenders.rpc")(
    function* <A, E>(
      orgId: AvalonOrgId,
      method: (person: PersonIdentity) => Effect.Effect<A, E, Services>,
    ) {
      const services = Option.flatMap(avalon, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      const people = yield* Context.get(services.value, AvalonIdentity).resolve(session);
      const person = people.find((one) => one.orgId === orgId);
      if (person === undefined) return yield* notFound;
      return yield* method(person).pipe(Effect.provideContext(services.value));
    },
    Effect.mapError((error) => (isAvalonError(error) ? error : unavailable)),
  );
  return group.of({
    "avalon.billSenders.list": ({ orgId }) =>
      run(orgId, (person) => BillSenders.list(orgId, person.personId)),
    "avalon.billSenders.approve": ({ orgId, address }) =>
      run(orgId, (person) => BillSenders.decide(orgId, person.personId, address, "approved")),
    "avalon.billSenders.decline": ({ orgId, address }) =>
      run(orgId, (person) => BillSenders.decide(orgId, person.personId, address, "declined")),
    "avalon.billSenders.remove": ({ orgId, address }) =>
      run(orgId, (person) => BillSenders.decide(orgId, person.personId, address, "removed")),
    "avalon.billSenders.add": ({ orgId, address }) =>
      run(orgId, (person) => BillSenders.add(orgId, person.personId, address)),
    "avalon.billSenders.readSince": ({ orgId, address, since }) =>
      run(orgId, (person) => readSince(orgId, person.personId, address, since)),
  });
});
