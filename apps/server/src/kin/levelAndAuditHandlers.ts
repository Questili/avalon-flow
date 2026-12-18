import { KinChatError, KinLevelRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import { KinIdentity, type PersonIdentity } from "./chat/KinIdentity.ts";
import { KinServer } from "./KinServer.ts";
import { KinLevelControl } from "./levels/LevelControl.ts";

const group = RpcGroup.make(...KinLevelRpcs);
const message = "Raising a level is no longer available.";
const levelUnavailable = Effect.fail(new KinChatError({ reason: "unavailable", message }));
const levelDisabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const levelDefect = (cause: unknown) =>
  Effect.logWarning("Kin RPC defect.", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new KinChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

export const makeKinLevelAndAuditHandlers = Effect.fn("makeKinLevelAndAuditHandlers")(function* (
  session: AuthenticatedSession,
) {
  const server = yield* Effect.serviceOption(KinServer);
  const call = Effect.fn("KinLevels.rpc")(function* <A>(
    method: (
      control: KinLevelControl["Service"],
      people: ReadonlyArray<PersonIdentity>,
    ) => Effect.Effect<A, KinChatError>,
  ) {
    if (Option.isNone(server) || Option.isNone(server.value.services)) return yield* levelDisabled;
    const services = server.value.services.value;
    const people = yield* Context.get(services, KinIdentity).resolve(session);
    return yield* method(Context.get(services, KinLevelControl), people);
  }, Effect.catchDefect(levelDefect));
  return group.of({
    "kin.levels.get": (input) => call((control, people) => control.view(people, input)),
    "kin.levels.lower": (input) => call((control, people) => control.lower(people, input)),
    "kin.levels.raise": () => levelUnavailable,
  });
});
