import type { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineLiveEvent,
  AvalonEngineLiveSubscribeInput,
} from "@t3tools/contracts/avalonEngineLive";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { readOnlyStream } from "../../readRpcs.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { makeLiveCursorCodec } from "./cursor.ts";
import { makeBurstCache, makeLiveStream } from "./stream.ts";
import { NOT_LOADED, sayOf } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;

/** Live page subscriptions (E4). */
export class SpaceLive extends Context.Service<
  SpaceLive,
  {
    readonly live: (
      people: People,
      input: AvalonEngineLiveSubscribeInput,
      /** Each time a Space that isn't live yet, or a change to one that is, is saved or dropped. */
      drafts?: Stream.Stream<unknown>,
    ) => Stream.Stream<AvalonEngineLiveEvent, AvalonChatError>;
  }
>()("t3/avalon/spaceEngine/live/SpaceLive") {}

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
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

  return SpaceLive.of({ live });
});

export const layer = Layer.effect(SpaceLive, make);
