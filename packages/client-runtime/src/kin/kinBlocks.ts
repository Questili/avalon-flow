import type {
  KinBlock,
  KinBlockGroup,
  KinBlocksRecentInput,
  KinBlocksTopInput,
  KinMessage,
  KinWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import { KIN_RETRY } from "./kinAnswers.ts";
import type { kinGuardedRead } from "./kinClient.ts";

export { KIN_BLOCK_RULES, kinBlockRule, type KinBlockRule } from "./kinBlockRules.ts";

const PLACES: Readonly<Record<string, string>> = {
  owner: "the owner's own chat",
  shared: "a shared chat",
  delegated: "a delegated task",
  bills: "a bills turn",
  review: "a review turn",
  triage: "an issue triage turn",
  teammate: "a teammate's request",
  chat: "a chat",
  member: "a teammate's app",
  co_owner: "a co-owner's app",
  unknown: "an unknown place",
};

/** Where it happened, in words; an unknown kind shows as stored. */
export function kinBlockPlace(place: string): string {
  return (Object.hasOwn(PLACES, place) ? PLACES[place] : undefined) ?? place;
}

const ATTEMPTS: Readonly<Record<string, string>> = {
  turn: "a turn",
  notice: "a notice",
  relay: "a relayed message",
  unknown_tool: "an unknown tool",
  other_tool: "another built-in tool",
  shell: "a shell command",
  file_change: "a file change",
  file_read: "a file read",
  permission: "extra permissions",
  reply: "a reply",
  chat_write: "a chat write",
  chat_read: "a chat read",
  memory_write: "a memory write",
  mail_rule: "a mail rule",
};

/** What was tried: a tool or request name as stored, or a few words for the host's own kinds. */
export function kinBlockAttempt(attempted: string): string {
  return (Object.hasOwn(ATTEMPTS, attempted) ? ATTEMPTS[attempted] : undefined) ?? attempted;
}

const kinBlockTimes = (count: number) => (count === 1 ? "once" : `${count} times`);

/** "shell in a shared chat, 3 times". */
export function kinBlockGroupLine(group: Pick<KinBlockGroup, "attempted" | "place" | "count">) {
  return `${kinBlockAttempt(group.attempted)} in ${kinBlockPlace(group.place)}, ${kinBlockTimes(group.count)}`;
}

export const kinBlocksTotal = (groups: ReadonlyArray<Pick<KinBlockGroup, "count">>) =>
  groups.reduce((sum, group) => sum + group.count, 0);

/** The turn of the chat's latest agent message, which the inline hint sits under. */
export function kinLatestAgentTurn(
  messages: ReadonlyArray<Pick<KinMessage, "author" | "sourceWakeupId">>,
): KinWakeupId | null {
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message?.author._tag === "agent") return message.sourceWakeupId ?? null;
  }
  return null;
}

export const kinTurnBlockCount = (
  blocks: ReadonlyArray<Pick<KinBlock, "wakeupId">>,
  turn: string,
) => blocks.filter((block) => block.wakeupId === turn).length;

export const kinTurnBlocksHint = (count: number) =>
  count === 1 ? "1 thing was blocked in this reply" : `${count} things were blocked in this reply`;

export const KIN_BLOCK_DAYS = [1, 3, 7] as const;
export type KinBlockDays = (typeof KIN_BLOCK_DAYS)[number];

export const KIN_DEVELOPER_COPY = {
  title: "Developer",
  setting: "Developer mode",
  settingDetail:
    "On this device only: a marker in a corner counts what Avalon Flow's rules blocked, and opens a panel with each block.",
  turnOn: "Turn on developer mode",
  turnOff: "Turn off developer mode",
  marker: (count: number) =>
    count === 1 ? "1 block in the last 24 hours" : `${count} blocks in the last 24 hours`,
  hide: "Hide until reload",
  moveCorner: "Move to the next corner",
  top: "Top blocks",
  thisChat: "This chat",
  days: (days: number) => (days === 1 ? "1 day" : `${days} days`),
  daysLabel: "How far back",
  noBlocks: "Nothing was blocked in this time.",
  noChatBlocks: "Nothing was blocked in this chat in the last 7 days.",
  noTurnBlocks: "Nothing was blocked in this reply.",
  noChatOpen: "Open a chat to see the blocks of its turns.",
  thisTurn: "This reply",
  allTurns: "Whole chat",
  failed: "Couldn't read the block records.",
  retry: KIN_RETRY,
  more: "Show more",
  shown: "What they were told",
  releaseAt: (when: string) => `Scheduled to release at ${when}`,
  silent: "No refusal or delay notice to quote.",
  turn: "Turn",
  keeps:
    "Records are kept seven days and hold no message text: only the rule, what was tried, where, and who.",
  chatMatch: "Blocks recorded for this chat, including actions with no turn.",
} as const;

/** The developer panel's reads, for the owner and co-owners alone (the host checks too). */
export function makeKinBlocks<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const top = createKinRpcCommand(runtime, { label: "kin:blocks:top", tag: "kin.blocks.top" });
  const readTop = guardedRead(top);
  const recent = createKinRpcCommand(runtime, {
    label: "kin:blocks:recent",
    tag: "kin.blocks.recent",
  });
  const readRecent = guardedRead(recent);
  return {
    /** Its `permissionAtom` is whether this person may turn developer mode on at all. */
    blocksTopRead: top,
    blocksTop: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:top",
      execute: Effect.fn("KinClient.blocksTop")(function* (input: KinBlocksTopInput) {
        return yield* readTop(input);
      }),
      staleTimeMs: 60_000,
    }),
    /** The first page; `blocksRecentRead` reads each page after it. */
    blocksRecent: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:recent",
      execute: Effect.fn("KinClient.blocksRecent")(function* (input: KinBlocksRecentInput) {
        return yield* readRecent(input);
      }),
      staleTimeMs: 60_000,
    }),
    blocksRecentRead: recent,
  };
}
