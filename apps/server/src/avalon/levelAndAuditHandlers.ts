import { AvalonChatError, AvalonLevelRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "./chat/AvalonIdentity.ts";
import { AvalonServer } from "./AvalonServer.ts";
import { AvalonLevelControl } from "./levels/LevelControl.ts";

const group = RpcGroup.make(...AvalonLevelRpcs);
const message = "Raising a level is no longer available.";
const levelUnavailable = Effect.fail(new AvalonChatError({ reason: "unavailable", message }));
const levelDisabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const levelDefect = (cause: unknown) =>
  Effect.logWarning("Avalon RPC defect.", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

export const makeAvalonLevelAndAuditHandlers = Effect.fn("makeAvalonLevelAndAuditHandlers")(
  function* (session: AuthenticatedSession) {
    const server = yield* Effect.serviceOption(AvalonServer);
    const call = Effect.fn("AvalonLevels.rpc")(function* <A>(
      method: (
        control: AvalonLevelControl["Service"],
        people: ReadonlyArray<PersonIdentity>,
      ) => Effect.Effect<A, AvalonChatError>,
    ) {
      if (Option.isNone(server) || Option.isNone(server.value.services))
        return yield* levelDisabled;
      const services = server.value.services.value;
      const people = yield* Context.get(services, AvalonIdentity).resolve(session);
      return yield* method(Context.get(services, AvalonLevelControl), people);
    }, Effect.catchDefect(levelDefect));
    return group.of({
      "avalon.levels.get": (input) => call((control, people) => control.view(people, input)),
      "avalon.levels.lower": (input) => call((control, people) => control.lower(people, input)),
      "avalon.levels.raise": () => levelUnavailable,
    });
  },
);
