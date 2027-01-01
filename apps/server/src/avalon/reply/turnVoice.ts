import type { AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";

import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import { normalized } from "./classify.ts";

type EventTag = AvalonEvent["_tag"];

export const PERSON_TAGS = [
  "chat.message",
  "widget.action",
  "chat.reaction",
] as const satisfies ReadonlyArray<EventTag>;
type PersonTag = (typeof PERSON_TAGS)[number];

export const isPersonTag = (tag: string): tag is PersonTag =>
  PERSON_TAGS.some((personTag) => personTag === tag);

/** Whether a finished turn is asked once to send what it owes, or what it wrote and never sent. */
export const needsNudge = (turn: {
  readonly owed: boolean;
  readonly answered: boolean;
  /** Words outside a tool after its last work (`unsentWords`). */
  readonly unsent: string;
  /** Its one send was held back for a person's words, and never came again. */
  readonly heldBack: boolean;
  readonly nudged: boolean;
  readonly withheld: boolean;
  readonly sent: boolean;
  readonly skipped: boolean;
}) =>
  !(turn.nudged || turn.withheld || turn.sent || turn.skipped) &&
  ((turn.owed && !turn.answered) || turn.unsent !== "" || turn.heldBack);

/** What a triggered turn's header and nudge say started it, from stored fields only. */
type StartedBy = {
  readonly _tag: EventTag;
  readonly subject?:
    | {
        readonly type: string;
        readonly approved?: true | undefined;
        readonly answered?: true | undefined;
        readonly lapsed?: true | undefined;
        readonly undone?: true | undefined;
      }
    | undefined;
  readonly checkIn?: { readonly scheduleId: string } | undefined;
  readonly reason?: string | undefined;
  readonly question?: string | undefined;
  readonly mail?: unknown;
};
const CHECK_IN_WORDS: Record<string, string> = {
  "checkin-morning": "the morning check-in",
  "checkin-evening": "the evening check-in",
  "checkin-weekly": "the weekly check-in",
};
const DUE_WORDS: Record<string, string> = {
  reminder: "a reminder coming due",
  scheduled_task: "a scheduled task's run",
  followup: "a follow-up coming due",
  deferral: "something put off coming due",
  country: "the company's country being set",
};
const questionWords = (subject: NonNullable<StartedBy["subject"]>) =>
  subject.approved === true
    ? "a draft the owner approved"
    : subject.answered === true
      ? "an answer to a question you asked"
      : subject.lapsed === true
        ? "a question lapsing unanswered"
        : subject.undone === true
          ? "an answer put back"
          : "an open question reaching its day";
const startedWords = (event: StartedBy): string | undefined => {
  switch (event._tag) {
    case "github":
      return "a GitHub event";
    case "deferral.due":
      return event.subject?.type === "question"
        ? questionWords(event.subject)
        : event.mail !== undefined
          ? "new mail they asked to hear about"
          : (DUE_WORDS[event.subject?.type ?? ""] ?? "something coming due");
    case "routine":
      return "a scheduled brief";
    case "watchdog":
      return "Avalon Flow's watch";
    case "pulse":
      return event.checkIn === undefined
        ? "something Avalon Flow noticed in its records"
        : (CHECK_IN_WORDS[event.checkIn.scheduleId] ?? "a check-in");
    case "record.changed":
      return event.reason === "assigned" ? "work given to you" : "a change to work you hold";
    case "task.finished":
      return event.question === undefined ? "work you delegated finishing" : undefined;
    case "action.resolved":
      return "an approval's outcome";
    case "bills.read":
      return "bills to read";
    default:
      return undefined;
  }
};
export const triggerWords = (events: ReadonlyArray<StartedBy>) => {
  const words = [...new Set(events.flatMap((event) => startedWords(event) ?? []))];
  return words.length === 0
    ? "a trigger"
    : words.length === 1
      ? words[0]!
      : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
};

export const replyNudgePrompt = (events: ReadonlyArray<StartedBy>) =>
  `This turn was started by ${triggerWords(events)}, not by a person, so what you just wrote reached no one. If someone needs it, send it with avalon_send. If not, end with avalon_skip and it stays as your note.`;

/** The one nudge of a turn someone waits on, by what already reached them. */
export const answerNudgePrompt = (input: {
  readonly asker: string;
  readonly reached: "nothing" | "updates" | "picture" | "card";
}) => {
  switch (input.reached) {
    case "card":
      return "What you wrote outside a tool reached no one. If they need it beside what you posted, send it now with avalon_send. If not, end with avalon_skip.";
    case "picture":
      return "What you made for them has no words with it. Say in one line what it shows, with avalon_send.";
    case "updates":
      return `${input.asker} has only your updates, and an update is not your answer. Send your whole answer now with avalon_send.`;
    case "nothing":
      return `${input.asker} is waiting on this, and nothing you wrote reached anyone. Send your whole answer now with avalon_send.`;
  }
};

/** Leads words the agent wrote for someone waiting, was asked to send, and still didn't. */
export const unsentLine = (lead: string) =>
  `_${lead} wrote this but didn't send it, so it may not be finished._`;

export const sendClientMessageId = (wakeupId: AvalonWakeupId) => `${STORED_ID.send}${wakeupId}`;
const UPDATE_PREFIX = STORED_ID.update;
export const STORED_UPDATE_PREFIX = `send:${UPDATE_PREFIX}`;
export const updateClientMessageId = Effect.fn("AvalonReplyBridge.updateClientMessageId")(
  function* (wakeupId: AvalonWakeupId, text: string) {
    const digest = yield* Digest.Digest;
    const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(normalized(text)));
    return `${UPDATE_PREFIX}${wakeupId}:${Hex.encode(hash).slice(0, 16)}`;
  },
);

