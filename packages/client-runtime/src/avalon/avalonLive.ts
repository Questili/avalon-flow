// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- Pure presence helpers and a per-line hold timer for React, outside an Effect runtime.
import {
  AvalonAgentId,
  AvalonDraft,
  avalonHasActiveWakeup,
  type AvalonChatSummary,
  type AvalonWaitingItem,
  type AvalonChatStreamEvent,
  type AvalonPresence,
  type AvalonMessage,
  type AvalonPresenceState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { avalonGerund } from "./avalonGerund.ts";

// Hub-only stream state: a lead's streaming reply and what it is doing. Never cached.

type DraftEvent = Extract<AvalonChatStreamEvent, { readonly _tag: "draft" }>;
type PresenceEvent = Extract<AvalonChatStreamEvent, { readonly _tag: "presence" }>;
type BacklogEvent = Extract<AvalonChatStreamEvent, { readonly _tag: "backlog" }>;

/** A draft as this client holds it. */
export const AvalonHeldDraft = Schema.Struct({
  /** The turn item; its message carries `clientMessageId: "reply:<draftId>"`. */
  draftId: Schema.String,
  sourceWakeupId: AvalonDraft.fields.sourceWakeupId,
  agentId: AvalonAgentId,
  text: Schema.String,
  /** When this client first saw it, for the author line and day. */
  startedAt: Schema.String,
});
export type AvalonHeldDraft = typeof AvalonHeldDraft.Type;

interface AvalonLiveState {
  readonly drafts: ReadonlyArray<AvalonHeldDraft>;
  readonly presence: ReadonlyArray<AvalonPresence>;
}

export const avalonReplyKey = (draftId: string) => `reply:${draftId}`;

const agentOf = (message: AvalonMessage) =>
  message.author._tag === "agent" ? message.author.agentId : null;

export function avalonPostedReplyWakeup(message: AvalonMessage) {
  return message.progress !== true &&
    message.author._tag === "agent" &&
    message.kind === "text" &&
    message.status === "posted" &&
    message.relay === undefined &&
    message.body.trim() !== ""
    ? message.sourceWakeupId
    : undefined;
}

export function avalonAskTurnKey(message: AvalonMessage) {
  return message.author._tag === "agent" && message.sourceWakeupId !== undefined
    ? JSON.stringify([
        message.orgId,
        message.chatId,
        message.author.agentId,
        message.author.threadId,
        message.sourceWakeupId,
      ])
    : null;
}

export function avalonWaitingAskHeld(
  item: AvalonWaitingItem,
  active: AvalonChatSummary["activeWakeups"],
): boolean {
  const turn = item.ordinaryTurnAsk;
  return (
    turn !== undefined &&
    active?.some(
      ({ agentId, wakeupId }) => agentId === turn.agentId && wakeupId === turn.wakeupId,
    ) === true
  );
}

export function avalonHeldAskCards(
  messages: ReadonlyArray<AvalonMessage>,
  presence: ReadonlyArray<AvalonPresence>,
) {
  if (presence.length === 0) return null;
  const active = new Map(
    presence.filter(avalonHasActiveWakeup).map((line) => [line.agentId, line.wakeupId]),
  );
  if (active.size === 0) return null;

  const replies = new Set<string>();
  const asks: Array<{ message: AvalonMessage; turn: string }> = [];
  for (const message of messages) {
    const { author, sourceWakeupId } = message;
    if (
      author._tag !== "agent" ||
      sourceWakeupId === undefined ||
      active.get(author.agentId) !== sourceWakeupId
    )
      continue;
    const turn = avalonAskTurnKey(message);
    if (turn === null) continue;
    if (avalonPostedReplyWakeup(message) !== undefined) replies.add(turn);
    else if (
      message.ordinaryTurnAsk === true &&
      message.status === "posted" &&
      message.widgetId !== null &&
      message.body.trim() === ""
    )
      asks.push({ message, turn });
  }
  const ids = new Set<string>();
  let readThroughSeq: number | undefined;
  for (const { message, turn } of asks) {
    if (replies.has(turn)) continue;
    readThroughSeq ??= message.seq - 1;
    ids.add(message.messageId);
  }
  return readThroughSeq === undefined ? null : { readThroughSeq, ids };
}

export function avalonLatestReadableSeq(
  messages: ReadonlyArray<AvalonMessage>,
  presence: ReadonlyArray<AvalonPresence>,
) {
  return avalonHeldAskCards(messages, presence)?.readThroughSeq ?? messages.at(-1)?.seq ?? 0;
}

/** The durable message that ends this draft: its reply id, or the same agent's text grown from it. */
function settles(message: AvalonMessage, draft: AvalonHeldDraft): boolean {
  if (message.clientMessageId !== undefined) {
    return message.clientMessageId === avalonReplyKey(draft.draftId);
  }
  return agentOf(message) === draft.agentId && message.body.startsWith(draft.text.trimEnd());
}

/** Drops drafts that a held message has made durable. */
export function settleAvalonDrafts(
  drafts: ReadonlyArray<AvalonHeldDraft>,
  messages: ReadonlyArray<AvalonMessage>,
): ReadonlyArray<AvalonHeldDraft> {
  if (drafts.length === 0) return drafts;
  const next = drafts.filter((draft) => !messages.some((message) => settles(message, draft)));
  return next.length === drafts.length ? drafts : next;
}

/**
 * One append-only delta. A delta whose offset doesn't match what's held is ignored until `end`,
 * the durable message, or the next backlog. `end` drops the draft: its message, if any, is held.
 */
export function applyAvalonDraft(
  drafts: ReadonlyArray<AvalonHeldDraft>,
  messages: ReadonlyArray<AvalonMessage>,
  event: DraftEvent,
  now: string,
): ReadonlyArray<AvalonHeldDraft> {
  const index = drafts.findIndex((draft) => draft.draftId === event.draftId);
  if (event.end !== undefined) {
    return index === -1 ? drafts : drafts.filter((_, i) => i !== index);
  }
  if (index === -1) {
    if (event.offset !== 0 || event.text.length === 0) return drafts;
    const draft: AvalonHeldDraft = {
      draftId: event.draftId,
      agentId: event.agentId,
      ...(event.sourceWakeupId === undefined ? {} : { sourceWakeupId: event.sourceWakeupId }),
      text: event.text,
      startedAt: now,
    };
    // A late delta after the durable message must not bring the bubble back.
    if (messages.some((message) => settles(message, draft))) return drafts;
    return [...drafts, draft];
  }
  const held = drafts[index]!;
  if (event.offset !== held.text.length || event.text.length === 0) return drafts;
  const next = drafts.slice();
  next[index] = { ...held, text: held.text + event.text };
  return next;
}

export function applyAvalonPresence(
  presence: ReadonlyArray<AvalonPresence>,
  event: PresenceEvent,
): ReadonlyArray<AvalonPresence> {
  const prev = presence.find((entry) => entry.agentId === event.agentId);
  const rest = presence.filter((entry) => entry.agentId !== event.agentId);
  if (event.presence === null) return rest.length === presence.length ? presence : rest;
  carryLabelHold(prev, event.presence, Date.now());
  return [...rest, event.presence];
}

/** An opening snapshot replaces live state; a checkpoint has no live snapshot. */
export function applyAvalonLiveBacklog(
  state: AvalonLiveState,
  backlog: Pick<BacklogEvent, "drafts" | "presence">,
  messages: ReadonlyArray<AvalonMessage>,
  now: string,
): AvalonLiveState {
  const startedAt = new Map(state.drafts.map((draft) => [draft.draftId, draft.startedAt]));
  const drafts =
    backlog.drafts === undefined
      ? state.drafts
      : backlog.drafts.map((draft) => ({
          ...draft,
          startedAt: startedAt.get(draft.draftId) ?? now,
        }));
  return {
    drafts: settleAvalonDrafts(drafts, messages),
    presence: backlog.presence ?? state.presence,
  };
}

// The presence line

export const AVALON_SLOW_START_AFTER_MS = 20_000;
/** The line's clock: it re-renders this often while it shows elapsed time, never faster. */
export const AVALON_PRESENCE_TICK_MS = 15_000;
const LABEL_MAX = 60;

export interface AvalonPresenceLine {
  /** What the line reads, such as "Checking memory". */
  readonly text: string;
  /** Read aloud on change; it ignores elapsed time, so ticks aren't announced. */
  readonly announcement: string;
  readonly stalled: boolean;
  /** Short form for the header subtitle. */
  readonly subtitle: string;
  /** Pulsing dots while the lead is queued or starting, a shimmer while it works. */
  readonly motion: "dots" | "shimmer" | "still";
}

// `seen` comes only from older servers; a lead's line then waits for its wake-up.
type ShownState = Exclude<AvalonPresenceState, "seen">;

const MOTION: Record<ShownState, AvalonPresenceLine["motion"]> = {
  starting: "dots",
  thinking: "shimmer",
  working: "shimmer",
  writing: "shimmer",
  paused: "still",
  deferred: "still",
  stalled: "still",
};

const clip = (label: string) =>
  label.length <= LABEL_MAX ? label : `${label.slice(0, LABEL_MAX - 1).trimEnd()}…`;

const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const DEFAULT_TEXT: Record<Exclude<ShownState, "stalled">, string> = {
  starting: "Starting…",
  thinking: "Thinking…",
  working: "Working…",
  writing: "Writing a reply…",
  paused: "Paused",
  deferred: "Waiting for budget",
};

/**
 * The one line for an agent's presence at `now`; null when there's nothing to show. The server
 * decides the state, stalls included; the client only counts the time since.
 */
export function avalonPresenceLine(
  presence: AvalonPresence | undefined,
  now: number,
): AvalonPresenceLine | null {
  if (presence === undefined || presence.state === "seen") return null;
  if (presence.state === "stalled") {
    const minutes = Math.max(2, Math.floor((now - Date.parse(presence.since)) / 60_000));
    return {
      text: `No output for ${minutes} min`,
      announcement: "No output",
      stalled: true,
      subtitle: "No output",
      motion: MOTION.stalled,
    };
  }
  const label = presence.label?.trim();
  const text = label ? clip(label) : DEFAULT_TEXT[presence.state];
  const line = {
    text,
    announcement: text,
    stalled: false,
    subtitle: text,
    motion: MOTION[presence.state],
  };
  if (presence.state !== "starting") return line;
  const waited = now - Date.parse(presence.startedAt);
  return waited >= AVALON_SLOW_START_AFTER_MS
    ? { ...line, text: `${label ? clip(label) : "Starting"} · ${elapsed(waited)}` }
    : line;
}

/** When the run being shown started, while the agent is busy on it; the line then shows a timer. */
export function avalonPresenceTimerStart(presence: AvalonPresence | undefined): string | null {
  switch (presence?.state) {
    case "thinking":
    case "working":
    case "writing":
      return presence.startedAt;
    default:
      return null;
  }
}

/** Whether the line reads differently as time passes, so it needs the clock. */
export function avalonPresenceNeedsClock(presence: AvalonPresence | undefined): boolean {
  return presence?.state === "stalled" || presence?.state === "starting";
}

// Stop on the working line

/** A run's Stop on its line: none, a plain one from the first second, or the stalled run's. */
export type AvalonPresenceStop = "none" | "offer" | "urgent";

/**
 * Who may stop an agent's run in this chat: in a direct chat, the person who owns its lead
 * (unless it is retired), or whose message started the turn. In a group or task chat, the host's
 * word (`canStopAgents`: any active member who can read the chat); before it is read, or from an
 * older host, an owner or co-owner or the turn's starter. The host decides.
 */
export function avalonMayStopAgent(input: {
  readonly canInterrupt: boolean;
  readonly direct: boolean;
  readonly ownedAgentId: string | null;
  readonly retired: boolean;
  readonly ownerLevel: boolean;
  readonly personId?: string | null;
  readonly groupAllows?: boolean | undefined;
}): (agentId: string, presence?: AvalonPresence) => boolean {
  if (!input.canInterrupt || input.retired) return () => false;
  if (!input.direct && input.groupAllows !== undefined) {
    const allows = input.groupAllows;
    return () => allows;
  }
  return (agentId, presence) =>
    (input.personId != null && presence?.startedByPersonId === input.personId) ||
    (input.direct
      ? input.ownedAgentId !== null && agentId === input.ownedAgentId
      : input.ownerLevel);
}

function avalonPresenceStop(
  presence: AvalonPresence | undefined,
  mayStop: (agentId: string, presence?: AvalonPresence) => boolean,
): AvalonPresenceStop {
  if (presence === undefined || presence.wakeupId === null || !mayStop(presence.agentId, presence))
    return "none";
  switch (presence.state) {
    case "starting":
    case "thinking":
    case "working":
    case "writing":
      return "offer";
    case "stalled":
      return "urgent";
    default:
      return "none";
  }
}

/** Minimum time a non-"Thinking" label stays readable before a following "Thinking" replaces it. */
export const AVALON_LABEL_HOLD_MS = 1_500;

export interface AvalonHeldLabel {
  readonly wakeupId: AvalonPresence["wakeupId"];
  readonly since: string;
  readonly line: AvalonPresenceLine;
  readonly until: number;
}

export interface AvalonLabelHoldSnapshot {
  readonly entries: ReadonlyMap<string, AvalonHeldLabel>;
  readonly expired: WeakSet<AvalonPresence>;
}

export interface AvalonLabelHold {
  /** Updates per-line holds from `presence` and arms or cancels at most one timer per line. */
  sync(presence: ReadonlyArray<AvalonPresence>): void;
  /** Immutable snapshot for `avalonWorkingLines` and `useSyncExternalStore`. */
  snapshot(): AvalonLabelHoldSnapshot;
  /** Subscribes to hold expirations. */
  subscribe(listener: () => void): () => void;
  /** Cancels all pending timers and clears held state. */
  dispose(): void;
}

// Carries a brief tool label across fast tool-to-Thinking bursts that coalesce before React commits.
const carriedHolds = new WeakMap<AvalonPresence, AvalonHeldLabel>();

function isThinkingPresence(entry: AvalonPresence): boolean {
  if (entry.state !== "thinking") return false;
  const label = entry.label?.trim();
  return label === undefined || label === "" || label === "Thinking" || label === "Thinking…";
}

function isHoldablePresence(entry: AvalonPresence): boolean {
  return entry.state === "working" || entry.state === "writing" || entry.state === "starting";
}

function carryLabelHold(prev: AvalonPresence | undefined, next: AvalonPresence, now: number): void {
  if (isHoldablePresence(next)) {
    const line = avalonPresenceLine(next, now);
    if (line === null) return;
    const prevHold = prev === undefined ? undefined : carriedHolds.get(prev);
    const same =
      prevHold !== undefined &&
      prevHold.wakeupId === next.wakeupId &&
      prevHold.since === next.since &&
      prevHold.line.text === line.text;
    carriedHolds.set(
      next,
      same
        ? prevHold
        : { wakeupId: next.wakeupId, since: next.since, line, until: now + AVALON_LABEL_HOLD_MS },
    );
    return;
  }
  if (isThinkingPresence(next) && prev !== undefined) {
    const prevHold = carriedHolds.get(prev);
    if (prevHold !== undefined && prevHold.wakeupId === next.wakeupId && now < prevHold.until) {
      carriedHolds.set(next, prevHold);
    }
  }
}

/**
 * Per-chat hold controller for `avalonWorkingLines`: keeps at most one `setTimeout` per working line
 * so brief tool labels stay readable for `AVALON_LABEL_HOLD_MS` before "Thinking" replaces them.
 */
export function createAvalonLabelHold(): AvalonLabelHold {
  const entries = new Map<string, AvalonHeldLabel>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const holding = new Set<string>();
  const latest = new Map<string, AvalonPresence>();
  const expired = new WeakSet<AvalonPresence>();
  const listeners = new Set<() => void>();
  let current: AvalonLabelHoldSnapshot = { entries: new Map(), expired };

  const notifyAll = () => {
    for (const listener of listeners) listener();
  };

  const cancel = (agentId: string) => {
    const timer = timers.get(agentId);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(agentId);
    }
  };

  const arm = (agentId: string, until: number, now: number) => {
    cancel(agentId);
    const wait = Math.max(0, until - now);
    timers.set(
      agentId,
      setTimeout(() => {
        timers.delete(agentId);
        const wasHolding = holding.delete(agentId);
        const active = latest.get(agentId);
        if (active !== undefined) expired.add(active);
        if (entries.delete(agentId)) {
          current = { entries: new Map(entries), expired };
          if (wasHolding) notifyAll();
        }
      }, wait),
    );
  };

  return {
    sync(presence) {
      const now = Date.now();
      let changed = false;
      let notify = false;
      const activeIds = new Set<string>(presence.map((entry) => entry.agentId));
      for (const agentId of new Set([
        ...entries.keys(),
        ...timers.keys(),
        ...holding,
        ...latest.keys(),
      ])) {
        if (activeIds.has(agentId)) continue;
        cancel(agentId);
        holding.delete(agentId);
        latest.delete(agentId);
        if (entries.delete(agentId)) changed = true;
      }
      for (const entry of presence) {
        const agentId = entry.agentId;
        latest.set(agentId, entry);
        const raw = avalonPresenceLine(entry, now);
        if (raw === null) {
          cancel(agentId);
          holding.delete(agentId);
          if (entries.delete(agentId)) changed = true;
          continue;
        }
        if (isHoldablePresence(entry)) {
          holding.delete(agentId);
          const carried = carriedHolds.get(entry);
          const existing = entries.get(agentId);
          const same =
            existing !== undefined &&
            existing.wakeupId === entry.wakeupId &&
            existing.since === entry.since &&
            existing.line.text === raw.text;
          if (!same) {
            const next: AvalonHeldLabel =
              carried !== undefined && carried.wakeupId === entry.wakeupId
                ? carried
                : {
                    wakeupId: entry.wakeupId,
                    since: entry.since,
                    line: raw,
                    until: now + AVALON_LABEL_HOLD_MS,
                  };
            if (now < next.until) {
              entries.set(agentId, next);
              arm(agentId, next.until, now);
              changed = true;
            } else {
              cancel(agentId);
              if (entries.delete(agentId)) changed = true;
            }
          }
          continue;
        }
        if (isThinkingPresence(entry)) {
          const carried = expired.has(entry) ? undefined : carriedHolds.get(entry);
          const existing = entries.get(agentId);
          const candidate =
            carried !== undefined && carried.wakeupId === entry.wakeupId
              ? carried
              : existing !== undefined && existing.wakeupId === entry.wakeupId
                ? existing
                : undefined;
          if (candidate !== undefined && now < candidate.until) {
            holding.add(agentId);
            if (existing !== candidate) {
              entries.set(agentId, candidate);
              arm(agentId, candidate.until, now);
              changed = true;
            } else if (!timers.has(agentId)) {
              arm(agentId, candidate.until, now);
            }
          } else {
            cancel(agentId);
            const wasHolding = holding.delete(agentId);
            const hadCarried = carriedHolds.has(entry) && !expired.has(entry);
            expired.add(entry);
            if (entries.delete(agentId) || hadCarried) {
              changed = true;
              if (wasHolding || hadCarried) notify = true;
            }
          }
          continue;
        }
        cancel(agentId);
        holding.delete(agentId);
        if (entries.delete(agentId)) changed = true;
      }
      if (changed) {
        current = { entries: new Map(entries), expired };
        if (notify) notifyAll();
      }
    },
    snapshot() {
      return current;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      holding.clear();
      latest.clear();
      if (entries.size > 0) {
        entries.clear();
        current = { entries: new Map(), expired };
      }
    },
  };
}

