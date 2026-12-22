import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { checkSpaces } from "../checker/process.ts";
import { SpaceBuilding, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { makeSpaceBuild, SpaceBuildHost, type Asker } from "./build.ts";
import { sqlDrafts } from "./drafts.ts";
import { makeJoinedChecks } from "./joinedChecks.ts";

const askerOf = (one: SpaceAsker): Asker => ({
  orgId: one.orgId,
  personId: one.person.personId,
  owner: one.who.owner,
  ...(one.home === undefined ? {} : { home: one.home }),
});
/** Everyone who is or was in a company, as its Spaces name them. */
export const peopleIn = Effect.fn("SpaceBuilding.people")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; name: string; owner: number; here: number }>`SELECT
      p.person_id AS id, p.display_name AS name, p.removed_at IS NULL AS here,
      ${sql.literal(isOwnerLevelSql("p"))} AS owner
    FROM kin_people p WHERE p.org_id = ${orgId} ORDER BY p.display_name, p.person_id`;
  return rows.map((row) => ({ ...row, owner: row.owner === 1, here: row.here === 1 }));
});
type Building = SpaceBuilding["Service"];
type Input<Name extends keyof Building> = Parameters<Building[Name]>[1];

/** Building Spaces, for the app's own calls and for the agent's tools, over the company's records. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const build = makeSpaceBuild({
      people: (orgId) => peopleIn(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      store: yield* SpaceRecords,
      drafts: yield* sqlDrafts,
      check: checkSpaces,
      engine: ENGINE_ID,
      checks: makeJoinedChecks(yield* Effect.scope),
    });
    /** In the app the card comes with the pass. An agent asks for it, to put it in its chat. */
    const askOnPass = Effect.fn("SpaceBuilding.askOnPass")(function* (
      asker: Asker,
      draftId: string,
    ) {
      const { card, live } = yield* build.draft(asker, draftId);
      if (card === null && live !== true) yield* build.askToPublish(asker, draftId);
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
      drafts: Effect.fn("SpaceBuilding.drafts")((asker: SpaceAsker) =>
        build.draftCards(askerOf(asker)),
      ),
      check: (asker, input) =>
        build
          .check(askerOf(asker), input.draftId)
          .pipe(
            Stream.tap((step) =>
              step._tag === "finished" && step.report.result === "passed"
                ? askOnPass(askerOf(asker), input.draftId)
                : Effect.void,
            ),
          ),
      publish: Effect.fn("SpaceBuilding.publish")((asker: SpaceAsker, input: Input<"publish">) =>
        build.publish(askerOf(asker), input),
      ),
      people: Effect.fn("SpaceBuilding.people")((asker: SpaceAsker, input: Input<"people">) =>
        build.people(askerOf(asker), input.space),
      ),
      setRole: Effect.fn("SpaceBuilding.setRole")((asker: SpaceAsker, input: Input<"setRole">) =>
        build.setRole(askerOf(asker), input),
      ),
      versions: Effect.fn("SpaceBuilding.versions")((asker: SpaceAsker, input: Input<"versions">) =>
        build.versions(askerOf(asker), input.space),
      ),
      goBack: Effect.fn("SpaceBuilding.goBack")((asker: SpaceAsker, input: Input<"goBack">) =>
        build.goBack(askerOf(asker), input),
      ),
      notes: Effect.fn("SpaceBuilding.notes")((asker: SpaceAsker, input: Input<"notes">) =>
        build.notes(askerOf(asker), input),
      ),
      archived: Effect.fn("SpaceBuilding.archived")((asker: SpaceAsker) =>
        build.archived(askerOf(asker)),
      ),
      archive: Effect.fn("SpaceBuilding.archive")((asker: SpaceAsker, input: Input<"archive">) =>
        build.archive(askerOf(asker), input.space),
      ),
      bringBack: Effect.fn("SpaceBuilding.bringBack")(
        (asker: SpaceAsker, input: Input<"bringBack">) => build.bringBack(askerOf(asker), input),
      ),
      adjustRead: Effect.fn("SpaceBuilding.adjustRead")(
        (asker: SpaceAsker, input: Input<"adjustRead">) =>
          build.adjustRead(askerOf(asker), input.space),
      ),
      adjustPreview: Effect.fn("SpaceBuilding.adjustPreview")(
        (asker: SpaceAsker, input: Input<"adjustPreview">) =>
          build.adjustPreview(askerOf(asker), input),
      ),
      adjustApply: Effect.fn("SpaceBuilding.adjustApply")(
        (asker: SpaceAsker, input: Input<"adjustApply">) =>
          build.adjustApply(askerOf(asker), input),
      ),
      adjustUndo: Effect.fn("SpaceBuilding.adjustUndo")(
        (asker: SpaceAsker, input: Input<"adjustUndo">) => build.adjustUndo(askerOf(asker), input),
      ),
    });
    return Context.make(SpaceBuilding, building).pipe(Context.add(SpaceBuildHost, build));
  }),
);
