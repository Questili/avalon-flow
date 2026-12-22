import { AvalonBankSenderRpcs, AvalonChatError, type AvalonOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../../AvalonServer.ts";
import * as BankSenders from "./bankSenders.ts";

const group = RpcGroup.make(...AvalonBankSenderRpcs);
const isAvalonError = Schema.is(AvalonChatError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new AvalonChatError({ reason: "not_found", message: "No such org here." });

export const makeAvalonBankSenderHandlers = Effect.fn("makeAvalonBankSenderHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const run = Effect.fn("AvalonBankSenders.rpc")(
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
    "avalon.bankSenders.list": ({ orgId }) =>
      run(orgId, (person) => BankSenders.list(orgId, person.personId)),
    "avalon.bankSenders.add": ({ orgId, ...input }) =>
      run(orgId, (person) => BankSenders.add(orgId, person.personId, input)),
    "avalon.bankSenders.remove": ({ orgId, address }) =>
      run(orgId, (person) => BankSenders.remove(orgId, person.personId, address)),
    "avalon.bankSenders.approve": ({ orgId, address, accounts }) =>
      run(orgId, (person) => BankSenders.approve(orgId, person.personId, address, accounts)),
    "avalon.bankSenders.decline": ({ orgId, address }) =>
      run(orgId, (person) => BankSenders.decline(orgId, person.personId, address)),
  });
});
