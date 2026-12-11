import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect, useState } from "react";

import { KIN_MILESTONE_BEAT_MS } from "../kinMilestones.ts";

export interface KinMilestoneBeatState {
  readonly reached: boolean;
  readonly identity: string | number | null;
  readonly beatId: number;
  readonly doneId: number;
}

/** Initial state: never beats on mount, even when the milestone is already reached. */
export function kinMilestoneBeatInit(
  reached: boolean,
  identity: string | number | null = null,
): KinMilestoneBeatState {
  return { reached, identity, beatId: 0, doneId: 0 };
}

/**
 * Pure transition step for a milestone beat:
 * - Switching `identity` resets without beating (opening an already-won record never celebrates).
 * - Moving `reached` from `false` to `true` on the same identity starts a new beat.
 * - Moving `reached` back to `false` cancels any active beat.
 */
export function kinMilestoneBeatNext(
  state: KinMilestoneBeatState,
  reached: boolean,
  identity: string | number | null = null,
): KinMilestoneBeatState {
  if (identity !== state.identity) {
    return { reached, identity, beatId: state.beatId, doneId: state.beatId };
  }
  if (reached === state.reached) return state;
  if (reached) {
    return { reached: true, identity, beatId: state.beatId + 1, doneId: state.doneId };
  }
  return { reached: false, identity, beatId: state.beatId, doneId: state.beatId };
}

/** Marks a beat id finished once its bounded timer fires. */
export function kinMilestoneBeatFinish(
  state: KinMilestoneBeatState,
  beatId: number,
): KinMilestoneBeatState {
  if (state.doneId >= beatId) return state;
  return { ...state, doneId: beatId };
}

/** Whether a celebration beat is currently active. */
export function kinMilestoneBeatActive(state: KinMilestoneBeatState): boolean {
  return state.reached && state.beatId > state.doneId;
}

/**
 * Detects a live transition into a completed milestone (`reached: false -> true` for the same
 * `key`) and holds `true` for `durationMs` via `scheduleKinBounded(..., { maxRuns: 1 })`.
 * Opening a view that is already in a completed state never triggers a beat.
 */
export function useKinMilestoneBeat(
  reached: boolean,
  options?: {
    readonly durationMs?: number;
    readonly key?: string | number | null;
  },
): boolean {
  const durationMs = options?.durationMs ?? KIN_MILESTONE_BEAT_MS;
  const identity = options?.key ?? null;
  const [state, setState] = useState(() => kinMilestoneBeatInit(reached, identity));
  const next = kinMilestoneBeatNext(state, reached, identity);
  if (next !== state) setState(next);

  const active = kinMilestoneBeatActive(next);
  const { beatId } = next;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounded timer ends the celebration beat after durationMs
  useEffect(() => {
    if (!active) return;
    return scheduleKinBounded({ delayMs: durationMs, maxRuns: 1 }, () => {
      setState((current) => kinMilestoneBeatFinish(current, beatId));
    });
  }, [active, beatId, durationMs]);

  return active;
}
