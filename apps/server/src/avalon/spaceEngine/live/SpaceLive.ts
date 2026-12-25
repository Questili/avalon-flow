import {
  AvalonChatError,
  type AvalonEngineLiveEvent,
  type AvalonEngineLiveSubscribeInput,
  type AvalonEngineSightChangeInput,
  type AvalonEngineSightChangeResult,
  type AvalonEngineSightInput,
  type AvalonEngineSightResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { readOnlyStream } from "../../readRpcs.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { makeLiveCursorCodec } from "./cursor.ts";
import { previewSightChange, readRecordSight } from "./sight.ts";
import { makeBurstCache, makeLiveStream } from "./stream.ts";
import { NOT_LOADED, sayOf, settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

/** Live page subscriptions (E4), and record sight / pre-change sight-loss checks (E14). */
export class SpaceLive extends Context.Service<
  SpaceLive,
  {
    readonly live: (
      people: People,
      input: AvalonEngineLiveSubscribeInput,
      /** Each time a Space that isn't live yet, or a change to one that is, is saved or dropped. */
      drafts?: Stream.Stream<unknown>,
    ) => Stream.Stream<AvalonEngineLiveEvent, AvalonChatError>;
    readonly sight: (
      people: People,
      input: AvalonEngineSightInput,
    ) => Answer<AvalonEngineSightResult>;
    readonly sightChange: (
      people: People,
      input: AvalonEngineSightChangeInput,
    ) => Answer<AvalonEngineSightChangeResult>;
  }
>()("t3/avalon/spaceEngine/live/SpaceLive") {}

const settled = settledAs("Space live operation failed");

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const codec = makeLiveCursorCodec();
  const burstCache = makeBurstCache();

  const live = (
    people: People,
    input: AvalonEngineLiveSubscribeInput,
    drafts: Stream.Stream<unknown> = Stream.empty,
  ) =>
    readOnlyStream(
      makeLiveStream({
        resolveAsker: engine.asker(people, input.orgId),
        input,
        drafts,
        codec,
        burstCache,
        onError: (error) => sayOf(error, NOT_LOADED),
      }).pipe(Stream.provideService(SqlClient.SqlClient, sql)),
    );

  const sight = Effect.fn("SpaceLive.sight")(
    function* (people: People, input: AvalonEngineSightInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* readRecordSight(asker, input.record);
    },
    NodeSqliteClient.readOnly,
    settled,
    withSql,
  );

  const sightChange = Effect.fn("SpaceLive.sightChange")(
    function* (people: People, input: AvalonEngineSightChangeInput) {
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
