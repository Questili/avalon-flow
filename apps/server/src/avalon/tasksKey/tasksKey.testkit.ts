import { assert } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../auth/SessionStore.ts";
import { layerAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import { environment as chatEnvironment } from "../chat/TaskCard.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as People from "../people/AvalonPeople.ts";
import { makeSpaceBuild, SpaceBuildHost } from "../spaceEngine/build/build.ts";
import { sqlDrafts } from "../spaceEngine/build/drafts.ts";
import { peopleIn } from "../spaceEngine/build/layer.ts";
import { ENGINE_ID } from "../spaceEngine/checker/engineId.ts";
import { fullCheck } from "../spaceEngine/checker/full.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import * as Records from "../work/AvalonRecords.ts";
import * as TasksKeys from "./TasksKeys.ts";

// Invented company only: Ambermill's owner and two teammates, Zoya and Arjun.
const identities = AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(AvalonIdentityConfig, {
      orgName: "Ambermill",
      ownerHandle: "rhea",
      ownerDisplayName: "Rhea",
    }),
  ),
  Layer.provideMerge(Repository.layer),
);

const spaceBuildLayer = Layer.effectContext(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SpaceRecords.SpaceRecords;
    const drafts = yield* sqlDrafts;
    const build = makeSpaceBuild({
      people: (orgId) => peopleIn(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      store,
      drafts,
      check: (ask) =>
        Stream.make({
          _tag: "finished" as const,
          checkId: `check-${ENGINE_ID}`,
          report: fullCheck(ask),
        }),
      engine: ENGINE_ID,
    });
    return Context.make(SpaceBuildHost, build);
  }),
).pipe(Layer.provideMerge(SpaceRecords.layer));

export const layerAt = (dir: string | { readonly prefix: string }) =>
  People.layer.pipe(
    Layer.provideMerge(spaceBuildLayer),
    Layer.provideMerge(ChatService.layer),
    Layer.provideMerge(Records.layer),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(Hub.layer),
    Layer.provideMerge(identities),
    Layer.provideMerge(layerAuthTest(dir)),
    Layer.provideMerge(chatEnvironment),
  );
export const layer = layerAt({ prefix: "avalon-tasks-key-" });

/** The owner signed in on a paired device, and Zoya and Arjun on the phones their invites made. */
export const team = Effect.gen(function* () {
  const people = yield* People.AvalonPeople;
  const sessions = yield* SessionStore;
  const identity = yield* AvalonIdentity;
  const orgId = identity.owner.orgId;
  const signedIn = yield* sessions.issue({ subject: "browser" });
  yield* pairSession(signedIn.sessionId);
  const ownerApp = yield* sessions.verify(signedIn.token);
  const join = Effect.fn("test.join")(function* (displayName: string) {
    const invite = yield* people.createInvite(ownerApp, { orgId, displayName });
    const joined = yield* people.accept({ secret: invite.secret });
    return {
      personId: joined.person.personId,
      token: joined.accessToken,
      app: yield* sessions.verify(joined.accessToken),
    };
  });
  return {
    orgId,
    rhea: { personId: identity.owner.personId, app: ownerApp },
    zoya: yield* join("Zoya"),
    arjun: yield* join("Arjun"),
  };
});

export const admitted = Effect.fn("test.admitted")(function* (secret: string) {
  const holder = yield* TasksKeys.admit(secret);
  assert.isTrue(Option.isSome(holder), "the key is admitted");
  return Option.getOrThrow(holder);
});
