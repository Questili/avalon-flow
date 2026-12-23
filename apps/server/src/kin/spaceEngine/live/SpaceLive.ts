import {
  KinChatError,
  type KinEngineLiveEvent,
  type KinEngineLiveSubscribeInput,
  type KinEngineSightChangeInput,
  type KinEngineSightChangeResult,
  type KinEngineSightInput,
  type KinEngineSightResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { readOnlyStream } from "../../readRpcs.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { makeLiveCursorCodec } from "./cursor.ts";
import { previewSightChange, readRecordSight } from "./sight.ts";
import { makeBurstCache, makeLiveStream } from "./stream.ts";
import { NOT_LOADED, sayOf, settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

/** Live page subscriptions (E4), and record sight / pre-change sight-loss checks (E14). */
export class SpaceLive extends Context.Service<
  SpaceLive,
  {
    readonly live: (
      people: People,
      input: KinEngineLiveSubscribeInput,
    ) => Stream.Stream<KinEngineLiveEvent, KinChatError>;
    readonly sight: (people: People, input: KinEngineSightInput) => Answer<KinEngineSightResult>;
    readonly sightChange: (
      people: People,
      input: KinEngineSightChangeInput,
    ) => Answer<KinEngineSightChangeResult>;
  }
>()("t3/kin/spaceEngine/live/SpaceLive") {}

const settled = settledAs("Space live operation failed");

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const codec = makeLiveCursorCodec();
  const burstCache = makeBurstCache();

  const live = (people: People, input: KinEngineLiveSubscribeInput) =>
    readOnlyStream(
      makeLiveStream({
        resolveAsker: engine.asker(people, input.orgId),
        input,
        codec,
        burstCache,
        onError: (error) => sayOf(error, NOT_LOADED),
      }).pipe(Stream.provideService(SqlClient.SqlClient, sql)),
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

  return SpaceLive.of({ live, sight, sightChange });
});

export const layer = Layer.effect(SpaceLive, make);
