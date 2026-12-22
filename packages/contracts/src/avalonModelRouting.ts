import type { ModelSelection } from "./modelSelection.ts";
import { avalonAgentDriverAllowed } from "./avalonProviders.ts";
import { DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION } from "./avalonSessionSettings.ts";

/**
 * The kinds of work an agent's turn can be. Routine lanes run often and write nothing a person
 * reads first, so they go to the host's lighter model; the rest stay on the agent's own model.
 */
const AVALON_WORK_LANES = ["routine", "background", "triage", "lead", "complex"] as const;
export type AvalonWorkLane = (typeof AVALON_WORK_LANES)[number];
export type AvalonModelTier = "routine" | "flagship";

export const avalonLaneTier = (lane: AvalonWorkLane): AvalonModelTier =>
  lane === "lead" || lane === "complex" ? "flagship" : "routine";

/**
 * The host's routine model from its setting: absent is the built-in default, `null` is each
 * agent's own model.
 */
const avalonRoutineModel = (setting: ModelSelection | null | undefined) =>
  setting === undefined ? DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION : setting;

export interface AvalonModelRouteInput {
  readonly lane: AvalonWorkLane;
  /** The agent's own model, or the host's own where no agent is involved. */
  readonly flagship: ModelSelection;
  /** The host's routine model setting, as saved (see `avalonRoutineModel`). */
  readonly routineSetting: ModelSelection | null | undefined;
  /** The provider driver behind a selection, when the host knows it. */
  readonly driverOf: (selection: ModelSelection) => string | undefined;
  readonly otherProviders: boolean;
  readonly devServer?: boolean;
  /** Why the host can't run a model right now (not listed, signed out); undefined when it can. */
  readonly problemOf?: (selection: ModelSelection) => string | undefined;
}

export interface AvalonModelRoute {
  readonly model: ModelSelection;
  readonly tier: AvalonModelTier;
  /** Why a routine lane fell back to the flagship model; absent when nothing was passed over. */
  readonly passedOver?: string;
}

/**
 * The model a lane runs on. A routine lane takes the host's routine model, even when it is the
 * flagship too, so a routine run stays apart from the agent's own session. It falls back to the
 * flagship when set to "each agent's own", on a provider agents may not use, or when it can't run
 * here now. The flagship is never swapped here; the caller's own fallbacks still apply.
 */
export function avalonRouteModel(input: AvalonModelRouteInput): AvalonModelRoute {
  const flagship = { model: input.flagship, tier: "flagship" as const };
  if (avalonLaneTier(input.lane) === "flagship") return flagship;
  const routine = avalonRoutineModel(input.routineSetting);
  if (routine === null) return flagship;
  const driver = input.driverOf(routine);
  const problem = input.problemOf?.(routine);
  if (!avalonAgentDriverAllowed(driver, input.otherProviders, input.devServer)) {
    return {
      ...flagship,
      passedOver: problem ?? `Agents may not run on ${driver ?? routine.instanceId} here.`,
    };
  }
  if (problem !== undefined) return { ...flagship, passedOver: problem };
  return { model: routine, tier: "routine" };
}