function heldLineFor(
  entry: AvalonPresence,
  raw: AvalonPresenceLine,
  held: AvalonLabelHoldSnapshot | undefined,
): AvalonPresenceLine {
  if (held === undefined || !isThinkingPresence(entry) || held.expired.has(entry)) return raw;
  const kept = held.entries.get(entry.agentId) ?? carriedHolds.get(entry);
  if (kept === undefined || kept.wakeupId !== entry.wakeupId) return raw;
  return kept.line;
}

export interface AvalonWorkingLine {
  readonly presence: AvalonPresence;
  readonly line: AvalonPresenceLine;
  readonly stop: AvalonPresenceStop;
}

/**
 * The chat's working lines, one per agent with something to show, in the order their runs
 * started, so a label change never reorders them.
 */
export function avalonWorkingLines(
  presence: ReadonlyArray<AvalonPresence>,
  now: number,
  mayStop: (agentId: string, presence?: AvalonPresence) => boolean,
  held?: AvalonLabelHoldSnapshot,
): ReadonlyArray<AvalonWorkingLine> {
  const rows = presence.flatMap((entry): Array<AvalonWorkingLine> => {
    const raw = avalonPresenceLine(entry, now);
    if (raw === null) return [];
    return [
      {
        presence: entry,
        line: heldLineFor(entry, raw, held),
        stop: avalonPresenceStop(entry, mayStop),
      },
    ];
  });
  // Hermes has no Array#toSorted; `rows` is this call's own array.
  return rows.sort(
    (a, b) =>
      a.presence.startedAt.localeCompare(b.presence.startedAt) ||
      a.presence.agentId.localeCompare(b.presence.agentId),
  );
}

