import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonScheduledId } from "@t3tools/contracts/avalonScheduled";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonScheduled } from "./AvalonScheduled.ts";
import { makeAvalonScheduledHandlers } from "./rpcHandlers.ts";
import { scheduledMoved } from "./wait.ts";

const orgId = AvalonOrgId.make("org-a");
const actor = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("owner-a") };

it.effect("a change made over RPC reaches the hub open Scheduled screens hear", () =>
  Effect.gen(function* () {
    const moved: Array<string> = [];
    const services = Context.make(AvalonIdentity, {
      resolve: () => Effect.succeed([actor]),
    } as never).pipe(
      Context.add(AvalonScheduled, {
        pause: (_actor: unknown, input: { readonly orgId: AvalonOrgId }) =>
          scheduledMoved(input.orgId),
      } as never),
      Context.add(AvalonRefreshObserver, {
        touch: (touched, topic) => Effect.sync(() => moved.push(`${touched}:${topic}`)),
      }),
    );
    const handlers = yield* makeAvalonScheduledHandlers({
      sessionId: AuthSessionId.make("owner-session"),
    } as AuthenticatedSession).pipe(
      Effect.provideService(AvalonServer, {
        services: Option.some(services as never),
        subscribeForViewer: Option.none(),
        taskCardUpdater: undefined as never,
      }),
    );
    yield* handlers["avalon.scheduled.pause"]({
      orgId,
      id: AvalonScheduledId.make("native:sch-a"),
    }).pipe(Effect.orDie);
    assert.deepEqual(moved, [`${orgId}:scheduled`]);
  }),
);
