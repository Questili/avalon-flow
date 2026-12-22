import type {
  AvalonAgentId,
  AvalonChatWorkingResult,
  AvalonMessage,
  AvalonPresence,
  AvalonWidget,
} from "@t3tools/contracts";

import { avalonChatWorkingItems, type AvalonWorkingItem } from "../avalonChatWorking.ts";
import {
  avalonComposerStopTargets,
  avalonWorkTrailText,
  type AvalonStopState,
  type AvalonStopTarget,
} from "../avalonLive.ts";

/** One step of the work trail: who, what they are doing in plain "-ing" words, and since when. */
export interface AvalonWorkTrailStep {
  readonly key: string;
  readonly kind: AvalonWorkingItem["kind"];
  readonly agentId: AvalonAgentId | null;
  readonly name: string;
  /** "Checking email…", "Updating tasks…", "Waiting to start". */
  readonly text: string;
  /** What it was asked, or the task's title, under the line; null when the line says it all. */
  readonly detail: string | null;
  /** Paused, waiting for budget, silent or not started. */
  readonly held: boolean;
  readonly since: string | null;
  /** Where its Stop stands; null when this person can't stop it here. */
  readonly stop: AvalonStopState | null;
}

export interface AvalonWorkTrail {
  readonly steps: ReadonlyArray<AvalonWorkTrailStep>;
  /** When the earliest step still moving started, for one elapsed timer; null when none moves. */
  readonly startedAt: string | null;
  readonly elapsedMs: number | null;
  /** What Stop can end, whatever is typed: the composer keeps Stop beside Send while any is left. */
  readonly stoppable: {
    readonly targets: ReadonlyArray<AvalonStopTarget>;
    readonly stopping: boolean;
    readonly several: boolean;
  } | null;
}

const EMPTY_TRAIL: AvalonWorkTrail = {
  steps: [],
  startedAt: null,
  elapsedMs: null,
  stoppable: null,
};

/**
 * Presence, hand-offs, working task cards and progress updates as one plain-English trail. An
 * agent's own progress update says more than its tool label, so it wins; the label reads as
 * "-ing" words otherwise.
 */
export function avalonWorkTrail(input: {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly widgets: ReadonlyArray<AvalonWidget>;
  readonly messages: ReadonlyArray<AvalonMessage>;
  readonly handoffs: AvalonChatWorkingResult["handoffs"];
  readonly workingChats: ReadonlyArray<string>;
  readonly agentNames: ReadonlyMap<string, string>;
  readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
  readonly stops: ReadonlyMap<string, AvalonStopState>;
  readonly now: number;
}): AvalonWorkTrail {
  const items = avalonChatWorkingItems(input);
  if (items.length === 0) return EMPTY_TRAIL;
  const byAgent = new Map(input.presence.map((presence) => [presence.agentId, presence]));
  const stoppable = avalonComposerStopTargets(input);
  const canStop = new Set(
    input.presence.flatMap((presence) =>
      presence.wakeupId !== null && input.mayStop(presence.agentId, presence)
        ? [presence.wakeupId]
        : [],
    ),
  );
  const steps = items.map((item): AvalonWorkTrailStep => {
    const presence = item.agentId === null ? undefined : byAgent.get(item.agentId);
    const label = presence?.label?.trim() || null;
    const text =
      item.kind === "agent" && presence !== undefined
        ? item.doing !== null && item.doing !== label
          ? item.doing
          : (avalonWorkTrailText(presence, input.now) ?? item.state)
        : item.held
          ? item.state
          : `${item.state}…`;
    return {
      key: item.key,
      kind: item.kind,
      agentId: item.agentId,
      name: item.name,
      text,
      detail: item.kind === "agent" ? null : item.doing,
      held: item.held,
      since: item.since,
      stop:
        item.kind === "agent" && item.wakeupId !== null && canStop.has(item.wakeupId)
          ? (input.stops.get(item.wakeupId) ?? "idle")
          : null,
    };
  });
  const moving = steps
    .filter((step) => !step.held && step.since !== null)
    .map((step) => step.since!)
    .sort();
  const startedAt = moving[0] ?? null;
  const started = startedAt === null ? Number.NaN : Date.parse(startedAt);
  return {
    steps,
    startedAt,
    elapsedMs: Number.isNaN(started) ? null : Math.max(0, input.now - started),
    stoppable,
  };
}

/** "2:05": the trail's one timer, in minutes and seconds. */
export function avalonWorkTrailElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The chat's work trail at `now` (the app's own clock: a 15 s tick on the line, a second clock
 * only on the timer it draws), so the trail never repaints faster than its words change.
 */
export function useAvalonChatWorkTrail(
  input: Parameters<typeof avalonWorkTrail>[0],
): AvalonWorkTrail {
  return avalonWorkTrail(input);
}
