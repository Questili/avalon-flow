import { assert, it } from "@effect/vitest";
import { AuthSessionId, KinOrgId, KinPersonId, KinScheduledId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinServer } from "../KinServer.ts";
import { KinScheduled } from "./KinScheduled.ts";
import { makeKinScheduledHandlers } from "./rpcHandlers.ts";
import { scheduledMoved } from "./wait.ts";

const orgId = KinOrgId.make("org-a");
const actor = { _tag: "person" as const, orgId, personId: KinPersonId.make("owner-a") };

it.effect("a change made over RPC reaches the hub open Scheduled screens hear", () =>
  Effect.gen(function* () {
    const moved: Array<string> = [];
    const services = Context.make(KinIdentity, {
      resolve: () => Effect.succeed([actor]),
    } as never).pipe(
      Context.add(KinScheduled, {
        pause: (_actor: unknown, input: { readonly orgId: KinOrgId }) =>
          scheduledMoved(input.orgId),
      } as never),
      Context.add(KinRefreshObserver, {
        touch: (touched, topic) => Effect.sync(() => moved.push(`${touched}:${topic}`)),
      }),
    );
    const handlers = yield* makeKinScheduledHandlers({
      sessionId: AuthSessionId.make("owner-session"),
    } as AuthenticatedSession).pipe(
      Effect.provideService(KinServer, {
        services: Option.some(services as never),
        subscribeForViewer: Option.none(),
        taskCardUpdater: undefined as never,
      }),
    );
    yield* handlers["kin.scheduled.pause"](
      { orgId, id: KinScheduledId.make("native:sch-a") },
      undefined as never,
    ) as Effect.Effect<void, unknown>;
    assert.deepEqual(moved, [`${orgId}:scheduled`]);
  }),
);
