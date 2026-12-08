import type { KinPresence } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import type { AsyncResult } from "effect/reactivity";
import { mFallback, msg, type M } from "gt-i18n";

import { kinPresenceLine, type KinStopState } from "./kinLive.ts";

/** One agent in a group's Stop dialog: its run, what it is doing, and how a Stop of it stands. */
export interface KinStopDialogRow {
  readonly agentId: string;
  readonly wakeupId: NonNullable<KinPresence["wakeupId"]>;
  /** What the chat's working line says it is doing; null when nothing is known. */
  readonly doing: string | null;
  readonly stop: KinStopState;
}

/** What the dialog lists: the runs it opened on that still work, so a finished one leaves. */
export type KinStopDialogView =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly row: KinStopDialogRow }
  | {
      readonly kind: "several";
      readonly rows: ReadonlyArray<KinStopDialogRow>;
      /** The runs Stop all ends; null while fewer than two are left to stop. */
      readonly stopAll: ReadonlyArray<KinStopDialogRow["wakeupId"]> | null;
    };

/**
 * The dialog's list at `now`. `asked` holds the wake-ups the person could stop when it opened;
 * one that starts later is not added under their pointer.
 */
export function kinStopDialogView(input: {
  readonly presence: ReadonlyArray<KinPresence>;
  readonly asked: ReadonlyArray<string>;
  readonly stops: ReadonlyMap<string, KinStopState>;
  readonly now: number;
}): KinStopDialogView {
  const rows = input.presence
    .flatMap((entry): Array<KinStopDialogRow & { readonly startedAt: string }> => {
      const { wakeupId } = entry;
      if (wakeupId === null || !input.asked.includes(wakeupId)) return [];
      const line = kinPresenceLine(entry, input.now);
      if (line === null) return [];
      return [
        {
          agentId: entry.agentId,
          wakeupId,
          doing: line.text,
          stop: input.stops.get(wakeupId) ?? "idle",
          startedAt: entry.startedAt,
        },
      ];
    })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.agentId.localeCompare(b.agentId))
    .map(({ startedAt: _, ...row }) => row);
  const [only] = rows;
  if (only === undefined) return { kind: "none" };
  if (rows.length === 1) return { kind: "one", row: only };
  const open = rows.filter((row) => row.stop !== "stopping").map((row) => row.wakeupId);
  return { kind: "several", rows, stopAll: open.length > 1 ? open : null };
}

/**
 * A card's options as this viewer may use them: where the host says they may not stop agents in
 * this chat, an option that stops one is left out and `stopNote` says who can.
 */
export function kinCardStopOptions<O extends { readonly stopsAgent: boolean }>(
  options: ReadonlyArray<O>,
  canStopAgents: boolean | undefined,
): { readonly options: ReadonlyArray<O>; readonly stopNote: boolean } {
  if (canStopAgents !== false || !options.some((option) => option.stopsAgent))
    return { options, stopNote: false };
  return { options: options.filter((option) => !option.stopsAgent), stopNote: true };
}

/** The host's answer that this person may not stop it, with its own sentence. */
export interface KinStopRefused {
  readonly refused: string;
}

/** A Stop's result as a refusal (`not_allowed`, with the host's sentence), or null if not one. */
export function kinStopRefusal(
  result: AsyncResult.AsyncResult<unknown, unknown>,
): KinStopRefused | null {
  if (result._tag !== "Failure") return null;
  const error: unknown = Cause.squash(result.cause);
  if (typeof error !== "object" || error === null) return null;
  const { reason, message } = error as { readonly reason?: unknown; readonly message?: unknown };
  return reason === "not_allowed" && typeof message === "string" && message.length > 0
    ? { refused: message }
    : null;
}

/**
 * What a Stop's answer means here: a refusal in a group is said by its Stop dialog, never as a
 * failed Stop; elsewhere (a direct chat, or a chat not read yet) it stays a failed Stop.
 */
export function kinStopOutcome(
  outcome: boolean | KinStopRefused,
  direct: boolean | undefined,
): "sent" | "failed" | "refused" {
  if (typeof outcome === "boolean") return outcome ? "sent" : "failed";
  return direct === false ? "refused" : "failed";
}

/** The group Stop dialog's words, for web and phone alike. */
export function kinStopDialogCopy(resolve: M = mFallback) {
  return {
    title: resolve(msg("Stop agents in this chat?")),
    titleOne: (name: string) => resolve(msg`Stop ${{ name }}?`),
    line: resolve(
      msg(
        "This only stops agents that are working in this chat. It doesn't affect people here or their messages.",
      ),
    ),
    listLabel: resolve(msg("Agents working in this chat")),
    stop: resolve(msg({ context: "button, stops one agent" })`Stop`),
    stopAgent: (name: string) => resolve(msg`Stop ${{ name }}`),
    stopAll: resolve(msg({ context: "button, stops every agent working in the chat" })`Stop all`),
    stopping: resolve(msg("Stopping…")),
    nothingWasRunning: resolve(msg("Nothing was running")),
    noneLeft: resolve(msg("Nothing is running in this chat now.")),
    cancel: resolve(
      msg({ context: "button, closes the dialog without stopping anything" })`Cancel`,
    ),
    close: resolve(msg({ context: "button, closes the dialog" })`Close`),
    failedOne: (name: string) => resolve(msg`Couldn't stop ${{ name }}.`),
    failedSome: resolve(msg("Couldn't stop them.")),
    refusedHere: resolve(msg("Only an owner here or whoever manages this group can stop agents.")),
    cardStopOnly: resolve(msg("Only an owner here or whoever manages this group can stop it.")),
  };
}

export type KinStopDialogCopy = ReturnType<typeof kinStopDialogCopy>;
