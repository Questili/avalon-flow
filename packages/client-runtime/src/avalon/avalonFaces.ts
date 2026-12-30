import type { AvalonMessage, AvalonPresence } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";

import { avalonFailedTurnNotice } from "./avalonChatFeed.ts";
import type { AvalonAvatarView } from "./avalonScreenState.ts";

// People: initials

/**
 * Two letters for a person's circle: the first and last words' first letters, one for a single
 * word. Never empty: a name with no letter or digit gives its first character, no name gives "?".
 */
export function avalonInitials(name: string | null | undefined): string {
  const words = (name ?? "")
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== "");
  const lead = (word: string) => {
    const found = /[\p{L}\p{N}]\p{M}*/u.exec(word);
    return found === null ? null : found[0].toLocaleUpperCase();
  };
  const letters = words.flatMap((word) => {
    const letter = lead(word);
    return letter === null ? [] : [letter];
  });
  const [first] = letters;
  if (first === undefined) return Array.from(words[0] ?? "")[0] ?? "?";
  // Han, Kana and Hangul names read as one block: their first character alone is the convention.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(first))
    return first;
  const last = letters.length > 1 ? letters[letters.length - 1] : undefined;
  return last === undefined ? first : `${first}${last}`;
}

/**
 * The letters' size in a circle of `size`: two letters take 40% of it, one glyph (a single
 * initial, a Han or Hangul character) half, so it doesn't sit cramped in the middle.
 */
export function avalonInitialsFontSize(initials: string, size: number): number {
  const single = /^\P{M}\p{M}*$/u.test(initials);
  return single ? Math.max(8, Math.round(size * 0.5)) : Math.max(7, Math.round(size * 0.4));
}

/**
 * The fills an initials circle takes, white letters on each. All clear 4.5:1 against white, so
 * the letters read the same on a light or a dark page.
 */
export const AVALON_INITIALS_TONES = [
  "#1d4ed8",
  "#047857",
  "#b45309",
  "#be123c",
  "#0e7490",
  "#6d28d9",
  "#a21caf",
  "#475569",
] as const;

/** A person's fill, from their stable id (an avatar seed), so a rename keeps the colour. */
export function avalonInitialsTone(id: string): (typeof AVALON_INITIALS_TONES)[number] {
  // FNV-1a over UTF-16 units: the same number on web and phone.
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVALON_INITIALS_TONES[hash % AVALON_INITIALS_TONES.length]!;
}

const BLOBATAR_INK_FLOOR = 0.93;
const BLOBATAR_DARK_LIFT_TONE = 0.5;

/**
 * Blobatar's ink swatch (tone >= 0.93) sits near black and vanishes on dark surfaces.
 * In dark mode, lift only that swatch into the mid-bright band while keeping shape and hue.
 */
export function avalonAgentToneForTheme(tone: number, dark: boolean): number | undefined {
  return dark && tone >= BLOBATAR_INK_FLOOR ? BLOBATAR_DARK_LIFT_TONE : undefined;
}

// Agents: a face for what the turn is doing

/**
 * What an agent's face shows. `done` is the short celebration after a turn lands; `noticed`, the
 * moment it sees the person write; `waiting`, a turn held on a person (paused, deferred, stalled).
 */
export type AvalonFaceState =
  | "idle"
  | "thinking"
  | "reading"
  | "writing"
  | "tool"
  | "waiting"
  | "failed"
  | "done"
  | "noticed";

/** How long the celebration lasts once a turn lands. */
export const AVALON_FACE_DONE_MS = 1800;
/** How long a face shows it noticed the person's new message. */
export const AVALON_FACE_NOTICE_MS = 900;
/** A direct chat with nothing new for this long: the face dozes, and its beats grow rare. */
export const AVALON_FACE_DOZE_AFTER_MS = 3 * 60_000;

