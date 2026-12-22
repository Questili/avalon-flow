import * as Layer from "effect/Layer";

import * as SpaceBuilding from "../service/SpaceBuilding.ts";
import { SpaceBuildHost } from "./build.ts";

/** Building Spaces for the app's calls, with the same drafts handed to the agent's tools. */
export const layer = Layer.effect(SpaceBuildHost, SpaceBuilding.SpaceBuilding).pipe(
  Layer.provideMerge(SpaceBuilding.layer),
);