/** Where a Stop the person asked for stands, per wake-up; a new run starts idle. */
/** `finished`: the host found nothing of this run left to stop. */
export type AvalonStopState = "idle" | "stopping" | "failed" | "finished";

export interface AvalonStopTarget {
  readonly agentId: string;
  readonly wakeupId: NonNullable<AvalonPresence["wakeupId"]>;
}

// T3's thread composer gives up on a Stop after this long: STOP_PENDING_MAX_MS in its web-only ComposerPrimaryActions.tsx, not exported.
export const AVALON_STOP_PENDING_MAX_MS = 10_000;

/** Whether a Stop pressed at `pressedAt` still counts as pending at `now`; after that it can be pressed again. */
export const avalonStopPending = (pressedAt: number, now: number): boolean =>
  now < pressedAt + AVALON_STOP_PENDING_MAX_MS;

/**
 * The stops as the composer reads them at `now`: one stopping since its last press (`pressedAt`)
 * past the limit is idle again. `ends`: when the next pending one runs out, null when none will.
 */
export function avalonStopsNow(
  stops: ReadonlyMap<string, AvalonStopState>,
  pressedAt: ReadonlyMap<string, number>,
  now: number,
): { readonly stops: ReadonlyMap<string, AvalonStopState>; readonly ends: number | null } {
  let ends: number | null = null;
  let given: Map<string, AvalonStopState> | null = null;
  for (const [wakeupId, state] of stops) {
    const at = pressedAt.get(wakeupId);
    if (state !== "stopping" || at === undefined) continue;
    if (avalonStopPending(at, now)) {
      const end = at + AVALON_STOP_PENDING_MAX_MS;
      if (ends === null || end < ends) ends = end;
    } else {
      given ??= new Map(stops);
      given.set(wakeupId, "idle");
    }
  }
  return { stops: given ?? stops, ends };
}

