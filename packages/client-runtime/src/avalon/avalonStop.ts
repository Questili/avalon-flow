import type { AvalonStillRunning } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile, AvalonOrgState } from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { avalonAgentGroups } from "./avalonAgentRetire.ts";
import { AVALON_RETRY, avalonFailure } from "./avalonAnswers.ts";
import { formatAvalonDeferralTime } from "./avalonDeferralPresentation.ts";
import { AVALON_AGENTS_PAGE } from "./avalonLeadPresentation.ts";
import type { AvalonWorkReadState } from "./avalonWorkForms.ts";
import { formatConjunctionList } from "../listFormat.ts";

/** The company stop switch (`avalon.org.*`): its Settings row and the line a stopped chat shows. */
export const AVALON_STOP = {
  title: "All agents",
  running: "Agents are on.",
  stopped: "All agents are stopped.",
  loading: "Checking whether agents are on…",
  loadFailed: "Couldn't check whether agents are on.",
  stop: "Stop all agents",
  stopping: "Stopping…",
  resume: "Resume",
  resuming: "Resuming…",
  ask: {
    title: "Stop all agents?",
    detail:
      "Agents stop for everyone. Scheduled work is skipped, automatic mail reading waits, and nothing an agent prepared can be sent until you resume. Something already being sent may still go out. Your team's own messages and reminders carry on.",
    reasonLabel: "Reason (optional)",
    reasonHint: "Only owners see the reason.",
    confirm: "Stop all agents",
    cancel: "Cancel",
  },
  chat: {
    owner: "All agents are stopped. Messages wait until you resume them in Settings.",
    member:
      "All agents are stopped. Messages wait until an owner or a teammate who manages company settings resumes them.",
  },
} as const;

export const AVALON_STOP_REASON_MAX = 200;

/** One company's active agents paused on their own pages, and whether that is every one of them. */
export interface AvalonPausedAgents {
  readonly orgId?: string | undefined;
  readonly agents: ReadonlySet<string>;
  readonly every: boolean;
}

export function avalonPausedAgents(leads: ReadonlyArray<AvalonLeadProfile>): AvalonPausedAgents {
  const active = avalonAgentGroups(leads).active;
  const agents = new Set(
    active.flatMap((lead) => (lead.paused === undefined ? [] : [lead.agentId])),
  );
  return {
    orgId: leads[0]?.orgId,
    agents,
    every: active.length > 0 && agents.size === active.length,
  };
}

export type AvalonStopBusy = "stop" | "resume" | null;

/** The still-running work as the row names it: agents this viewer knows by name, then the rest. */
export interface AvalonStillRunningNames {
  readonly names: ReadonlyArray<string>;
  readonly unnamedAgents: number;
  readonly other: boolean;
}

export const AVALON_STOP_RETRY = {
  // oxlint-disable-next-line t3code/avalon-failure-words -- AVALON_RETRY translated; shown only when the host said a pause left work running
  label: msg({ context: "button, pauses every agent again after some kept running" })`Try again`,
  busy: msg("Trying again…"),
};

/**
 * "Paused, but these are still running: Ada and Ben. Try again." in the reader's language; `short`
 * drops "Try again." for a chat's line, where there is nothing to press.
 */
export function avalonStillRunningLine(
  left: AvalonStillRunningNames,
  locale: string,
  resolve: M = mSource,
  short = false,
): string {
  const items = [...left.names];
  const count = left.unnamedAgents;
  if (count > 0)
    items.push(
      resolve(
        msg`${plural({ count }, { "=1": "another agent", other: part`${{ count }} other agents` })}`,
      ),
    );
  if (left.other)
    items.push(
      resolve(msg({ context: "an item in a list of work still running" })`background work`),
    );
  const names = formatConjunctionList(items, locale, resolve);
  const total = left.names.length + left.unnamedAgents + (left.other ? 1 : 0);
  if (short)
    return resolve(
      msg`${plural({ total }, { "=1": part`Paused, but this is still running: ${{ names }}.`, other: part`Paused, but these are still running: ${{ names }}.` })}`,
    );
  return resolve(
    // oxlint-disable-next-line t3code/avalon-failure-words -- the host's own answer: pausing again can stop what is left
    msg`${plural({ total }, { "=1": part`Paused, but this is still running: ${{ names }}. Try again.`, other: part`Paused, but these are still running: ${{ names }}. Try again.` })}`,
  );
}

export type AvalonStopRowView =
  | { readonly _tag: "loading"; readonly detail: string }
  /** `retry` is null where trying again can't help, such as a refusal. */
  | { readonly _tag: "failed"; readonly detail: string; readonly retry: string | null }
  | (AvalonStopRowBase & { readonly _tag: "running" })
  | (AvalonStopRowBase & {
      readonly _tag: "stopped";
      /**
       * What still runs, from the pause state; while set, the row says so (`avalonStillRunningLine`)
       * instead of "All agents are stopped." Null once everything stopped, or from an older host.
       */
      readonly stillRunning: AvalonStillRunningNames | null;
      /** Pause again, offered beside Resume while something still runs; `trying` while it does. */
      readonly retry: { readonly busy: boolean; readonly trying: boolean } | null;
    });

