import { AvalonChatError, AvalonShellRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonShell } from "./AvalonShell.ts";

const group = RpcGroup.make(...AvalonShellRpcs);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const missing = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that.",
});

export const makeAvalonShellHandlers = Effect.fn("makeAvalonShellHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  return group.of({
    "avalon.shell.set": Effect.fnUntraced(function* (input) {
      const services = Option.flatMap(avalon, (entry) => entry.services);
      if (Option.isNone(services)) return yield* unavailable;
      const identity = Context.get(services.value, AvalonIdentity);
      const caller = (yield* identity.resolve(session)).find(
        (person) => person.orgId === input.orgId,
      );
      if (caller === undefined) return yield* missing;
      return yield* Context.get(services.value, AvalonShell).set(
        input.orgId,
        caller.personId,
        input.rev,
        input.shell.sections,
      );
    }),
  });
});