/** After this person sends here, the Send spot stays Send this long: a double tap never stops the run it started. */
export const AVALON_SEND_HOLD_MS = 600;

/**
 * The composer's button: Stop while an agent here works that this person may stop and the box is
 * empty, Send otherwise and within the hold after their own send (`sentAt`, `now`: `avalonNowMs`).
 * `targets`: runs not yet stopping, in start order; `stopping` when none is left; `several` while
 * more than one run here can be stopped, stopping or not, so a tap asks which.
 */
export function avalonComposerAction(input: {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
  readonly hasContent: boolean;
  readonly stops: ReadonlyMap<string, AvalonStopState>;
  readonly sentAt: number | null;
  readonly now: number;
}):
  | { readonly kind: "send" }
  | {
      readonly kind: "stop";
      readonly targets: ReadonlyArray<AvalonStopTarget>;
      readonly stopping: boolean;
      readonly several: boolean;
    } {
  if (input.hasContent) return { kind: "send" };
  if (input.sentAt !== null && input.now < input.sentAt + AVALON_SEND_HOLD_MS)
    return { kind: "send" };
  const stop = avalonComposerStopTargets(input);
  return stop === null ? { kind: "send" } : { kind: "stop", ...stop };
}

/**
 * What the composer's Stop can end, whatever is typed: null when no run here is one this person
 * may stop. Read apart from `avalonComposerAction` so Stop can stay beside Send while they type.
 */
