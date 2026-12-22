import {
  AvalonTaskCardState,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonChatWorkingResult,
  type AvalonMessage,
  type AvalonPresence,
  type AvalonWakeupId,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { avalonPlainText } from "./avalonChatFeed.ts";
import { avalonPresenceLine } from "./avalonLive.ts";

/** Where a row in "Working now" leads: the chat's end, a card in it, or another chat. */
export type AvalonWorkingOpen =
  | { readonly kind: "end" }
  | { readonly kind: "message"; readonly messageId: string }
  | { readonly kind: "chat"; readonly chatId: AvalonChatId };

/** One thing working for the chat on screen. */
export interface AvalonWorkingItem {
  readonly key: string;
  readonly kind: "agent" | "handoff" | "worker";
  /** The pebble's agent; null for a worker. */
  readonly agentId: AvalonAgentId | null;
  readonly name: string;
  /** What it is doing, in a few words; null when nothing more is known. */
  readonly doing: string | null;
  readonly state: string;
  /** Paused, waiting for budget, silent or not started: the pill shows a warning, not a spinner. */
  readonly held: boolean;
  /** When it started, for the elapsed time; null when unknown. */
  readonly since: string | null;
  /** The wake-up a stop ends; null where nothing can stop it. */
  readonly wakeupId: AvalonWakeupId | null;
  readonly open: AvalonWorkingOpen | null;
}

const isTaskState = Schema.is(AvalonTaskCardState);

const PRESENCE_STATE: Record<
  Exclude<AvalonPresence["state"], "seen" | "stalled">,
  { readonly state: string; readonly held: boolean }
> = {
  starting: { state: "Starting", held: false },
  thinking: { state: "Working", held: false },
  working: { state: "Working", held: false },
  writing: { state: "Working", held: false },
  paused: { state: "Paused", held: true },
  deferred: { state: "Waiting for budget", held: true },
};

export const AVALON_WORKING_COPY = {
  title: "Working now",
  agentFallback: "An agent",
  worker: "Worker",
  waitingToStart: "Waiting to start",
  openHint: "Shows what is working for this chat",
  stop: "Stop",
  stopping: "Stopping…",
  stopFailed: "Couldn't stop it.",
  alreadyDone: "It had already finished.",
  stopTitle: (name: string) => `Stop ${name}?`,
  stopMessage: "It stops where it is. Anything it already did stays.",
} as const;

/**
 * What is working for one chat: its agents' turns here, agents its messages were handed to, and
 * the workers its task cards track. Agents come first, then hand-offs, then workers.
 */
export function avalonChatWorkingItems(input: {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly widgets: ReadonlyArray<AvalonWidget>;
  readonly messages: ReadonlyArray<AvalonMessage>;
  readonly handoffs: AvalonChatWorkingResult["handoffs"];
  /** Chats the live chat list says are working. */
  readonly workingChats: ReadonlyArray<string>;
  readonly agentNames: ReadonlyMap<string, string>;
  readonly now: number;
}): ReadonlyArray<AvalonWorkingItem> {
  const name = (agentId: string) =>
    input.agentNames.get(agentId)?.trim() || AVALON_WORKING_COPY.agentFallback;
  const agents = input.presence.flatMap((presence): ReadonlyArray<AvalonWorkingItem> => {
    if (presence.state === "seen") return [];
    const label = presence.label?.trim() || null;
    const update = newestUpdate(input.messages, presence.wakeupId);
    const shown =
      presence.state === "stalled"
        ? { state: avalonPresenceLine(presence, input.now)?.text ?? "No output", held: true }
        : PRESENCE_STATE[presence.state];
    return [
      {
        key: `agent:${presence.agentId}`,
        kind: "agent",
        agentId: presence.agentId,
        name: name(presence.agentId),
        doing: update ?? (presence.state === "stalled" ? null : label),
        ...shown,
        since: presence.startedAt,
        wakeupId: presence.wakeupId,
        open: { kind: "end" },
      },
    ];
  });
  // A turn's line ends before its wake-up is marked done, so a read made then still says running.
  const ended = (handoff: AvalonChatWorkingResult["handoffs"][number]) =>
    handoff.state === "running" &&
    handoff.chatId !== null &&
    !input.workingChats.includes(handoff.chatId);
  const handoffs = input.handoffs.flatMap((handoff): ReadonlyArray<AvalonWorkingItem> =>
    ended(handoff)
      ? []
      : [
          {
            key: `handoff:${handoff.agentId}:${handoff.wakeupId ?? handoff.since}`,
            kind: "handoff",
            agentId: handoff.agentId,
            name: name(handoff.agentId),
            doing: handoff.asked.trim() || null,
            state: handoff.state === "running" ? "Working" : AVALON_WORKING_COPY.waitingToStart,
            held: handoff.state === "queued",
            since: handoff.since,
            wakeupId: handoff.wakeupId,
            open: handoff.chatId === null ? null : { kind: "chat", chatId: handoff.chatId },
          },
        ],
  );
  const created = new Map(input.messages.map((message) => [message.messageId, message.createdAt]));
  const workers = input.widgets.flatMap((widget): ReadonlyArray<AvalonWorkingItem> => {
    if (widget.type !== "task" || widget.closedAt !== null) return [];
    if (!isTaskState(widget.state) || widget.state.status !== "working") return [];
    return [
      {
        key: `worker:${widget.widgetId}`,
        kind: "worker",
        agentId: null,
        name: AVALON_WORKING_COPY.worker,
        doing: widget.state.title.trim() || null,
        state: "Working",
        held: false,
        since: created.get(widget.messageId) ?? null,
        // Avalon has no stop for a delegated task.
        wakeupId: null,
        open: { kind: "message", messageId: widget.messageId },
      },
    ];
  });
  return [...agents, ...handoffs, ...workers];
}

// The line's label is the host's fixed words; the turn's own progress update says more.
function newestUpdate(messages: ReadonlyArray<AvalonMessage>, wakeupId: AvalonWakeupId | null) {
  if (wakeupId === null) return null;
  const update = messages.findLast(
    (message) =>
      message.progress === true &&
      message.sourceWakeupId === wakeupId &&
      message.status === "posted" &&
      message.body.trim() !== "",
  );
  return update === undefined ? null : avalonPlainText(update.body) || null;
}

/** Changes when a hand-off may have started or ended, so the screen reads `avalon.chat.working` again. */
export function avalonWorkingRereadKey(input: {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly workingChats: ReadonlyArray<string>;
}): string {
  const turns = input.presence.map((presence) => `${presence.agentId}:${presence.wakeupId}`);
  return [...turns.sort(), "|", ...[...input.workingChats].sort()].join(",");
}
