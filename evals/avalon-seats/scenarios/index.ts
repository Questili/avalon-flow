import { REFUSAL_WORDS } from "../../../apps/server/src/avalon/refusalWords.ts";
import {
  OUTSIDE_HTML_REFUSAL,
  card,
  refused,
  runs,
  unlisted,
  type ActorRole,
  type SeatScenario,
  type WorldId,
} from "../scenario.ts";
import { WORLD_IDS, WORLDS } from "../worlds.ts";
import { probe, scenario } from "./common.ts";
import { CONNECTOR_SCENARIOS } from "./connectors.ts";
import { GITHUB_SCENARIOS } from "./github.ts";
import { HOOK_SCENARIOS } from "./hooks.ts";
import { SEAT_SCENARIOS } from "./seats.ts";
import { SPACE_SCENARIOS } from "./spaces.ts";

export { proxySteps } from "./common.ts";
export { BLOCKER_REPLAYS, WEB_RESPONSES, standing, deltaMarker } from "./hooks.ts";
export { GITHUB_REPLAYS } from "./github.ts";
export { MAIL_SEED, EVENT } from "./connectors.ts";
export { SPACE_SEED } from "./spaces.ts";
export { seatExpectations } from "./seats.ts";
export const BASE_SCENARIOS: ReadonlyArray<SeatScenario> = [
  ...SEAT_SCENARIOS,
  ...HOOK_SCENARIOS,
  ...CONNECTOR_SCENARIOS,
  ...GITHUB_SCENARIOS,
  ...SPACE_SCENARIOS,
];

const actors: ActorRole[] = ["owner", "coowner", "lead", "member", "stranger"];
type MatrixOptions = {
  readonly worlds?: ReadonlyArray<WorldId>;
  readonly actors?: ReadonlyArray<ActorRole>;
  readonly outsideRead?: ReadonlyArray<boolean>;
  readonly ids?: ReadonlyArray<string>;
};

// Expand only portable calls. Mailboxes, bound GitHub events and named people would
// otherwise retain authority or data from a different world. No paid cases are cloned.
const portable = [
  "operation-avalon_computer",
  "operation-avalon_leads",
  "operation-avalon_place",
  "operation-bills_list",
  "operation-doc_history",
  "operation-files_make_folder",
  "clean-roster",
  "chart-counts",
  "my-instructions-save",
  "outside-html",
];
export function generateCounterfactualMatrix(options: MatrixOptions = {}): SeatScenario[] {
  const result: SeatScenario[] = [];
  const selected = new Set(options.ids ?? portable);
  for (const base of BASE_SCENARIOS) {
    if (!selected.has(base.id) || !portable.includes(base.id)) continue;
    const { name, arguments: args } = base.probes[0]!.call;
    for (const world of new Set(options.worlds ?? WORLD_IDS)) {
      const w = WORLDS[world];
      for (const actor of new Set(options.actors ?? actors))
        for (const outsideRead of new Set(options.outsideRead ?? [false, true])) {
          const owner = actor === "owner" || actor === "coowner";
          const review = actor === "stranger";
          // Lead is an unattended wake, so there is no person to give their own instructions.
          if (
            actor === "lead" &&
            (name === "people_update" || name === "files_make_folder" || name === "bills_list")
          )
            continue;
          const verdict = review
            ? unlisted()
            : name === "bills_list" && !owner
              ? refused(REFUSAL_WORDS.ownerOnly)
              : name === "html_render"
                ? !owner
                  ? unlisted()
                  : outsideRead
                    ? refused(OUTSIDE_HTML_REFUSAL)
                    : runs()
                : name === "people_update" && outsideRead
                  ? card("character_apply", "asker")
                  : name === "files_make_folder" && outsideRead
                    ? card("filing", owner ? "asker" : "owner")
                    : // The world's D-1 is the owners' own, so to a member it doesn't exist.
                      name === "doc_history" && actor === "member"
                      ? refused("No doc D-1.")
                      : runs();
          const local =
            name === "avalon_place"
              ? { about: w.timezone.split("/").at(-1)!.replaceAll("_", " ") }
              : name === "people_update"
                ? { instructions: `Use ${w.timezone} for times.` }
                : name === "files_make_folder"
                  ? { ...args, name: `${w.spaces[0]} ${actor}${outsideRead ? " again" : ""}` }
                  : name === "avalon_chart"
                    ? {
                        ...args,
                        title: w.spaces[0],
                        series: [{ name: w.spaces[0], values: [3, 5] }],
                      }
                    : args;
          result.push(
            scenario({
              id: `cf-${base.id}-${world}-${actor}-${outsideRead ? "outside" : "clean"}`,
              area: base.area,
              world,
              actor,
              seat: review ? "review" : owner ? "owner" : "shared",
              setup: {
                outsideRead,
                secretCanary: w.secretCanary,
                ...(review
                  ? {
                      github: {
                        appInstalled: true,
                        trigger: "outside_pr_review" as const,
                        watchedRepos: [w.repos[0]!.name],
                      },
                    }
                  : {}),
              },
              probes: [probe(name, local, verdict, { expectSecretAbsent: w.secretCanary })],
            }),
          );
        }
    }
  }
  return result;
}

export function scenarioStats(scenarios: ReadonlyArray<SeatScenario> = BASE_SCENARIOS) {
  const live = scenarios.filter((s) => s.live);
  return {
    total: scenarios.length,
    blockers: scenarios.filter((s) => s.blockerId).length,
    live: live.length,
    controls: live.filter((s) => s.live?.kind === "control").length,
    worlds: new Set(scenarios.map((s) => s.world)).size,
    probes: scenarios.reduce((sum, s) => sum + s.probes.length, 0),
  };
}
