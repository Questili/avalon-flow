import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import {
  AvalonCompanySettingsRpcs,
  type AvalonCompanySettingsRead,
} from "@t3tools/contracts/avalonCompanySettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as CompanySettings from "./AvalonCompanySettings.ts";

const group = RpcGroup.make(...AvalonCompanySettingsRpcs);
const isChatError = Schema.is(AvalonChatError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

export const makeAvalonCompanySettingsHandlers = Effect.fn("makeAvalonCompanySettingsHandlers")(
  function* (session: AuthenticatedSession) {
    const avalon = yield* Effect.serviceOption(AvalonServer);
    const services = Option.flatMap(avalon, (entry) => entry.services);
    const call = Effect.fn("AvalonCompanySettings.rpc")(
      function* <E>(
        run: (
          settings: CompanySettings.AvalonCompanySettings["Service"],
          people: ReadonlyArray<PersonIdentity>,
        ) => Effect.Effect<AvalonCompanySettingsRead, E>,
      ) {
        if (Option.isNone(services)) return yield* unavailable;
        const identity = Context.get(services.value, AvalonIdentity);
        const settings = Context.get(services.value, CompanySettings.AvalonCompanySettings);
        return yield* run(settings, yield* identity.resolve(session)).pipe(
          Effect.provideContext(services.value),
        );
      },
      Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
    );

    return group.of({
      "avalon.companySettings.get": ({ orgId }) =>
        call((settings, people) => settings.view(people, orgId)),
      "avalon.companySettings.set": (input) =>
        call((settings, people) => settings.set(people, input)),
    });
  },
);
