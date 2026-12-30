import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonTasksKeyRpcs } from "@t3tools/contracts/avalonTasksKey";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { CloudLink } from "../../cloud/CloudLink.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import * as TasksKeys from "./TasksKeys.ts";

const group = RpcGroup.make(...AvalonTasksKeyRpcs);
const isAvalonError = Schema.is(AvalonChatError);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

export const makeAvalonTasksKeyHandlers = Effect.fn("makeAvalonTasksKeyHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const cloud = yield* Effect.serviceOption(CloudLink);
  const run = Effect.fnUntraced(
    function* <A, R extends Services | EnvironmentAuth>(
      body: Effect.Effect<A, AvalonChatError, R>,
    ) {
      const services = Option.flatMap(avalon, (k) => k.services);
      if (Option.isNone(services) || Option.isNone(auth)) return yield* unavailable;
      const provided = body.pipe(
        Effect.provideContext(services.value),
        Effect.provideService(EnvironmentAuth, auth.value),
      );
      return yield* Option.isSome(cloud)
        ? provided.pipe(Effect.provideService(CloudLink, cloud.value))
        : provided;
    },
    Effect.mapError((e) => (isAvalonError(e) ? e : unavailable)),
  );
  return group.of({
    "avalon.tasksKeys.issue": (input) => run(TasksKeys.issue(session, input)),
    "avalon.tasksKeys.list": (input) => run(TasksKeys.list(session, input)),
    "avalon.tasksKeys.revoke": (input) => run(TasksKeys.revoke(session, input)),
  });
});
