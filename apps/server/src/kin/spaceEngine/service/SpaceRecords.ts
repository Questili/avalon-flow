import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { SpaceStore } from "../types.ts";
import { makeMemoryStore } from "./memoryStore.ts";

/** Where every company's Space records live on this host. */
export class SpaceRecords extends Context.Service<SpaceRecords, SpaceStore>()(
  "t3/kin/spaceEngine/service/SpaceRecords",
) {}

/** The one place the host chooses its store. In memory, so nothing outlives a restart yet. */
export const layer = Layer.effect(
  SpaceRecords,
  Effect.map(Clock.Clock, (clock) =>
    makeMemoryStore({
      sources: [],
      today: () => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(clock.currentTimeMillisUnsafe())),
      now: () => clock.currentTimeMillisUnsafe(),
    }),
  ),
);
