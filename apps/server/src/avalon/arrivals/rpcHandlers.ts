import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonMailRuleRpcs } from "@t3tools/contracts/avalonMailRules";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonMailRules } from "./AvalonMailRules.ts";

const group = RpcGroup.make(...AvalonMailRuleRpcs);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});

export const makeAvalonMailRuleHandlers = Effect.fn("makeAvalonMailRuleHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (host) => host.services);
  const call = Effect.fn("AvalonMailRules.rpc")(function* <A>(
    run: (
      rules: AvalonMailRules["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, AvalonChatError>,
  ) {
    if (Option.isNone(services)) return yield* disabled;
    const people = yield* Context.get(services.value, AvalonIdentity).resolve(session);
    return yield* run(Context.get(services.value, AvalonMailRules), people);
  });
  return group.of({
    "avalon.mailRules.create": (input) =>
      call((rules, people) => rules.createFromTap(people, input)),
    "avalon.mailRules.pause": (input) => call((rules, people) => rules.pause(people, input)),
    "avalon.mailRules.setLimit": (input) => call((rules, people) => rules.setLimit(people, input)),
    "avalon.mailRules.update": (input) => call((rules, people) => rules.update(people, input)),
    "avalon.mailRules.resume": (input) => call((rules, people) => rules.resume(people, input)),
    "avalon.mailRules.remove": (input) => call((rules, people) => rules.remove(people, input)),
    "avalon.mailRules.list": (input) => call((rules, people) => rules.list(people, input)),
    "avalon.mailRules.history": (input) => call((rules, people) => rules.history(people, input)),
    "avalon.mailRules.preview": (input) => call((rules, people) => rules.preview(people, input)),
    "avalon.mailRules.runNow": (input) => call((rules, people) => rules.runNow(people, input)),
  });
});