export function avalonComposerStopTargets(input: {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
  readonly stops: ReadonlyMap<string, AvalonStopState>;
}): {
  readonly targets: ReadonlyArray<AvalonStopTarget>;
  readonly stopping: boolean;
  readonly several: boolean;
} | null {
  const stoppable = input.presence
    .flatMap((entry): Array<AvalonStopTarget & { readonly startedAt: string }> =>
      entry.wakeupId !== null && avalonPresenceStop(entry, input.mayStop) !== "none"
        ? [{ agentId: entry.agentId, wakeupId: entry.wakeupId, startedAt: entry.startedAt }]
        : [],
    )
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.agentId.localeCompare(b.agentId));
  if (stoppable.length === 0) return null;
  const targets = stoppable
    .filter((entry) => input.stops.get(entry.wakeupId) !== "stopping")
    .map(({ agentId, wakeupId }) => ({ agentId, wakeupId }));
  return { targets, stopping: targets.length === 0, several: stoppable.length > 1 };
}

// The work trail: what each agent is doing, said as plain "-ing" words.

const TOOL_PREFIX = /^(?:mcp__[^_]+(?:_[^_]+)*__|(?:avalon|kin)_)/u;

/**
 * A tool or step label as the work trail says it: "check_email" or "Check email" reads
 * "Checking email…", "update_task" "Updating task…". A label that doesn't start with a verb
 * keeps its words; the ellipsis says it is still going.
 */
export function avalonWorkGerund(label: string): string {
  const words = label
    .trim()
    .replace(TOOL_PREFIX, "")
    .replace(/[_-]+/gu, " ")
    .replace(/[.…]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (words === "") return DEFAULT_TEXT.working;
  const [first = "", ...rest] = words.split(" ");
  const doing = avalonGerund(first);
  const said = doing ?? `${first.charAt(0).toUpperCase()}${first.slice(1)}`;
  const text = clip([said, ...rest].join(" "));
  return text.endsWith("…") ? text : `${text}…`;
}

/** One agent's line in the work trail: its label as "-ing" words while it works, else its line. */
export function avalonWorkTrailText(presence: AvalonPresence, now: number): string | null {
  const line = avalonPresenceLine(presence, now);
  if (line === null) return null;
  const label = presence.label?.trim();
  if (line.stalled || label === undefined || label === "") return line.text;
  switch (presence.state) {
    case "starting":
    case "thinking":
    case "working":
    case "writing":
      return avalonWorkGerund(label);
    default:
      return line.text;
  }
}
