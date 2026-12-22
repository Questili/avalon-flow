import {
  KinChatError,
  type KinEngineLiveEvent,
  type KinEngineLiveSubscribeInput,
  type KinEngineLookInput,
  type KinEngineLookResult,
  type KinEngineSightChangeInput,
  type KinEngineSightChangeResult,
  type KinEngineSightInput,
  type KinEngineSightResult,
  type KinEngineSinceLookedInput,
  type KinEngineSinceLookedResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { readOnlyStream } from "../../readRpcs.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { makeLiveCursorCodec } from "./cursor.ts";
import { ensureLooksTable, markLooked, readSinceLooked } from "./looks.ts";
import { previewSightChange, readRecordSight } from "./sight.ts";
import { makeBurstCache, makeLiveStream } from "./stream.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

/**
 * Live page subscriptions (E4), per-person "new since you last looked" (E13),
 * and record sight / pre-change sight-loss checks (E14).
 */
export class SpaceLive extends Context.Service<
  SpaceLive,
  {
    readonly live: (
      people: People,
      input: KinEngineLiveSubscribeInput,
    ) => Stream.Stream<KinEngineLiveEvent, KinChatError>;
    readonly look: (people: People, input: KinEngineLookInput) => Answer<KinEngineLookResult>;
    readonly sinceLooked: (
      people: People,
      input: KinEngineSinceLookedInput,
    ) => Answer<KinEngineSinceLookedResult>;
    readonly sight: (people: People, input: KinEngineSightInput) => Answer<KinEngineSightResult>;
    readonly sightChange: (
      people: People,
      input: KinEngineSightChangeInput,
    ) => Answer<KinEngineSightChangeResult>;
  }
>()("t3/kin/spaceEngine/live/SpaceLive") {}

const isChatError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});

const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space live operation failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const codec = makeLiveCursorCodec();
  const burstCache = makeBurstCache();

  // Create `kin_engine_looks` once at service startup so read-only RPCs never write.
  yield* ensureLooksTable().pipe(withSql);

  const live = (people: People, input: KinEngineLiveSubscribeInput) =>
    readOnlyStream(
      makeLiveStream({
        resolveAsker: engine.asker(people, input.orgId),
        input,
        codec,
        burstCache,
        onError: (error) => (isChatError(error) ? error : unavailable),
      }).pipe(Stream.provideService(SqlClient.SqlClient, sql)),
    );

  const look = Effect.fn("SpaceLive.look")(
    function* (people: People, input: KinEngineLookInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* markLooked(asker, input);
    },
    settled,
    withSql,
  );

  const sinceLooked = Effect.fn("SpaceLive.sinceLooked")(
    function* (people: People, input: KinEngineSinceLookedInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* readSinceLooked(asker, input);
    },
    NodeSqliteClient.readOnly,
    settled,
    withSql,
  );

  const sight = Effect.fn("SpaceLive.sight")(
    function* (people: People, input: KinEngineSightInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* readRecordSight(asker, input.record);
    },
    NodeSqliteClient.readOnly,
    settled,
    withSql,
  );

  const sightChange = Effect.fn("SpaceLive.sightChange")(
    function* (people: People, input: KinEngineSightChangeInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* previewSightChange(asker, input.commands);
    },
    NodeSqliteClient.readOnly,
    settled,
    withSql,
  );

  return SpaceLive.of({ live, look, sinceLooked, sight, sightChange });
});

export const layer = Layer.effect(SpaceLive, make);
