import { AvalonOrgId, AvalonPersonId, AvalonSpaceRefId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { tell, untell } from "../../bell/bell.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { isOwnerLevelSql } from "../../people/AvalonAccess.ts";
import { joinedNews } from "../../people/joined.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { sqlPasses } from "../checker/keptPasses.ts";
import { checkSpaces } from "../checker/process.ts";
import { settledAs, NO_SPACES } from "../settled.ts";
import { SpaceBuilding, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { JOINED } from "../store/held.ts";
import { makersOf } from "../triggers/makers.ts";
import { readNeeds } from "../triggers/needs.ts";
import { ensureTriggerTables } from "../triggers/schema.ts";
import { watchesOf } from "../triggers/lost.ts";
import { quietUnder, quietWith } from "../waits/goingQuiet.ts";
import { withoutPromises } from "../promises/builtIn.ts";
import { keptViews } from "../views/lostViews.ts";
import { makeSpaceBuild, SpaceBuildHost, type Asker } from "./build.ts";
import { makeBuildStudio } from "./buildStudio.ts";
import { sqlDrafts } from "./drafts.ts";
import { sqlOffers } from "./goesBy.ts";
import { sqlGoingBacks } from "./goingBack.ts";
import type { TellOpened } from "./govern.ts";
import { makeJoinedChecks } from "./joinedChecks.ts";
import { listed } from "./words.ts";

const askerOf = (one: SpaceAsker): Asker => ({
  orgId: one.orgId,
  personId: one.person.personId,
  owner: one.who.owner,
  today: one.today,
  ...(one.home === undefined ? {} : { home: one.home }),
});
/** Everyone who is or was in a company, as its Spaces name them. */
export const peopleIn = Effect.fn("SpaceBuilding.people")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    name: string;
    owner: number;
    here: number;
    joined: number;
  }>`SELECT
      p.person_id AS id, p.display_name AS name, p.removed_at IS NULL AS here,
      ${sql.literal(JOINED("p"))} AS joined,
      ${sql.literal(isOwnerLevelSql("p"))} AS owner
    FROM avalon_people p WHERE p.org_id = ${orgId} ORDER BY p.display_name, p.person_id`;
  return rows.map((row) => ({ ...row, owner: row.owner === 1, here: row.here === 1 }));
});
type Building = SpaceBuilding["Service"];
type Input<Name extends keyof Building> = Parameters<Building[Name]>[1];

