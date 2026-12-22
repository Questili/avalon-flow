import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeSpaceBuild, type SpaceBuild } from "../build/build.ts";
import { memoryDrafts } from "../build/drafts.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { checkSpaces } from "../checker/process.ts";
import { SpaceRecords } from "./SpaceRecords.ts";

/** Drafts, checks and publishing over the host's own records. */
export class SpaceBuilding extends Context.Service<SpaceBuilding, SpaceBuild>()(
  "t3/kin/spaceEngine/service/SpaceBuilding",
) {}

export const layer = Layer.effect(
  SpaceBuilding,
  Effect.map(SpaceRecords, (store) =>
    makeSpaceBuild({
      store,
      // Drafts last until a restart; `sqlDrafts` takes over once its table is in a migration.
      drafts: memoryDrafts(),
      check: (ask) => checkSpaces(ask),
      engine: ENGINE_ID,
    }),
  ),
);