interface AvalonStopRowBase {
  /** The state, then who stopped it and when; none while agents simply work. */
  readonly lines: ReadonlyArray<string>;
  readonly reason: string | null;
  /** Null for someone who may not stop or resume. */
  readonly action: {
    readonly kind: "stop" | "resume";
    readonly label: string;
    readonly busy: boolean;
  } | null;
  readonly problem: string | null;
}

const stoppedBy = (name: string | null, when: string) =>
  name === null ? `Stopped ${when}.` : `Stopped by ${name}, ${when}.`;

/** What the row says now; `timeZone` is the device's unless given. */
export function avalonStopRow(input: {
  readonly read: AvalonWorkReadState<AvalonOrgState>;
  readonly canAct: boolean;
  readonly busy: AvalonStopBusy;
  /** Why the last stop or resume didn't go through (`avalonListSend`), until the next one. */
  readonly problem: string | null;
  /** The problem is the host's answer to a pause that left work running, which the row then names. */
  readonly problemIsPartialPause?: boolean;
  readonly nameOf: (personId: string) => string | null;
  /** Each active agent is paused on its own page: none works, though the switch is off. */
  readonly everyAgentPaused?: boolean;
  /** Names the agents in the pause state's `stillRunning`; null for one this viewer can't name. */
  readonly nameOfAgent?: (agentId: string) => string | null;
  readonly timeZone?: string;
}): AvalonStopRowView {
  const { read, canAct, busy, problem } = input;
  if (read._tag === "loading") return { _tag: "loading", detail: AVALON_STOP.loading };
  if (read._tag !== "ready") {
    const failure = avalonFailure(
      read._tag === "failed" ? read.cause : null,
      AVALON_STOP.loadFailed,
    );
    return { _tag: "failed", detail: failure.text, retry: failure.retry ? AVALON_RETRY : null };
  }
  const state = read.value;
  if (!state.paused)
    return {
      _tag: "running",
      lines: input.everyAgentPaused === true ? [AVALON_AGENTS_PAGE.paused] : [],
      reason: null,
      action: canAct
        ? {
            kind: "stop",
            label: busy === "stop" ? AVALON_STOP.stopping : AVALON_STOP.stop,
            busy: busy !== null,
          }
        : null,
      problem,
    };
  const when = formatAvalonDeferralTime(DateTime.toEpochMillis(state.pausedAt), input.timeZone);
  const reason = state.reason?.trim() ?? "";
  const left = avalonStillRunningNames(state.stillRunning, input.nameOfAgent);
  return {
    _tag: "stopped",
    lines: [AVALON_STOP.stopped, stoppedBy(input.nameOf(state.pausedBy), when)],
    reason: reason === "" ? null : `Reason: ${reason}`,
    stillRunning: left,
    retry: left !== null && canAct ? { busy: busy !== null, trying: busy === "stop" } : null,
    action: canAct
      ? {
          kind: "resume",
          label: busy === "resume" ? AVALON_STOP.resuming : AVALON_STOP.resume,
          busy: busy !== null,
        }
      : null,
    // A pause's own failure is dropped where the row names what still runs; any other shows.
    problem: left !== null && input.problemIsPartialPause === true ? null : problem,
  };
}

/** What still runs, as this viewer names it; null when nothing does or the host didn't say. */
export function avalonStillRunningNames(
  left: AvalonStillRunning | undefined,
  nameOfAgent: ((agentId: string) => string | null) | undefined,
): AvalonStillRunningNames | null {
  if (left === undefined) return null;
  const names: Array<string> = [];
  let unnamedAgents = left.hiddenAgents ?? 0;
  for (const agentId of left.agents) {
    const name = nameOfAgent?.(agentId) ?? null;
    if (name === null) unnamedAgents += 1;
    else names.push(name);
  }
  if (names.length === 0 && unnamedAgents === 0 && !left.other) return null;
  return { names, unnamedAgents, other: left.other };
}

/** The pause's input: a reason only when one was typed, and never longer than the box allows. */
export const avalonStopReason = (typed: string): { readonly reason?: string } => {
  const reason = typed.trim().slice(0, AVALON_STOP_REASON_MAX);
  return reason === "" ? {} : { reason };
};

/** The stop line before a line the chat already shows, so neither hides the other. */
export const avalonStopNotice = (stopLine: string | null, other: string | null): string | null =>
  stopLine === null ? other : other === null ? stopLine : `${stopLine} ${other}`;

/** The line a chat with an agent shows while every agent is stopped; null while they work. */
export const avalonStopChatLine = (
  state: AvalonOrgState | null,
  canResume: boolean,
): string | null =>
  state?.paused === true ? (canResume ? AVALON_STOP.chat.owner : AVALON_STOP.chat.member) : null;