/** Building Spaces, for the app's own calls and for the agent's tools, over the company's records. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SpaceRecords;
    const drafts = yield* sqlDrafts;
    const goingBacks = yield* sqlGoingBacks;
    const passes = yield* sqlPasses;
    const checks = makeJoinedChecks(yield* Effect.scope);
    const people = (orgId: string) =>
      peopleIn(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const powers = Effect.fn("SpaceBuilding.powers")(
      function* (orgId: string, personId: string, needs: ReadonlyArray<string>) {
        const org = AvalonOrgId.make(orgId);
        const lead = yield* liveLead(sql, org, { prefer: CHIEF_OF_STAFF_DOMAIN });
        return {
          needs: yield* readNeeds(org, AvalonPersonId.make(personId), needs),
          agent: lead?.name,
        };
      },
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    yield* ensureTriggerTables();
    const makers = (orgId: string, space: string, parts: ReadonlyArray<string>) =>
      makersOf(orgId, space, parts).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const opened: TellOpened = Effect.fn("SpaceBuilding.opened")(
      function* ({ orgId, person, by, spaces }) {
        const about = `space-opened:${spaces.map((one) => one.space).join("+")}`;
        yield* tell({
          orgId: AvalonOrgId.make(orgId),
          personId: person,
          news: [
            {
              id: `${about}:${yield* Clock.currentTimeMillis}`,
              about,
              title: listed(spaces.map((one) => one.name)),
              line: `${by} gave you access`,
              to: { _tag: "space", space: AvalonSpaceRefId.make(spaces[0]!.space) },
            },
          ],
        });
        yield* untell({ orgId: AvalonOrgId.make(orgId), about: joinedNews(person) });
      },
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.ignore({ log: true }),
    );
    const build = makeSpaceBuild({
      people,
      opened,
      views: (orgId) => keptViews(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      watches: (orgId) => watchesOf(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      quiet: {
        with: (orgId, space) =>
          quietWith(orgId, space).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        under: (orgId, after) =>
          quietUnder(orgId, after).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      },
      makers,
      powers,
      store,
      drafts,
      goingBacks,
      offers: yield* sqlOffers,
      check: (ask, orgId) => checkSpaces(withoutPromises(ask), { passes: passes(orgId) }),
      engine: ENGINE_ID,
      checks,
    });
    const studio = makeBuildStudio({ build, store, drafts, people, checks });
    /** In the app the card comes with the pass. An agent asks for it, to put it in its chat. */
    const askOnPass = Effect.fn("SpaceBuilding.askOnPass")(function* (
      asker: Asker,
      draftId: string,
    ) {
      const { card, live } = yield* build.draft(asker, draftId);
      if (card === null && live !== true) yield* build.askToPublish(asker, draftId);
    });
    const building = SpaceBuilding.of({
      draftDiscard: Effect.fn("SpaceBuilding.draftDiscard")(
        (asker: SpaceAsker, input: Input<"draftDiscard">) =>
          build
            .discard(askerOf(asker), { space: input.draftId, rev: input.rev })
            .pipe(Effect.tap(() => studio.notify(asker.orgId, input.draftId))),
      ),
      draft: Effect.fn("SpaceBuilding.draft")((asker: SpaceAsker, input: Input<"draft">) =>
        build.draft(askerOf(asker), input.draftId),
      ),
      drafts: Effect.fn("SpaceBuilding.drafts")((asker: SpaceAsker) =>
        build.draftCards(askerOf(asker)),
      ),
      waitingMoved: (orgId) =>
        Stream.filter(Stream.merge(drafts.saved, goingBacks.moved), (one) => one === orgId),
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
        build
          .publish(askerOf(asker), input)
          .pipe(Effect.tap(() => studio.notify(asker.orgId, input.draftId))),
      ),
      people: Effect.fn("SpaceBuilding.people")((asker: SpaceAsker, input: Input<"people">) =>
        build.people(askerOf(asker), input),
      ),
      personSpaces: Effect.fn("SpaceBuilding.personSpaces")(
        (asker: SpaceAsker, input: Input<"personSpaces">) =>
          build.personSpaces(askerOf(asker), input.person),
      ),
      place: Effect.fn("SpaceBuilding.place")((asker: SpaceAsker, input: Input<"place">) =>
        build.place(askerOf(asker), input),
      ),
      setRoles: Effect.fn("SpaceBuilding.setRoles")((asker: SpaceAsker, input: Input<"setRoles">) =>
        build.setRoles(askerOf(asker), input),
      ),
      versions: Effect.fn("SpaceBuilding.versions")((asker: SpaceAsker, input: Input<"versions">) =>
        build.versions(askerOf(asker), input.space),
      ),
      restore: Effect.fn("SpaceBuilding.restore")((asker: SpaceAsker, input: Input<"restore">) =>
        build
          .restore(askerOf(asker), input)
          .pipe(Effect.tap(() => studio.notify(asker.orgId, input.space))),
      ),
      notes: Effect.fn("SpaceBuilding.notes")((asker: SpaceAsker, input: Input<"notes">) =>
        build.notes(askerOf(asker), input),
      ),
      archived: Effect.fn("SpaceBuilding.archived")((asker: SpaceAsker) =>
        build.archived(askerOf(asker)),
      ),
      archive: Effect.fn("SpaceBuilding.archive")((asker: SpaceAsker, input: Input<"archive">) =>
        build.archive(askerOf(asker), input.space, input.letGo),
      ),
      newer: Effect.fn("SpaceBuilding.newer")((asker: SpaceAsker, input: Input<"newer">) =>
        build.newer(askerOf(asker), input.space, input.onPage),
      ),
      dismissNewer: Effect.fn("SpaceBuilding.dismissNewer")(
        (asker: SpaceAsker, input: Input<"dismissNewer">) => {
          const dismiss = build.dismissNewer(askerOf(asker), input);
          if (!input.retire) return dismiss.pipe(Effect.tap(() => goingBacks.tell(asker.orgId)));
          return sql.withTransaction(dismiss).pipe(
            settledAs("Keeping the current Space failed", NO_SPACES),
            Effect.tap(() => studio.notify(asker.orgId, input.space)),
          );
        },
      ),
      takeNewer: Effect.fn("SpaceBuilding.takeNewer")(
        (asker: SpaceAsker, input: Input<"takeNewer">) => build.takeNewer(askerOf(asker), input),
      ),
      bringBack: Effect.fn("SpaceBuilding.bringBack")(
        (asker: SpaceAsker, input: Input<"bringBack">) => build.bringBack(askerOf(asker), input),
      ),
      starters: Effect.fn("SpaceBuilding.starters")((asker: SpaceAsker) =>
        studio.starters(askerOf(asker)),
      ),
      starterPage: Effect.fn("SpaceBuilding.starterPage")(
        (asker: SpaceAsker, input: Input<"starterPage">) =>
          studio.starterPage(askerOf(asker), input),
      ),
      starterAdd: Effect.fn("SpaceBuilding.starterAdd")(
        (asker: SpaceAsker, input: Input<"starterAdd">) => studio.starterAdd(askerOf(asker), input),
      ),
      studio: Effect.fn("SpaceBuilding.studio")((asker: SpaceAsker, input: Input<"studio">) =>
        studio.studio(askerOf(asker), input),
      ),
      tryPage: Effect.fn("SpaceBuilding.tryPage")((asker: SpaceAsker, input: Input<"tryPage">) =>
        studio.tryPage(askerOf(asker), input),
      ),
      tryList: Effect.fn("SpaceBuilding.tryList")((asker: SpaceAsker, input: Input<"tryList">) =>
        studio.tryList(askerOf(asker), input),
      ),
      tryAct: Effect.fn("SpaceBuilding.tryAct")((asker: SpaceAsker, input: Input<"tryAct">) =>
        studio.tryAct(askerOf(asker), input),
      ),
      tryReset: Effect.fn("SpaceBuilding.tryReset")((asker: SpaceAsker, input: Input<"tryReset">) =>
        studio.tryReset(askerOf(asker), input),
      ),
      watch: (asker, input) => studio.watch(askerOf(asker), input),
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
    });
    return Context.make(SpaceBuilding, building).pipe(Context.add(SpaceBuildHost, build));
  }),
);