// The line's words come from the host's fixed table ("Checking my notes", "Making a doc").
const TOOLS =
  /^(?:checking (?:avalon(?: flow)?'s computer|github|connected apps|which repos)|running|sending)\b/iu;
const READS = /^(?:checking|reading|looking|searching|catching up|reviewing)\b/iu;
const WRITES =
  /^(?:writing|drafting|making|editing|drawing|putting|noting|commenting|adding|updating|answering)\b/iu;
const WAITS = /^(?:asking you|waiting)\b/iu;
const GENERIC = /^(?:thinking|working|starting)\b/iu;
const REFUSED = /^couldn['’]t\b/iu;

/** A working line as the person sees it: its turn's state and the words the line shows. */
export interface AvalonShownLine {
  readonly presence: Pick<AvalonPresence, "state">;
  readonly line: { readonly text: string };
}

/**
 * The face for one agent's working line. A busy face follows only the words the line shows, so
 * churn under a held label changes nothing; empty or generic words read as thinking. `failed` is
 * whether the chat's newest message is the host's notice that a turn ended without its reply.
 */
export function avalonAgentFaceState(
  shown: AvalonShownLine | undefined,
  failed: boolean,
): AvalonFaceState {
  if (shown === undefined || shown.presence.state === "seen") return failed ? "failed" : "idle";
  const text = shown.line.text.trim();
  if (REFUSED.test(text)) return "failed";
  switch (shown.presence.state) {
    case "paused":
    case "deferred":
    case "stalled":
      return "waiting";
  }
  if (text === "" || GENERIC.test(text)) return "thinking";
  if (WAITS.test(text)) return "waiting";
  if (TOOLS.test(text)) return "tool";
  if (READS.test(text)) return "reading";
  return WRITES.test(text) ? "writing" : "tool";
}

/** Whether a chat's newest message says its last turn failed. Progress updates don't count. */
export function avalonLastTurnFailed(
  messages: ReadonlyArray<Pick<AvalonMessage, "messageId" | "status" | "progress">>,
): boolean {
  const last = messages.findLast(
    (message) => message.status === "posted" && message.progress !== true,
  );
  // "Couldn't start … trying again" reads as a failure too, until a retry posts something newer.
  return (
    last !== undefined &&
    (avalonFailedTurnNotice(last) || last.messageId.startsWith(STORED_ID.retrying))
  );
}

/** The newest message a person posted in the chat: when it changes, the face notices. */
export function avalonLastPersonMessage(
  messages: ReadonlyArray<Pick<AvalonMessage, "messageId" | "status" | "author">>,
): string | null {
  return (
    messages.findLast((message) => message.status === "posted" && message.author._tag === "human")
      ?.messageId ?? null
  );
}

/** One agent turn, as its working line started it. */
export interface AvalonFaceTurn {
  readonly agentId: string;
  readonly wakeupId: string | null;
  readonly startedAt: string;
}

/** The turn a working line shows. */
export const avalonFaceTurn = (row: {
  readonly presence: Pick<AvalonPresence, "agentId" | "wakeupId" | "startedAt">;
}): AvalonFaceTurn => ({
  agentId: row.presence.agentId,
  wakeupId: row.presence.wakeupId,
  startedAt: row.presence.startedAt,
});

type TurnMessage = Pick<AvalonMessage, "messageId" | "status" | "author" | "createdAt"> & {
  readonly progress?: AvalonMessage["progress"];
};

/**
 * A turn landed when its agent posted something since it began, not a progress update, and the
 * host neither stopped it nor gave up on it. Only that earns the happy moment.
 */
export function avalonTurnLanded(
  messages: ReadonlyArray<TurnMessage>,
  turn: AvalonFaceTurn,
): boolean {
  const about = (message: TurnMessage) =>
    turn.wakeupId !== null && message.messageId.endsWith(`:${turn.wakeupId}`);
  let replied = false;
  for (const message of messages) {
    if (message.status !== "posted") continue;
    if (
      about(message) &&
      (message.messageId.startsWith(STORED_ID.stopped) || avalonFailedTurnNotice(message))
    )
      return false;
    if (
      message.author._tag === "agent" &&
      message.author.agentId === turn.agentId &&
      message.progress !== true &&
      message.createdAt >= turn.startedAt
    )
      replied = true;
  }
  return replied;
}

/** What a face remembers between renders: the last turn it saw, and the one it last hopped for. */
export interface AvalonFaceMemory {
  readonly turn: AvalonFaceTurn | null;
  readonly celebrated: string | null;
}
export const AVALON_FACE_REST: AvalonFaceMemory = { turn: null, celebrated: null };

const turnKey = (turn: AvalonFaceTurn) => `${turn.wakeupId}:${turn.startedAt}`;

/**
 * One render of a face: `turn` is its working line's turn while there is one. It hops once, when
 * a turn it watched has ended at rest and has landed, whichever of the two came last.
 */
export function avalonFaceStep(
  memory: AvalonFaceMemory,
  input: {
    readonly state: AvalonFaceState;
    readonly turn: AvalonFaceTurn | null;
    readonly messages: ReadonlyArray<TurnMessage>;
  },
): { readonly memory: AvalonFaceMemory; readonly done: boolean } {
  const turn = input.turn ?? memory.turn;
  const done =
    input.turn === null &&
    input.state === "idle" &&
    turn !== null &&
    memory.celebrated !== turnKey(turn) &&
    avalonTurnLanded(input.messages, turn);
  return {
    memory: { turn, celebrated: done && turn !== null ? turnKey(turn) : memory.celebrated },
    done,
  };
}

/** The turns whose working line just went away; each hops only if it lands. */
export function avalonEndedTurns(
  previous: ReadonlyArray<Pick<AvalonPresence, "agentId" | "wakeupId" | "state" | "startedAt">>,
  next: ReadonlyArray<Pick<AvalonPresence, "agentId" | "state">>,
): ReadonlyArray<AvalonFaceTurn> {
  const still = new Set(next.filter((one) => one.state !== "seen").map((one) => one.agentId));
  return previous
    .filter((one) => one.state !== "seen" && !still.has(one.agentId))
    .map((one) => ({ agentId: one.agentId, wakeupId: one.wakeupId, startedAt: one.startedAt }));
}

// Which faces live

/**
 * The rows a chat's working lines and done moments sit in. A face keeps its row for as long as it
 * shows, so a finished face hops where its line stood; a newcomer takes the next row.
 */
export function avalonLineSlots(
  previous: ReadonlyArray<string>,
  shown: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const kept = previous.filter((agentId) => shown.includes(agentId));
  return [...kept, ...shown.filter((agentId) => !kept.includes(agentId))];
}

/** At most this many faces move on one screen. */
const AVALON_LIVE_FACES_MAX = 2;

/**
 * Which faces on an open chat move. A direct chat with an agent: its header always, then working
 * lines. A group: only working lines (and their done moment). Every other face is still.
 */
export function avalonLiveFaces(input: {
  /** The chat is a direct chat with an agent. */
  readonly direct: boolean;
  /** Agents with a working line or a done moment on screen, in the order they show. */
  readonly lines: ReadonlyArray<string>;
}): { readonly header: boolean; readonly lines: ReadonlySet<string> } {
  const header = input.direct;
  const room = AVALON_LIVE_FACES_MAX - (header ? 1 : 0);
  return { header, lines: new Set(input.lines.slice(0, Math.max(0, room))) };
}

// Groups: a few members' faces

/** One face in a group's circle, as fractions of it, or the "+N" disc when `member` is null. */
export interface AvalonGroupSlot {
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
  readonly member: AvalonAvatarView | null;
}

const TWO_PLACES = [
  [0.352, 0.352, 0.54],
  [0.648, 0.648, 0.54],
] as const;
const THREE_PLACES = [
  [0.292, 0.38, 0.5],
  [0.708, 0.38, 0.5],
  [0.5, 0.74, 0.5],
] as const;

/**
 * A group's picture at `size` px or pt: three members, or two and "+N" for the rest; two below 32;
 * null (draw the people symbol) below 24, for a group of one, or from a host that sends no
 * members, since a cluster that small reads as a smudge and a lone face reads as one person.
 */
export function avalonGroupCluster(
  avatar: AvalonAvatarView,
  size: number,
): { readonly slots: ReadonlyArray<AvalonGroupSlot>; readonly more: string } | null {
  const members = avatar.members;
  if (members === undefined || members.shown.length < 2 || size < 24) return null;
  const three = size >= 32 && members.shown.length >= 3;
  const rest = members.count - 2;
  const faces = three && rest > 1 ? [...members.shown.slice(0, 2), null] : members.shown;
  const places = three ? THREE_PLACES : TWO_PLACES;
  return {
    slots: places.map(([x, y, diameter], index) => ({
      x,
      y,
      diameter,
      member: faces[index] ?? null,
    })),
    more: rest > 99 ? "99+" : `+${rest}`,
  };
}
