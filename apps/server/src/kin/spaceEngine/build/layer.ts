import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ENGINE_ID } from "../checker/engineId.ts";
import { checkSpaces } from "../checker/process.ts";
import { SpaceBuilding, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { makeSpaceBuild, SpaceBuildHost, type Asker } from "./build.ts";
import { memoryDrafts } from "./drafts.ts";

const askerOf = (one: SpaceAsker): Asker => ({
  orgId: one.orgId,
  personId: one.person.personId,
  owner: one.who.owner,
  ...(one.home === undefined ? {} : { home: one.home }),
});
type Building = SpaceBuilding["Service"];
type Input<Name extends keyof Building> = Parameters<Building[Name]>[1];

/** Building Spaces, for the app's own calls and for the agent's tools, over the company's records. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const build = makeSpaceBuild({
      store: yield* SpaceRecords,
      drafts: memoryDrafts(),
      check: checkSpaces,
      engine: ENGINE_ID,
    });
    const building = SpaceBuilding.of({
      draftSave: Effect.fn("SpaceBuilding.draftSave")(
        (asker: SpaceAsker, input: Input<"draftSave">) => build.draftSave(askerOf(asker), input),
      ),
      draft: Effect.fn("SpaceBuilding.draft")((asker: SpaceAsker, input: Input<"draft">) =>
        build.draft(askerOf(asker), input.draftId),
      ),
      draftPage: Effect.fn("SpaceBuilding.draftPage")(
        (asker: SpaceAsker, input: Input<"draftPage">) => build.draftPage(askerOf(asker), input),
      ),
      check: (asker, input) => build.check(askerOf(asker), input.draftId),
      publish: Effect.fn("SpaceBuilding.publish")((asker: SpaceAsker, input: Input<"publish">) =>
        build.publish(askerOf(asker), input),
      ),
    });
    return Context.make(SpaceBuilding, building).pipe(Context.add(SpaceBuildHost, build));
  }),
);