/** A person's words this turn hadn't read, handed over with the one message held back for them. */
export const heldForWords = (
  tool: "avalon_send" | "avalon_ask",
  said: ReadonlyArray<{ readonly name: string; readonly body: string }>,
) =>
  `${tool === "avalon_send" ? "Nothing was sent" : "Nothing was asked"}: new words came in here while you worked. ${said
    .map(({ name, body }) => `${name}: "${body}"`)
    .join(" ")} Take them into account, then call ${tool} again${
    tool === "avalon_send" ? ", changed or not" : " if you still need the answer"
  }: it goes out as you write it.`;

export const UPDATE_SHOWN =
  "Shown in the chat without a notification. Carry on; send your answer with avalon_send when the work is done.";

export const UPDATE_REFUSALS = {
  "not running": "Not shown: this turn is no longer running.",
  quiet: "Not shown: this turn posts to no chat.",
  trigger:
    "Not shown: a trigger started this turn, so no one is waiting on progress. Finish the work, then send what came of it with avalon_send, or end with avalon_skip.",
  "not direct":
    "Not shown: updates go only to a direct chat. Carry on; here your reply is the one message.",
  "already sent": "Not shown: this turn's reply is already sent. End the turn.",
  "too long":
    "Not shown: an update is a line or two. The whole answer goes in your one avalon_send at the end.",
  same: "Not shown: that update is already in the chat. Carry on with the work.",
} as const;

// Words under eval: change them only with the send cases.
export const SEND_REFUSALS = {
  quiet: "Nothing was sent: this turn posts to no chat. End the turn.",
  "already skipped": "Nothing was sent: this turn already ended with avalon_skip.",
  "already sent": "Nothing more was sent: this turn's one message is already sent. End the turn.",
  "non-owner check-in":
    "Nothing was sent: check_in is only for the owner's own chat. Use now or quiet here.",
  "no check-in": "Nothing was sent: no check-in is on. Use now or quiet to send it to the chat.",
  "not running": "Nothing was sent: this turn is no longer running.",
  "not posted":
    "Nothing was sent: Avalon Flow could not post this message in this chat. Send it once more only if you changed it; otherwise end the turn.",
  repeat:
    "Nothing was sent: this turn already posted those words in this chat. End the turn, or send only what is new.",
  "page owed":
    "Nothing was sent: a scheduled post needs its page. Call avalon_visual, then send its one-line takeaway with avalon_send.",
  "page repeated":
    "Nothing was sent: that line is on the page word for word. Send the takeaway in other words, or the same text again to post it as written.",
  "github only":
    "Nothing was sent: this repo's updates stay on GitHub. End with avalon_skip; use level now only to ask the owner something or name a real blocker.",
} as const;
