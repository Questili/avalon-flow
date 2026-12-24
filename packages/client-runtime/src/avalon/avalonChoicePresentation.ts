// oxlint-disable effecttsgo/global-date -- Pure view helpers format a mail thread's date outside an Effect runtime.
import { mSource, msg, part, plural, select, type M } from "gt-i18n";
import {
  avalonClaimText,
  avalonMarkedParts,
  avalonVisibleText,
  type AvalonShownPart,
} from "@t3tools/shared/avalonShownText";
import { formatAttachmentSize } from "../state/attachments.ts";
import { avalonNow } from "./avalonNow.ts";
import {
  AVALON_CHOICE_CARD_ACTION,
  AVALON_CHOICE_DISMISS_ACTION,
  AVALON_CHOICE_UNDISMISS_ACTION,
  AVALON_CHOICE_UNDO_ACTION,
  AvalonChatError,
  type EnvironmentId,
  type AvalonConnectionSaveEdited,
  type AvalonConnectionSaveEditedInput,
  type AvalonConnectionSendEdited,
  type AvalonConnectionSendEditedInput,
  type AvalonConnectionSetSendFrom,
  type AvalonConnectionSetSendFromInput,
  AVALON_CHOICE_CARD_TTL_MS,
  AvalonChoiceCardState,
  type AvalonPersonId,
  type AvalonSendAnswer,
  type AvalonSendCard,
  type AvalonSendTry,
  type AvalonWidget,
  type AvalonWidgetsActInput,
  formatAvalonWhen,
  avalonApproveOpeningNote,
  avalonChoiceActionNote,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { avalonPersonWords } from "./avalonAnswers.ts";
import { avalonConnectionChange } from "./avalonConnections.ts";
import { AVALON_DOING } from "./avalonGerund.ts";
import {
  type AvalonCardNotice,
  type AvalonCardStatus,
  createAvalonCardActions,
  avalonActionFailureNotice,
} from "./avalonDeferralPresentation.ts";
import { formatAvalonTime, avalonSentences } from "./avalonScreenState.ts";

const AVALON_CHOICE_EXPIRED_TEXT = "This question expired. Answer in the chat instead.";
const AVALON_CHOICE_REPLACED_TEXT = "Replaced by a newer one.";
const avalonChoiceReplacedText = (decided: { readonly name: string; readonly label: string }) =>
  `Replaced by a newer one, where ${decided.name} chose “${line(decided.label)}”.`;

export interface AvalonChoiceCardView {
  readonly orgId: AvalonWidget["orgId"];
  readonly widgetId: AvalonWidget["widgetId"];
  /** The card's message: its draft's outside pictures are that message's to sign. */
  readonly chatId: AvalonWidget["chatId"];
  readonly messageId: AvalonWidget["messageId"];
  readonly revision: number;
  /** Asked for someone else: who asks, and through which agent, shown above the question. */
  readonly askedBy: string | null;
  readonly question: string;
  readonly detail: string | null;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    /** What a tap on it does, in the server's words: shown under the option. */
    readonly action: string | null;
    /** The yes or no of a yes/no pair, such as a send card's Confirm and Cancel. */
    readonly kind: "yes" | "no" | null;
    /** It stops a working agent, which only someone who may stop agents in the chat can do. */
    readonly stopsAgent: boolean;
  }>;
  /** A picture of what is asked about, such as a new logo: a file in the card's chat. */
  readonly image: { readonly attachmentId: string; readonly mimeType: string } | null;
  /** The Space draft an answer would publish. */
  readonly spaceDraft: string | null;
  readonly answer: {
    readonly optionId: string;
    readonly label: string;
    readonly personId: AvalonPersonId;
  } | null;
  /** What the answer did, in the owner's words, on a card Avalon asked itself. */
  readonly outcome: {
    readonly title: string;
    readonly text: string;
    /** Where what it made lives, to open from the card: a list, in its place. */
    readonly open: AvalonChoiceOpen | null;
    /** The Space it put live. */
    readonly space: string | null;
    /** Spaces that went live with nobody but owners in them. */
    readonly unheld: ReadonlyArray<string>;
    /** The tap did nothing: nobody chose, and nothing waits to be approved. */
    readonly refused: boolean;
  } | null;
  /** Who settled it, by name then; null from a host that doesn't say. */
  readonly decidedBy: NonNullable<AvalonChoiceCardState["decidedBy"]> | null;
  /** What the answer did that its tapper or an owner can reverse, in the host's words. */
  readonly undo: { readonly label: string; readonly line: string } | null;
  /** Who undid what a default Avalon took, by name then, and when; null on any other card. */
  readonly undone: {
    readonly personId: AvalonPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
  /** What a send card would send, in full: shown instead of `detail`. */
  readonly send: AvalonSendView | null;
  /** Whom the card asks, when the host named them; null on legacy cards. */
  readonly addressedTo: AvalonChoiceCardState["addressedTo"] | null;
  /** A teammate's draft sent up for approval: rendered as a doc is, instead of `detail`. */
  readonly draft: AvalonChoiceDraftView | null;
  /** Who it asks: only they see Dismiss, and the host decides. */
  readonly awaiting: ReadonlyArray<AvalonPersonId>;
  /** Set while the person it asked dismissed it without choosing: who, by name then, and when. */
  readonly dismissed: {
    readonly codingAgent?: true;
    readonly personId: AvalonPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
  /** When an unanswered card stops taking taps; the host refuses later ones. */
  readonly expiresAtMs: number;
  readonly closed: boolean;
  /** What a closed or expired card says instead of its buttons (`avalonChoiceClosedLine`). */
  readonly closedText: string;
  /** Set when nobody answered by its day and it lapsed: who was asked, by name then, and when. */
  readonly lapsed: {
    readonly personId: AvalonPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
}

export type AvalonChoiceOpen = NonNullable<NonNullable<AvalonChoiceCardState["outcome"]>["open"]>;

export const AVALON_CHOICE_OPEN_LABEL = "Open";

export interface AvalonChoiceDraftView {
  /** The card's own words around the draft, such as "Proposal for Harbourline". */
  readonly before: string | null;
  readonly markdown: string;
  readonly after: string | null;
  /** Long, it opens to its first blocks under Show all; `preview` is those blocks. */
  readonly folds: boolean;
  readonly preview: string;
  /** Only the opening of a longer draft: the doc and version that went up, to open and read. */
  readonly open: { readonly key: string; readonly version: number } | null;
}

export const AVALON_CHOICE_DRAFT_COPY = { showAll: "Show all", showLess: "Show less" } as const;

const DRAFT_FOLD_LINES = 12;
const DRAFT_PREVIEW_LINES = 8;

/** The draft's place in the card's detail, which carries it for older clients. */
function choiceDraft(
  detail: string | null,
  draft: string | undefined,
  doc: AvalonChoiceCardState["draftDoc"],
  refused: boolean,
): AvalonChoiceDraftView | null {
  if (draft === undefined || detail === null) return null;
  const at = detail.indexOf(draft);
  if (at < 0) return null;
  const around = (text: string) => (text.trim() === "" ? null : text.trim());
  // Refused, there is nothing to approve, so no line asks for it to be read first.
  const note = doc === undefined || !refused ? null : avalonApproveOpeningNote(doc.key);
  const lines = draft.trim().split("\n");
  // Folded at a blank line where it can be, so no list or table is cut through.
  const cut = lines.findLastIndex((text, index) => index <= DRAFT_PREVIEW_LINES && text === "");
  return {
    before: around(detail.slice(0, at)),
    markdown: draft.trim(),
    after: around(
      note === null
        ? detail.slice(at + draft.length)
        : detail.slice(at + draft.length).replace(note, ""),
    ),
    // An opening never folds: Show all would read as the whole draft.
    folds: doc === undefined && lines.length > DRAFT_FOLD_LINES,
    preview: lines.slice(0, cut > 0 ? cut : DRAFT_PREVIEW_LINES).join("\n"),
    open: doc === undefined ? null : { key: doc.key, version: doc.version },
  };
}

export interface AvalonSendView {
  /** "Email from owner@company.com", "Event in Google Calendar". */
  readonly heading: string;
  /** Labelled lines, in order: From, Account, To, Cc, Subject; or Event, Calendar, Invites. */
  readonly lines: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  /** The From and Account lines of `lines`, which an editor shows as the card does. */
  readonly from: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  /** A reply's thread as it stands, so the owner sees it is the right one. */
  readonly thread: {
    readonly subject: string;
    readonly replyingTo: string;
    readonly date: string | null;
    readonly lines: string;
  } | null;
  readonly body: string;
  /** The earlier message quoted under the body, as it goes. */
  readonly quoted: string | null;
  /** Other Froms the owner may pick before Confirm, with the one in use; empty when none. */
  readonly fromChoices: ReadonlyArray<AvalonSendFromChoice>;
  readonly attachments: ReadonlyArray<{
    readonly name: string;
    readonly sha256: string | null;
    readonly detail: string;
  }>;
  /** An attached invoice says nothing about how to pay: what is missing and where to add it. */
  readonly noBank: string | null;
  /** A mail's body folds under Read the whole email on a phone, so who, what and Confirm fit. */
  readonly folds: boolean;
  /** After the tap: "Sending…", "Sent", or why it wasn't sent. */
  readonly outcome: { readonly tone: "pending" | "ok" | "error"; readonly text: string } | null;
  /** A held call's answer: where it went beyond this chat, or, as a warning, why it went nowhere. */
  readonly answer: { readonly warn: boolean; readonly text: string } | null;
  /** A mail's words as stored, which a person may change before it goes; null on other cards. */
  readonly edit: AvalonSendEditDraft | null;
  /** Who saved the words shown over the agent's draft; null while they are the agent's. */
  readonly edited: { readonly personId: AvalonPersonId; readonly name: string } | null;
  /**
   * On an unanswered card, that an earlier try at this mail may already have gone, and when;
   * its Confirm (`confirmId`) then needs the person's tick that they checked. Null otherwise.
   */
  readonly mayHaveGone: {
    readonly line: string;
    /** The try it is about; a tick acknowledges this one only. */
    readonly tryId: string;
    readonly at: string;
    readonly confirmId: string | null;
  } | null;
  /** A connected tool's call: where it runs, the tool, and its arguments; null on other cards. */
  readonly call: AvalonSendCall | null;
}

/**
 * A call as a person approves it. `tool` is the tool's own name, which the service can't dress
 * up, so it always shows; `says` is the service's description of it, its claim and never fact:
 * the card draws `label` as its own words and `claim` apart, inside quotation marks it draws.
 */
export interface AvalonSendCall {
  /** On a teammate's held ask: who asked, and while it waits, why an owner or co-owner decides. */
  readonly askedBy: string | null;
  readonly service: string;
  readonly tool: string;
  readonly says: { readonly label: string; readonly claim: string } | null;
  /** One labelled line each; null when the arguments aren't an object (the body shows instead). */
  readonly args: ReadonlyArray<AvalonSendArg> | null;
  /** "12 details", above the list, so a person knows how many there are before any scroll. */
  readonly count: string;
}

/** One of a call's arguments as a person reads it; a long one is clipped until pressed. */
export interface AvalonSendArg {
  /** The argument's own name, unique on the card. */
  readonly key: string;
  readonly label: string;
  /** The value as shown, each invisible character in it named, as "⟨U+202E⟩"; it is sent as is. */
  readonly value: string;
  readonly parts: ReadonlyArray<AvalonShownPart>;
  /** What a list or a group of fields holds, as "3 fields"; null on a plain value. */
  readonly inside: string | null;
  readonly long: boolean;
}

/** The words around a call's arguments. */
export const AVALON_SEND_CALL_COPY = {
  moreBelow: msg("More below"),
} as const;

/** "create_invoice" or "createInvoice" read "Create invoice". */
function avalonPlainName(name: string): string {
  const words = name
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, "$1 $2")
    .replace(/[\s_\-.:/]+/gu, " ")
    .trim();
  const lower = words.replace(
    /\b(\p{Lu})(\p{Ll})/gu,
    (_, first: string, rest: string) => `${first.toLowerCase()}${rest}`,
  );
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// A moment a tool is given, written for machines: shown on the reader's own clock.
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;

const argText = (value: unknown): string =>
  value === null
    ? "None"
    : typeof value === "string"
      ? INSTANT.test(value) && !Number.isNaN(Date.parse(value))
        ? formatAvalonWhen(Date.parse(value), "dayTime")
        : value
      : Array.isArray(value) && value.length === 0
        ? "None"
        : Array.isArray(value) && value.every((one) => typeof one !== "object" || one === null)
          ? value.map(argText).join(", ")
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);

const argInside = (value: unknown, resolve: M): string | null => {
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    const count = value.length;
    return count === 0
      ? null
      : resolve(
          msg`${plural({ count }, { one: part`${{ count }} item`, other: part`${{ count }} items` })}`,
        );
  }
  const count = Object.keys(value).length;
  return count === 0
    ? null
    : resolve(
        msg`${plural({ count }, { one: part`${{ count }} field`, other: part`${{ count }} fields` })}`,
      );
};

const parseArgs = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/**
 * A call's arguments as sent (`JSON.stringify`), as labelled lines; null when not an object.
 * Two names that read the same in words (`user_id`, `userId`) each show by their own name.
 */
function avalonCallArgs(body: string, resolve: M): ReadonlyArray<AvalonSendArg> | null {
  const args = parseArgs(body);
  if (args === null || typeof args !== "object" || Array.isArray(args)) return null;
  const named = Object.entries(args).map(([key, value]) => {
    const own = avalonVisibleText(key) || key;
    return { key, own, plain: avalonPlainName(own) || own, value };
  });
  return named.map(({ key, own, plain, value }) => {
    const parts = avalonMarkedParts(argText(value));
    const shown = parts.map((one) => (one.mark ? `⟨${one.text}⟩` : one.text)).join("");
    return {
      key,
      label: named.filter((one) => one.plain === plain).length > 1 ? own : plain,
      value: shown,
      parts,
      inside: argInside(value, resolve),
      long: shown.length > 100 || shown.includes("\n"),
    };
  });
}

/** A mail card's editable words, as its form holds them: addresses comma-separated. */
export interface AvalonSendEditDraft {
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly body: string;
}

export const AVALON_SEND_EDIT_COPY = {
  edit: "Edit",
  editHint: "Change the mail's words before it goes",
  save: "Save",
  saving: "Saving…",
  send: "Send edited mail",
  sending: "Sending…",
  discard: "Discard edits",
  discarding: "Discarding…",
  closed:
    "This card closed while you were editing, so your words weren't saved. They stay here until you discard them.",
  to: "To",
  cc: "Cc",
  subject: "Subject",
  body: "Message",
  /** The body field's accessible name: the chat's own composer is "Message" too. */
  bodyName: "Mail message",
  addresses: "Separate addresses with commas.",
  attachments: "Attached files go as they are.",
  quotedLabel: "Quoted message",
  quoted: "The quoted message goes below yours as it is.",
} as const;

export const AVALON_SEND_COPY = {
  noBank:
    "The company has no bank details yet, so this doesn't say how to pay. Add them in Settings → Company details.",
  readAll: "Read the whole email",
  hideAll: "Hide the email",
} as const;

/** The tick a card for a mail that may already have gone needs before its Confirm. */
export const AVALON_SEND_CHECKED = "I've checked the sent mail";

/**
 * "A mail “Quarterly figures” to ravi@… at 9:52 AM may already have gone…"; once Avalon found it in
 * the account's sent mail (`seenInSentAt`), when it went and that the tick sends a second copy.
 * A try from a host that names no subject reads as "an earlier try at this mail".
 */
export function avalonMayHaveGoneLine(
  sendTry: Pick<AvalonSendTry, "at" | "seenInSentAt" | "subject" | "to" | "draftLeft">,
  now: Date = new Date(),
  resolve: M = mSource,
): string {
  const line = avalonMayHaveGoneSentence(sendTry, now, resolve);
  return sendTry.draftLeft === true && sendTry.seenInSentAt === undefined
    ? `${line} ${resolve(msg("If it didn't go, an unsent copy may still be in the mailbox's Drafts; delete it there so it doesn't go by mistake."))}`
    : line;
}

function avalonMayHaveGoneSentence(
  sendTry: Pick<AvalonSendTry, "at" | "seenInSentAt" | "subject" | "to">,
  now: Date,
  resolve: M,
): string {
  const at = new Date(sendTry.seenInSentAt ?? sendTry.at);
  const day = at.toDateString() === now.toDateString() ? "today" : "other";
  const time = formatAvalonWhen(at, day === "today" ? "time" : "dayTime");
  const subject = sendTry.subject;
  const to =
    sendTry.to === undefined || sendTry.to.length === 0 ? undefined : sendTry.to.join(", ");
  if (sendTry.seenInSentAt !== undefined)
    return resolve(
      subject === undefined
        ? msg`${select(
            { day },
            {
              today: part`This mail went at ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
              other: part`This mail went on ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
            },
          )}`
        : to === undefined
          ? msg`${select(
              { day },
              {
                today: part`A mail “${{ subject }}” went at ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
                other: part`A mail “${{ subject }}” went on ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
              },
            )}`
          : msg`${select(
              { day },
              {
                today: part`A mail “${{ subject }}” to ${{ to }} went at ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
                other: part`A mail “${{ subject }}” to ${{ to }} went on ${{ time }} and is in the account's sent mail; ticking and confirming sends a second copy.`,
              },
            )}`,
    );
  return resolve(
    subject === undefined
      ? msg`${select(
          { day },
          {
            today: part`An earlier try at this mail at ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
            other: part`An earlier try at this mail on ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
          },
        )}`
      : to === undefined
        ? msg`${select(
            { day },
            {
              today: part`A mail “${{ subject }}” at ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
              other: part`A mail “${{ subject }}” on ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
            },
          )}`
        : msg`${select(
            { day },
            {
              today: part`A mail “${{ subject }}” to ${{ to }} at ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
              other: part`A mail “${{ subject }}” to ${{ to }} on ${{ time }} may already have gone. Check the account's sent mail before you confirm.`,
            },
          )}`,
  );
}

/** An open editor: the words as typed, bound to the card revision it was opened on. */
export interface AvalonSendEditing {
  readonly revision: number;
  /** The card's words when the editor opened: leaving with these unchanged keeps nothing. */
  readonly opened: AvalonSendEditDraft;
  readonly draft: AvalonSendEditDraft;
  /** The host's last refusal, shown under the fields. */
  readonly problem: string | null;
  /** The host refused `revision` as changed: Send waits for the card as it is now. */
  readonly stale?: true;
  /** The host acknowledged a save at `revision`: the card holds these words, whatever it shows yet. */
  readonly saved?: true;
  /** The try the host refused these typed words for, until it is ticked; the card's is its own. */
  readonly mayHaveGone?: AvalonSendTry;
}

export interface AvalonSendFromChoice {
  readonly id: string;
  /** "Billing <billing@work.example>" */
  readonly label: string;
  readonly account: string;
  readonly current: boolean;
}

const fromLabel = (address: string, name: string | null | undefined) =>
  name === null || name === undefined || name.trim() === "" ? address : `${name} <${address}>`;

/**
 * The provider's date of a thread's last message (RFC 2822 from Gmail, ISO from Microsoft), in
 * the reader's zone; null where it gave none we can read. Nothing mailed before 1995 is real.
 */
export function avalonThreadDate(raw: string | null, now: Date = avalonNow()): string | null {
  if (raw === null) return null;
  const at = new Date(raw.trim());
  return Number.isNaN(at.getTime()) || at.getTime() < Date.UTC(1995, 0, 1)
    ? null
    : formatAvalonTime(at, now);
}

/**
 * The quote's "On <date>, <who> wrote:" line as a person reads it, in the reader's zone: the
 * provider gives the raw header date, the same one as the thread box's.
 */
/**
 * An address line in pieces that may each start a new line: after "@" and each dot of an email,
 * so a long address breaks there rather than mid-word. Joined back, it is the line unchanged.
 */
export function avalonAddressPieces(value: string): ReadonlyArray<string> {
  return value
    .split(/(\s+)/u)
    .flatMap((word) => (word.includes("@") ? word.split(/(?<=[@.])(?=[^.])/u) : [word]));
}

export function avalonQuotedInZone(quoted: string, raw: string | null): string {
  if (raw === null || !quoted.startsWith(`On ${raw}, `)) return quoted;
  const at = new Date(raw.trim());
  if (Number.isNaN(at.getTime()) || at.getTime() < Date.UTC(1995, 0, 1)) return quoted;
  const day = formatAvalonWhen(at, "dayYear");
  const time = formatAvalonWhen(at, "time");
  return `On ${day} at ${time}, ${quoted.slice(`On ${raw}, `.length)}`;
}

function avalonSendView(
  send: AvalonSendCard,
  now: Date,
  confirmId: string | null,
  settled: boolean,
  resolve: M,
): AvalonSendView {
  // Cards from before accounts carry only the account, in `from`.
  const account = send.account === undefined ? send.from : send.account;
  const legacy = send.account === undefined ? (send.from === null ? "" : ` from ${send.from}`) : "";
  const heading =
    send.action === "event"
      ? `Event in ${send.service}${legacy}`
      : send.action === "call"
        ? `${send.service}${legacy}`
        : send.outcome?.state === "sent"
          ? `${send.action === "reply" ? "Reply sent" : "Email sent"}${legacy}`
          : `${send.action === "reply" ? "Reply in this thread" : "New email"}${legacy}`;
  const fromLines =
    send.account === undefined || send.from === null
      ? []
      : [
          { label: "From", value: fromLabel(send.from, send.fromName) },
          ...(account === null || account.toLowerCase() === send.from.toLowerCase()
            ? []
            : [{ label: "Account", value: account }]),
        ];
  const lines =
    send.action === "event"
      ? [
          { label: "Event", value: send.subject },
          ...(send.account === undefined || account === null
            ? []
            : [{ label: "Calendar", value: account }]),
          { label: "Invites", value: send.to.length === 0 ? "No one" : send.to.join(", ") },
        ]
      : send.action === "call"
        ? []
        : [
            ...fromLines,
            { label: "To", value: send.to.join(", ") },
            ...(send.cc.length === 0 ? [] : [{ label: "Cc", value: send.cc.join(", ") }]),
            { label: "Subject", value: send.subject },
          ];
  const choices = send.fromChoices ?? [];
  return {
    heading,
    lines,
    from: send.action === "email" || send.action === "reply" ? fromLines : [],
    thread:
      send.thread === undefined || send.thread === null
        ? null
        : { ...send.thread, date: avalonThreadDate(send.thread.date, now) },
    body: send.body,
    quoted: send.quoted == null ? null : avalonQuotedInZone(send.quoted, send.thread?.date ?? null),
    fromChoices: choices.map((choice) => ({
      id: choice.id,
      label: fromLabel(choice.address, choice.name),
      account: choice.account,
      current:
        choice.address.toLowerCase() === (send.from ?? "").toLowerCase() &&
        choice.account === account,
    })),
    attachments: send.attachments.map((file) => ({
      name: file.name,
      sha256: file.sha256 ?? null,
      detail: [file.label, formatAttachmentSize(file.bytes, undefined, undefined)]
        .filter((part) => part !== null)
        .join(" · "),
    })),
    noBank: send.attachments.some((file) => file.bankMissing === true)
      ? AVALON_SEND_COPY.noBank
      : null,
    folds: send.action === "email" || send.action === "reply",
    outcome:
      send.outcome === null
        ? null
        : send.outcome.state === "sending"
          ? { tone: "pending", text: "Sending…" }
          : send.outcome.state === "sent"
            ? { tone: "ok", text: send.action === "event" ? "Saved and invitations sent" : "Sent" }
            : // Avalon's reason says what happened, including "may or may not have gone".
              {
                tone: "error",
                text: send.outcome.reason ?? "Not sent: Avalon Flow couldn't send it.",
              },
    answer:
      send.outcome?.answer === undefined
        ? null
        : avalonSendAnswerLine(send.outcome.answer, resolve),
    edit:
      send.action === "email" || send.action === "reply"
        ? {
            to: send.to.join(", "),
            cc: send.cc.join(", "),
            subject: send.subject,
            body: send.body,
          }
        : null,
    edited: send.edited ?? null,
    mayHaveGone:
      send.mayHaveGone === undefined || send.outcome !== null
        ? null
        : {
            line: avalonMayHaveGoneLine(send.mayHaveGone, now, resolve),
            tryId: send.mayHaveGone.tryId,
            at: send.mayHaveGone.at,
            confirmId,
          },
    call:
      send.action === "call" && send.calendarDelete !== true
        ? avalonSendCall(send, settled, resolve)
        : null,
  };
}

/** Where a held call's answer went, or why its confirmer got none, in the reader's language. */
function avalonSendAnswerLine(
  answer: AvalonSendAnswer,
  resolve: M = mSource,
): { readonly warn: boolean; readonly text: string } {
  const name = avalonVisibleText(answer.name) || answer.name;
  const agent = avalonVisibleText(answer.agent) || answer.agent;
  switch (answer.status) {
    case "elsewhere":
      return {
        warn: false,
        text: resolve(msg`Its answer is in ${{ name }}'s own chat with ${{ agent }}.`),
      };
    case "demoted":
      return {
        warn: true,
        text: resolve(msg`Its answer wasn't given to ${{ name }}: they are no longer an owner.`),
      };
    case "retired":
      return {
        warn: true,
        text: resolve(msg`Its answer wasn't given to ${{ name }}: ${{ agent }} is retired.`),
      };
    case "archived":
      return {
        warn: true,
        text: resolve(
          msg`Its answer wasn't given to ${{ name }}: their chat with ${{ agent }} is archived.`,
        ),
      };
    case "person_left":
      return {
        warn: true,
        text: resolve(
          msg`Its answer wasn't given to ${{ name }}: they left their chat with ${{ agent }}.`,
        ),
      };
    case "agent_left":
      return {
        warn: true,
        text: resolve(msg`Its answer wasn't given to ${{ name }}: ${{ agent }} left their chat.`),
      };
    case "other_reader":
      return {
        warn: true,
        text: resolve(
          msg`Its answer wasn't given to ${{ name }}: someone else now reads their chat with ${{ agent }}.`,
        ),
      };
    case "not_delivered":
      return {
        warn: true,
        text: resolve(
          msg`Its answer wasn't given to ${{ name }}: Avalon Flow couldn't hand it over.`,
        ),
      };
  }
}

/** Who asked for a held call and, until it is settled, why it waits, in the reader's language. */
function avalonSendAskedBy(
  askedBy: NonNullable<AvalonSendCard["askedBy"]>,
  settled: boolean,
  resolve: M = mSource,
): string {
  const name = avalonVisibleText(askedBy.name) || askedBy.name;
  const asked = resolve(msg`${{ name }} asked for this.`);
  if (settled) return asked;
  const why =
    askedBy.why === "money"
      ? msg("It may send money, so it waits for an owner.")
      : askedBy.why === "mail"
        ? msg("It may send mail, so it waits for an owner.")
        : askedBy.why === "delete"
          ? msg("It may delete something for good, so it waits for an owner.")
          : askedBy.why === "access"
            ? msg("It may change who has access, so it waits for an owner.")
            : askedBy.why === "unjudged"
              ? msg("Avalon Flow hasn't checked what this tool does yet, so it waits for an owner.")
              : msg("It waits for an owner.");
  return `${asked} ${resolve(why)}`;
}

function avalonSendCall(send: AvalonSendCard, settled: boolean, resolve: M): AvalonSendCall {
  const service = avalonVisibleText(send.service) || send.service;
  // Cut again here: a card stored before the host cut at quotation marks shows the same claim.
  const claim = avalonClaimText(send.does ?? "");
  const args = avalonCallArgs(send.body, resolve);
  const count = args?.length ?? 0;
  return {
    askedBy: send.askedBy === undefined ? null : avalonSendAskedBy(send.askedBy, settled, resolve),
    service,
    tool: avalonVisibleText(send.subject) || send.subject,
    says: claim === "" ? null : { label: resolve(msg`${{ service }} says:`), claim },
    args,
    count: resolve(
      msg`${plural({ count }, { one: part`${{ count }} detail`, other: part`${{ count }} details` })}`,
    ),
  };
}

const decode = Schema.decodeUnknownOption(AvalonChoiceCardState);

/** A choice card's state as sent, for its blocks (`avalonAskView`); null for any other card. */
export const avalonChoiceCardState = (
  widget: Pick<AvalonWidget, "state">,
): AvalonChoiceCardState | null => Option.getOrNull(decode(widget.state));

const sentTitle = (send: AvalonSendCard) =>
  send.outcome?.state === "failed"
    ? "Not sent"
    : send.action === "event"
      ? "Event saved"
      : send.action === "call"
        ? `Done in ${send.service}`
        : send.action === "reply"
          ? "Reply sent"
          : "Email sent";
/** The host asks "Run <tool> on <service>?"; the card asks it in words, keeping what follows. */
const callQuestion = (question: string, send: AvalonSendCard | undefined, resolve: M) => {
  if (send?.action !== "call" || send.calendarDelete === true) return question;
  const raw = `Run ${send.subject} on ${send.service}?`;
  const service = send.service;
  return question.startsWith(raw)
    ? `${resolve(msg`Do this in ${{ service }}?`)}${question.slice(raw.length)}`
    : question;
};
// The lead writes these, so they are shown as plain text on one line.
const line = (text: string) => text.replace(/\s+/g, " ").trim();

export function avalonChoiceCardView(
  widget: AvalonWidget,
  now: Date = avalonNow(),
  resolve: M = mSource,
): AvalonChoiceCardView | null {
  const state = decode(widget.state);
  if (Option.isNone(state)) return null;
  const card = state.value;
  const options = card.options.map((option) => ({
    id: option.optionId,
    label: line(option.label),
    action: option.action === undefined ? null : line(option.action.line),
    kind: option.kind ?? null,
    stopsAgent: option.action?.stopsAgent === true,
  }));
  // The server repeats each option's action line in `detail` for older clients; shown here once.
  const note = avalonChoiceActionNote(card.options);
  const noted =
    card.detail === null || note === ""
      ? card.detail
      : card.detail === note
        ? null
        : card.detail.endsWith(`\n\n${note}`)
          ? card.detail.slice(0, -note.length - 2)
          : card.detail;
  // `detail` opens with the asker's line too, for older clients; shown here once, first.
  const by = card.askedBy;
  const asked =
    noted === null || by === undefined
      ? noted
      : noted === by
        ? null
        : noted.startsWith(`${by}\n`)
          ? noted.slice(by.length + 1)
          : noted;
  // Settled, it shows only what happened: never what held while it waited.
  const own =
    asked === null ||
    card.whileOpen === undefined ||
    (card.answer === null && widget.closedAt === null) ||
    !asked.startsWith(card.whileOpen)
      ? asked
      : asked.slice(card.whileOpen.length);
  const chosen =
    card.answer === null
      ? undefined
      : options.find((option) => option.id === card.answer?.optionId);
  const send =
    card.send === undefined
      ? null
      : avalonSendView(
          card.send,
          now,
          card.options.find((option) => option.kind === "yes")?.optionId ?? null,
          card.answer !== null || widget.closedAt !== null || card.send.outcome != null,
          resolve,
        );
  return {
    orgId: widget.orgId,
    widgetId: widget.widgetId,
    chatId: widget.chatId,
    messageId: widget.messageId,
    revision: widget.revision,
    askedBy: by === undefined ? null : line(by),
    // Answered, the title says what happened, never the question it asked.
    question:
      card.send?.outcome != null && card.send.outcome.state !== "sending"
        ? sentTitle(card.send)
        : card.answer !== null && card.outcome !== undefined
          ? line(card.outcome.title)
          : line(callQuestion(card.question, card.send, resolve)),
    outcome:
      card.answer === null || card.outcome === undefined
        ? null
        : {
            title: line(card.outcome.title),
            text: card.outcome.text.trim(),
            open: card.outcome.open ?? null,
            space: card.outcome.space ?? null,
            unheld: card.outcome.unheld ?? [],
            refused: card.outcome.refused === true,
          },
    undo:
      card.answer === null || card.outcome?.undo === undefined || card.outcome.undone !== undefined
        ? null
        : { label: line(card.outcome.undo.label), line: line(card.outcome.undo.line) },
    undone:
      card.outcome?.undone === undefined
        ? null
        : {
            personId: card.outcome.undone.personId,
            name: card.outcome.undone.name,
            atMs: Date.parse(card.outcome.undone.at),
          },
    detail: own === null || own.trim() === "" ? null : own.trim(),
    draft: choiceDraft(
      own,
      card.draft,
      card.draftDoc,
      card.answer !== null && card.outcome?.refused === true,
    ),
    spaceDraft: card.answer === null ? (card.spaceDraft ?? null) : null,
    options,
    image: card.image === undefined ? null : card.image,
    send,
    addressedTo: card.addressedTo ?? null,
    answer:
      card.answer === null
        ? null
        : {
            optionId: card.answer.optionId,
            label: chosen?.label ?? card.answer.optionId,
            personId: card.answer.personId,
          },
    awaiting: widget.awaiting,
    dismissed:
      card.dismissed === undefined || card.answer !== null
        ? null
        : {
            personId: card.dismissed.personId,
            name: card.dismissed.name,
            ...(card.dismissed.codingAgent ? { codingAgent: true as const } : {}),
            atMs: Date.parse(card.dismissed.at),
          },
    // Unanswered cards are never rewritten, so `updatedAt` is still the time it was posted. An
    // agent's open question takes taps until the host closes it.
    expiresAtMs:
      card.untilAnswered === true
        ? Number.POSITIVE_INFINITY
        : Date.parse(widget.updatedAt) + AVALON_CHOICE_CARD_TTL_MS,
    closed: widget.closedAt !== null,
    // A question closed unanswered says what became of it ("Went with “Draft it”.").
    decidedBy: card.decidedBy ?? null,
    closedText:
      card.replaced === true
        ? card.replacedBy?.decided === undefined
          ? AVALON_CHOICE_REPLACED_TEXT
          : avalonChoiceReplacedText(card.replacedBy.decided)
        : card.outcome !== undefined
          ? card.outcome.text
          : AVALON_CHOICE_EXPIRED_TEXT,
    lapsed:
      card.answer !== null || card.outcome?.lapsed === undefined
        ? null
        : {
            personId: card.outcome.lapsed.personId,
            name: card.outcome.lapsed.name,
            atMs: Date.parse(card.outcome.lapsed.at),
          },
  };
}

/**
 * What a closed card says instead of its buttons: of a lapsed question, who was asked and the day
 * ("Lapsed on Mon 16 Nov: you didn't answer."); of any other, the host's own words.
 */
export function avalonChoiceClosedLine(
  view: Pick<AvalonChoiceCardView, "closedText" | "lapsed">,
  viewerPersonId: AvalonPersonId | null,
  now: Date = avalonNow(),
): string {
  const { lapsed } = view;
  if (lapsed === null) return view.closedText;
  const at = new Date(lapsed.atMs);
  const when =
    at.toDateString() === now.toDateString() ? "today" : `on ${formatAvalonWhen(at, "day")}`;
  return `Lapsed ${when}: ${lapsed.personId === viewerPersonId ? "you" : lapsed.name} didn't answer.`;
}

export type AvalonChoicePhase = "open" | "answered" | "expired" | "dismissed";

/**
 * When a send card belongs to one specific teammate and someone else (such as an owner reading
 * a shared chat) is viewing it, returns that teammate's id so the client hides the tap buttons
 * and shows one plain line saying whose tap it is.
 */
export function avalonSendTapOwner(
  choice: Pick<AvalonChoiceCardView, "send" | "addressedTo">,
  viewerPersonId: AvalonPersonId | null,
): AvalonPersonId | null {
  if (
    choice.send === null ||
    choice.addressedTo?.kind !== "person" ||
    viewerPersonId === null ||
    choice.addressedTo.personId === viewerPersonId
  )
    return null;
  return choice.addressedTo.personId;
}

export const AVALON_SEND_TAP_OWNER_COPY = {
  onlyPerson: (name: string) => msg`Only ${{ name }} can confirm this.`,
  onlyMailboxOwner: msg("Only the person this was asked of can confirm this."),
} as const;

export function avalonChoicePhase(view: AvalonChoiceCardView, nowMs: number): AvalonChoicePhase {
  if (view.answer !== null) return "answered";
  if (view.dismissed !== null) return "dismissed";
  return view.closed || nowMs >= view.expiresAtMs ? "expired" : "open";
}

export const AVALON_CHOICE_DISMISS_COPY = {
  dismiss: "Dismiss",
  dismissName: "Dismiss this question without choosing",
  dismissed: "Dismissed",
  undo: "Undo",
  undoName: "Undo dismiss and show the question again",
} as const;

const DISMISS_NEGATIVE_OPTION = /^(?:cancel|decline|not now|dismiss|don['’]t send)$/i;

const hasNegativeOption = (
  options: ReadonlyArray<{ readonly kind?: string | null; readonly label: string }> | undefined,
) =>
  options?.some(
    (option) => option.kind === "no" || DISMISS_NEGATIVE_OPTION.test(option.label.trim()),
  ) ?? false;

/**
 * Whether the viewer is offered Dismiss: an open card that asks them, not a Confirm for
 * something leaving the company or any card that already offers Cancel/Decline/Not now/Don't send.
 */
export function avalonChoiceDismissible(
  view: Pick<AvalonChoiceCardView, "send" | "awaiting"> & {
    readonly options?: ReadonlyArray<{ readonly kind?: string | null; readonly label: string }>;
  },
  phase: AvalonChoicePhase,
  viewerPersonId: AvalonPersonId | null,
  buttons?: ReadonlyArray<{ readonly kind?: string | null; readonly label: string }>,
): boolean {
  return (
    phase === "open" &&
    view.send === null &&
    viewerPersonId !== null &&
    view.awaiting.includes(viewerPersonId) &&
    !hasNegativeOption(view.options) &&
    !hasNegativeOption(buttons)
  );
}

/**
 * A dismissed card's one line, and whether it offers Undo: the dismisser's says "Dismissed" with
 * Undo; anyone else reads who did it.
 */
export function avalonChoiceDismissedLine(
  view: Pick<AvalonChoiceCardView, "dismissed">,
  viewerPersonId: AvalonPersonId | null,
): { readonly text: string; readonly undo: boolean } | null {
  const { dismissed } = view;
  if (dismissed === null) return null;
  const undo = dismissed.personId === viewerPersonId;
  return {
    text:
      undo && !dismissed.codingAgent
        ? AVALON_CHOICE_DISMISS_COPY.dismissed
        : `Dismissed by ${dismissed.name}`,
    undo,
  };
}

/**
 * What the chosen option means, said as a sentence: "Go ahead" is "Going ahead.", "Let me change
 * it" is "You'll change it.", and anything else is the option's own words with a full stop.
 */
export function avalonChoiceOutcomeSentence(label: string, chosenByViewer: boolean): string {
  const words = line(label).replace(/[.!…]+$/u, "");
  const letMe = /^let me (.+)$/iu.exec(words);
  if (letMe !== null) return `${chosenByViewer ? "You'll" : "They'll"} ${letMe[1]}.`;
  const [first = "", ...rest] = words.split(" ");
  const head =
    AVALON_DOING[first.toLowerCase()] ?? `${first.charAt(0).toUpperCase()}${first.slice(1)}`;
  const said = [head, ...rest].join(" ");
  return said.endsWith("?") ? said : `${said}.`;
}

/**
 * Whether the card is answered, by the host or by this device's tap still on its way, and the
 * line that says so. A send card's own outcome ("Sent", "Not sent: …") already says it: no line.
 */
export function avalonChoiceAnswered(
  view: AvalonChoiceCardView,
  viewerPersonId: AvalonPersonId | null,
  tappedLabel: string | null,
): { readonly text: string | null } | null {
  const text =
    view.outcome !== null
      ? view.outcome.text
      : view.answer !== null
        ? avalonChoiceOutcomeSentence(view.answer.label, view.answer.personId === viewerPersonId)
        : tappedLabel !== null
          ? avalonChoiceOutcomeSentence(tappedLabel, true)
          : null;
  if (text === null) return null;
  return { text: view.send?.outcome == null ? text : null };
}

/**
 * Who settled the card, under it: "Rhea Rao chose “Same terms”.", "Meera Shah sent it.". Null
 * while it is open, from a host that doesn't say, or for the viewer's own plain answer, which the
 * card already reads as theirs. A send's yes says "sent it" only once the host stored it sent.
 */
export function avalonChoiceDecidedLine(
  view: Pick<
    AvalonChoiceCardView,
    "answer" | "decidedBy" | "outcome" | "send" | "options" | "detail"
  >,
  viewerPersonId: AvalonPersonId | null,
): string | null {
  const { answer, decidedBy } = view;
  if (answer === null || decidedBy === null || view.outcome?.refused === true) return null;
  const mine = !decidedBy.codingAgent && decidedBy.personId === viewerPersonId;
  if (mine && view.outcome === null && view.send === null) return null;
  const who = mine ? "You" : decidedBy.name;
  if (view.send !== null) {
    const yes = view.options.find((option) => option.id === answer.optionId)?.kind === "yes";
    const mail = view.send.edit !== null;
    // Only a mail is "sent"; a calendar event's own outcome line says it was saved.
    if (yes && mail)
      return `${who} ${view.send.outcome?.tone === "ok" ? "sent it" : "chose to send it"}.`;
    if (yes) return `${who} confirmed it.`;
    return `${who} chose not to ${mail ? "send it" : "go ahead"}.`;
  }
  if (mine && (saysOnlyChoice(view) || avalonSettledRepeats(view, view.outcome?.text ?? null)))
    return null;
  return `${who} chose “${answer.label}”.`;
}

/** An agent's own outcome is headed "You chose “Wait”": what came of it is in its text. */
const saysOnlyChoice = (view: Pick<AvalonChoiceCardView, "answer" | "outcome">) =>
  view.answer !== null &&
  view.outcome?.title.replace(/\.+$/u, "") === `You chose “${view.answer.label}”`;

/** "Undone by you at 9:52 AM.", or by name on another day: under a taken default's note. */
export function avalonChoiceUndoneLine(
  view: Pick<AvalonChoiceCardView, "undone">,
  viewerPersonId: AvalonPersonId | null,
  now: Date = avalonNow(),
): string | null {
  const { undone } = view;
  if (undone === null) return null;
  const at = new Date(undone.atMs);
  const who = undone.personId === viewerPersonId ? "you" : undone.name;
  const when =
    at.toDateString() === now.toDateString()
      ? `at ${formatAvalonWhen(at, "time")}`
      : `on ${formatAvalonWhen(at, "dayTime")}`;
  return `Undone by ${who} ${when}.`;
}

/**
 * A settled card's Undo for this viewer: shown to a current owner or co-owner only (unknown kind
 * offers it; the host decides), held while a tap is on its way, with the host's refusal under it.
 */
export function avalonChoiceUndoOffer(
  view: Pick<AvalonChoiceCardView, "undo" | "answer">,
  viewer: { readonly ownerLevel: boolean | undefined; readonly canAct: boolean },
  tap: { readonly pending: string | null; readonly status: AvalonChoiceCardStatus },
): {
  readonly label: string;
  readonly line: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly notice: AvalonCardNotice | null;
} | null {
  const { undo, answer } = view;
  if (undo === null || answer === null || !viewer.canAct) return null;
  if (viewer.ownerLevel === false) return null;
  const status = tap.status?.optionId === AVALON_CHOICE_UNDO_ACTION ? tap.status : null;
  return {
    ...undo,
    busy: tap.pending === AVALON_CHOICE_UNDO_ACTION || status?.holding === true,
    disabled: tap.pending !== null || status?.holding === true || status?.behind === true,
    notice: status?.notice ?? null,
  };
}

/** A settled card's Undo: no value, against the revision on screen. */
export function avalonChoiceUndoInput(
  view: Pick<AvalonChoiceCardView, "widgetId" | "revision">,
  clientActionId: string,
): AvalonWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: AVALON_CHOICE_UNDO_ACTION,
    clientActionId,
  };
}

/**
 * A card's spoken label. Where the group it labels hides its children from the screen reader
 * (the phone), `message` says a send card's words and the quote under them too.
 */
export function avalonChoiceAccessibilityLabel(
  view: AvalonChoiceCardView,
  status: string | null,
  edited: string | null = null,
  spoken: { readonly message?: boolean } = {},
) {
  if (view.send !== null)
    return avalonSentences([
      view.question,
      edited,
      ...view.send.lines.map((line) => `${line.label}: ${line.value}`),
      ...(spoken.message === true
        ? [view.send.body === null ? null : `Message: ${view.send.body}`, view.send.quoted]
        : []),
      ...view.send.attachments.map((file) => `Attached: ${file.name}`),
      view.send.mayHaveGone?.line ?? null,
      view.send.outcome?.text ?? null,
      status,
    ]);
  return avalonSentences([
    view.outcome === null ? "Question" : null,
    view.askedBy,
    view.question,
    view.detail,
    status,
  ]);
}

/** The card's Dismiss, or its dismisser's Undo of it. */
export function avalonChoiceDismissInput(
  view: Pick<AvalonChoiceCardView, "widgetId" | "revision">,
  undo: boolean,
  clientActionId: string,
): AvalonWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: undo ? AVALON_CHOICE_UNDISMISS_ACTION : AVALON_CHOICE_DISMISS_ACTION,
    clientActionId,
  };
}

const isDismissAction = (actionId: string) =>
  actionId === AVALON_CHOICE_DISMISS_ACTION || actionId === AVALON_CHOICE_UNDISMISS_ACTION;
/** Taps whose refusal the host words for the person: why it is settled, not theirs, or changed. */
const saysOwnRefusal = (actionId: string) =>
  isDismissAction(actionId) || actionId === AVALON_CHOICE_UNDO_ACTION;

/** `checkedSent`: the try the person's sent-mail tick is for (`avalonSendTicked`). */
export function avalonChoiceActInput(
  view: Pick<AvalonChoiceCardView, "widgetId" | "revision">,
  optionId: string,
  clientActionId: string,
  checkedSent: AvalonSendTry | null = null,
): AvalonWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: AVALON_CHOICE_CARD_ACTION,
    value: optionId,
    clientActionId,
    ...(checkedSent === null ? {} : { checkedSent }),
  };
}

/**
 * The try a person's tick acknowledges on this card now: null once the warning names another try,
 * so a tick never carries over to a later one.
 */
export function avalonSendTicked(
  view: Pick<AvalonChoiceCardView, "send">,
  ticked: AvalonSendTry | null,
): AvalonSendTry | null {
  const gone = view.send?.mayHaveGone ?? null;
  return gone !== null && gone.tryId === ticked?.tryId && gone.at === ticked.at ? ticked : null;
}

/** The try a card's warning names, to tick for. */
export function avalonSendTry(view: Pick<AvalonChoiceCardView, "send">): AvalonSendTry | null {
  const gone = view.send?.mayHaveGone ?? null;
  return gone === null ? null : { tryId: gone.tryId, at: gone.at };
}

/**
 * The card as the tick beside an open editor reads it: the try the host refused the typed words
 * for, where it named one. The card's own warning stays about its saved words.
 */
export function avalonSendEditWarned<V extends Pick<AvalonChoiceCardView, "send">>(
  view: V,
  editing: AvalonSendEditing | null,
  now: Date = new Date(),
): V {
  const gone = editing?.mayHaveGone;
  if (gone === undefined || view.send === null) return view;
  return {
    ...view,
    send: {
      ...view.send,
      mayHaveGone: {
        line: avalonMayHaveGoneLine(gone, now),
        tryId: gone.tryId,
        at: gone.at,
        confirmId: view.send.mayHaveGone?.confirmId ?? null,
      },
    },
  };
}

/**
 * Whether a press waits for the sent-mail tick: Send edited mail (no `optionId`) or the card's
 * Confirm, on a card for a mail an earlier try at which may already have gone.
 */
export function avalonSendCheckPending(
  view: Pick<AvalonChoiceCardView, "send">,
  ticked: AvalonSendTry | null,
  optionId?: string,
): boolean {
  const gone = view.send?.mayHaveGone ?? null;
  return (
    gone !== null &&
    avalonSendTicked(view, ticked) === null &&
    (optionId === undefined || optionId === gone.confirmId)
  );
}

/**
 * Why a choice tap was refused. A card Avalon asked for itself (a receipt, a statement's currency)
 * refuses in the owner's words, such as "The figures changed…", so those are shown as said.
 */
export function avalonChoiceFailureNotice(
  cause: AvalonChatError,
  actionId?: string,
): AvalonCardNotice {
  const said = cause.message.trim();
  // A refused Dismiss or Undo says why in the host's words: settled since, or not theirs.
  if (actionId !== undefined && saysOwnRefusal(actionId) && avalonPersonWords(said))
    return { kind: cause.reason === "widget_changed" ? "stale" : "error", text: said };
  if ((cause.reason === "conflict" || cause.reason === "widget_changed") && said !== "")
    return { kind: cause.reason === "conflict" ? "error" : "stale", text: said };
  // Avalon can't send it until the person acts, such as a mail account signing in again: said as is.
  if (cause.reason === "unavailable" && avalonPersonWords(said))
    return { kind: "error", text: said };
  return avalonActionFailureNotice(cause);
}

/** Whether the card offers Edit: an unanswered mail card the viewer may confirm, not yet sent. */
export function avalonSendEditOffered(
  view: AvalonChoiceCardView,
  phase: AvalonChoicePhase,
  canConfirm: boolean,
): boolean {
  return (
    canConfirm &&
    phase === "open" &&
    view.answer === null &&
    view.send?.edit != null &&
    view.send.outcome === null
  );
}

/**
 * What the host last took from this device's editor on a card, kept while the editor is closed:
 * the revision its Save or Discard made, and the words a Save left there (`null` after Discard).
 */
export interface AvalonSendEditAck {
  readonly revision: number;
  readonly saved: AvalonSendEditDraft | null;
}

/**
 * Edit pressed: the stored words, bound to the card as it is now. Until the card's update for
 * this device's last Save or Discard arrives, bound instead to the revision that made, over the
 * words it left, so a Discard there resets the right card.
 */
export function avalonSendEditStart(
  view: AvalonChoiceCardView,
  ack: AvalonSendEditAck | null = null,
): AvalonSendEditing | null {
  if (view.send?.edit == null) return null;
  if (ack === null || ack.revision <= view.revision)
    return {
      revision: view.revision,
      opened: view.send.edit,
      draft: view.send.edit,
      problem: null,
    };
  const words = ack.saved ?? view.send.edit;
  return {
    revision: ack.revision,
    opened: words,
    draft: words,
    problem: null,
    ...(ack.saved === null ? {} : { saved: true as const }),
  };
}

/** "Edited by you", or by name on another's card: shown on a mail card while it holds a saved edit. */
export function avalonSendEditedLine(
  view: Pick<AvalonChoiceCardView, "send">,
  viewerPersonId: AvalonPersonId | null,
): string | null {
  const edited = view.send?.edited ?? null;
  if (edited === null) return null;
  return `Edited by ${edited.personId === viewerPersonId ? "you" : edited.name}`;
}

/** Whether the words differ from what the editor opened with. */
export function avalonSendEditUnsaved(editing: AvalonSendEditing): boolean {
  const { opened, draft } = editing;
  return (
    opened.to !== draft.to ||
    opened.cc !== draft.cc ||
    opened.subject !== draft.subject ||
    opened.body !== draft.body
  );
}

/** What the editor is doing: nothing, or waiting on the host for one of its three buttons. */
export type AvalonSendEditBusy = "saving" | "sending" | "discarding" | null;
export interface AvalonSendEditButton {
  readonly label: string;
  readonly disabled: boolean;
}

/**
 * The editor's buttons, Save, Send edited mail and Discard edits, and the line above them. A card
 * that no longer takes edits (`open` false) keeps unsaved words on screen, with only Discard.
 */
export function avalonSendEditControls(
  editing: AvalonSendEditing,
  view: Pick<AvalonChoiceCardView, "revision">,
  busy: AvalonSendEditBusy,
  open: boolean,
  /** Send waits for the sent-mail tick (`avalonSendCheckPending`). */
  unchecked = false,
): {
  readonly save: AvalonSendEditButton;
  readonly send: AvalonSendEditButton;
  readonly discard: AvalonSendEditButton;
  readonly notice: string | null;
} {
  const takes = busy === null && open && avalonSendEditBound(editing, view).ready;
  return {
    save: {
      label: busy === "saving" ? AVALON_SEND_EDIT_COPY.saving : AVALON_SEND_EDIT_COPY.save,
      disabled: !takes,
    },
    send: {
      label: busy === "sending" ? AVALON_SEND_EDIT_COPY.sending : AVALON_SEND_EDIT_COPY.send,
      disabled: !takes || unchecked,
    },
    discard: {
      label:
        busy === "discarding" ? AVALON_SEND_EDIT_COPY.discarding : AVALON_SEND_EDIT_COPY.discard,
      disabled: busy !== null,
    },
    notice: open ? null : AVALON_SEND_EDIT_COPY.closed,
  };
}

/** Whether the editor stays on screen: while the card takes edits, or it holds unsaved words. */
export function avalonSendEditShown(editing: AvalonSendEditing | null, open: boolean): boolean {
  return editing !== null && (open || avalonSendEditUnsaved(editing));
}

/**
 * Leaving the chat or the app with unsaved words saves them, bound as Save is: a card that
 * changed since refuses, and one the host already said changed is left for the person to choose.
 */
export function avalonSendEditLeaveSaves(
  editing: AvalonSendEditing | null,
  busy: AvalonSendEditBusy,
  open: boolean,
): editing is AvalonSendEditing {
  return (
    editing !== null &&
    busy === null &&
    open &&
    editing.stale !== true &&
    avalonSendEditUnsaved(editing)
  );
}

const addresses = (typed: string) => typed.split(/[,;\s]+/u).filter((one) => one !== "");

/**
 * What Send carries: the card the editor opened on, until the host says that card changed. Then it
 * is dead: the editor shows the card's From again beside Send (`review`), and Send waits (`ready`)
 * for the newer card and carries the one on screen beside it, as an ordinary tap does.
 */
export function avalonSendEditBound(
  editing: AvalonSendEditing,
  view: Pick<AvalonChoiceCardView, "revision">,
): { readonly revision: number; readonly ready: boolean; readonly review: boolean } {
  return editing.stale === true
    ? { revision: view.revision, ready: view.revision !== editing.revision, review: true }
    : { revision: editing.revision, ready: true, review: false };
}

/** The edited mail as the host takes it, for the card Send is bound to; the host checks it. */
export function avalonSendEditInput(
  view: Pick<AvalonChoiceCardView, "orgId" | "widgetId" | "revision">,
  editing: AvalonSendEditing,
  clientActionId: string,
  checkedSent: AvalonSendTry | null = null,
): AvalonConnectionSendEditedInput {
  return {
    orgId: view.orgId,
    widgetId: view.widgetId,
    revision: avalonSendEditBound(editing, view).revision,
    clientActionId,
    to: addresses(editing.draft.to),
    cc: addresses(editing.draft.cc),
    subject: editing.draft.subject,
    body: editing.draft.body,
    ...(checkedSent === null ? {} : { checkedSent }),
  };
}

/** Saved on leaving: the editor stays as it was, bound to the card that now holds the words. */
export function avalonSendEditKept(
  editing: AvalonSendEditing,
  revision: number,
): AvalonSendEditing {
  return { revision, opened: editing.draft, draft: editing.draft, problem: null, saved: true };
}

const held = new Map<string, AvalonSendEditing>();
/** Which card's words a device holds: one per environment, person and card. */
export function avalonSendEditHeldKey(
  environmentId: string,
  viewerPersonId: AvalonPersonId | null,
  widgetId: string,
): string {
  return `${environmentId}\u0000${viewerPersonId ?? ""}\u0000${widgetId}`;
}
/** Words left unsaved on a card when its editor went away, kept in memory on this device. */
export function avalonSendEditHeld(key: string): AvalonSendEditing | null {
  return held.get(key) ?? null;
}
/** Keeps an editor's words until they are saved, sent or discarded; `null` lets them go. */
export function avalonSendEditHold(key: string, editing: AvalonSendEditing | null): void {
  if (editing === null) held.delete(key);
  else held.set(key, editing);
}

/** The words kept on the card without sending, for the card Save is bound to. */
export function avalonSendEditSaveInput(
  view: Pick<AvalonChoiceCardView, "orgId" | "widgetId" | "revision">,
  editing: AvalonSendEditing,
): AvalonConnectionSaveEditedInput {
  return {
    orgId: view.orgId,
    widgetId: view.widgetId,
    revision: avalonSendEditBound(editing, view).revision,
    edit: {
      to: addresses(editing.draft.to),
      cc: addresses(editing.draft.cc),
      subject: editing.draft.subject,
      body: editing.draft.body,
    },
  };
}

/**
 * Discard edits on an open card holding a saved edit, as shown or as the host acknowledged a save,
 * puts the agent's draft back on it, bound as Save is; otherwise it only closes the editor.
 */
export function avalonSendEditDiscardInput(
  view: Pick<AvalonChoiceCardView, "orgId" | "widgetId" | "revision" | "send">,
  editing: AvalonSendEditing,
  open: boolean,
): AvalonConnectionSaveEditedInput | null {
  // Bound past the card on screen, only what the host acknowledged says whether words are saved.
  const saved =
    editing.saved === true || (editing.revision <= view.revision && view.send?.edited != null);
  return !open || !saved
    ? null
    : {
        orgId: view.orgId,
        widgetId: view.widgetId,
        revision: avalonSendEditBound(editing, view).revision,
        edit: null,
      };
}

const isAvalonChatError = Schema.is(AvalonChatError);
/** Why the edited mail didn't go: the host's own sentence where it gave one. */
export function avalonSendEditFailure(cause: unknown): string {
  return isAvalonChatError(cause) && cause.reason !== "disabled" && cause.message.trim() !== ""
    ? cause.message.trim()
    : avalonActionFailureNotice(cause).text;
}

/**
 * A refused send keeps every typed word. The host's "this card changed" marks the card that press
 * carried (`view` is the card as it was at the press) as dead, so the next Send is for a newer one.
 */
export function avalonSendEditRefused(
  editing: AvalonSendEditing,
  view: Pick<AvalonChoiceCardView, "revision">,
  cause: unknown,
): AvalonSendEditing {
  const problem = avalonSendEditFailure(cause);
  const gone = isAvalonChatError(cause) ? cause.mayHaveGone : undefined;
  const next =
    gone === undefined ? { ...editing, problem } : { ...editing, problem, mayHaveGone: gone };
  return isAvalonChatError(cause) && cause.reason === "widget_changed"
    ? { ...next, revision: avalonSendEditBound(editing, view).revision, stale: true }
    : next;
}

type AvalonChoiceSend<I, A> = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: I;
}) => Promise<AtomCommandResult<A, unknown>>;

// The inline card: three parts a person reads top to bottom, and a settled card's one line.

type AvalonChoiceOption = AvalonChoiceCardView["options"][number];

export interface AvalonChoiceInlineView {
  readonly widgetId: AvalonChoiceCardView["widgetId"];
  readonly revision: number;
  /** Who asks, and the question in one line. */
  readonly ask: {
    readonly by: string | null;
    readonly question: string;
    /** A send card's "Email from …"; null on a plain question. */
    readonly heading: string | null;
  };
  /** What it is about: a send's labelled lines and words, or the question's detail. */
  readonly content: {
    readonly lines: ReadonlyArray<{ readonly label: string; readonly value: string }>;
    readonly text: string | null;
    /** A mail's words a person may change in place before Confirm; null on any other card. */
    readonly editable: AvalonSendEditDraft | null;
  };
  /** The yes and the no of a yes/no card, and every other choice. */
  readonly actions: {
    readonly confirm: AvalonChoiceOption | null;
    readonly decline: AvalonChoiceOption | null;
    readonly others: ReadonlyArray<AvalonChoiceOption>;
  };
}

export function avalonChoiceInlineView(view: AvalonChoiceCardView): AvalonChoiceInlineView {
  const confirm = view.options.find((option) => option.kind === "yes") ?? null;
  const decline = view.options.find((option) => option.kind === "no") ?? null;
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    ask: { by: view.askedBy, question: view.question, heading: view.send?.heading ?? null },
    content:
      view.send === null
        ? { lines: [], text: view.detail, editable: null }
        : { lines: view.send.lines, text: view.send.body, editable: view.send.edit },
    actions: {
      confirm,
      decline,
      others: view.options.filter((option) => option !== confirm && option !== decline),
    },
  };
}

/** The person changed the mail's words in place: Send then sends their words. */
export function avalonChoiceInlineDirty(
  original: AvalonSendEditDraft | null,
  edited: AvalonSendEditDraft | null,
): boolean {
  if (original === null || edited === null) return false;
  return (
    original.to !== edited.to ||
    original.cc !== edited.cc ||
    original.subject !== edited.subject ||
    original.body !== edited.body
  );
}

/** Shared copy: resolve each with the app's `m`. */
export const AVALON_CHOICE_INLINE_COPY = {
  dockHeading: {
    approval: msg("Review before confirming"),
    question: msg("Question for you"),
  },
  feedbackUnavailable: msg("This device can’t send feedback."),
  feedbackFailed: msg("Couldn’t send feedback."),
  replyInChat: msg("Reply in chat"),
  sendEdits: msg("Send with edits"),
} as const;

export type AvalonReviewStatusTone = "done" | "declined" | "failed" | "dismissed" | "lapsed";

/** A settled card folded to one line: what happened, and how it reads. */
export interface AvalonReviewStatusLine {
  readonly tone: AvalonReviewStatusTone;
  readonly text: string;
}

/**
 * The one line a settled, declined, dismissed or lapsed card folds to, built from the card's own
 * lines; null while it is open.
 */
export function avalonReviewStatusLine(
  view: AvalonChoiceCardView,
  viewerPersonId: AvalonPersonId | null,
  now: Date = avalonNow(),
): AvalonReviewStatusLine | null {
  const phase = avalonChoicePhase(view, now.getTime());
  if (phase === "open") return null;
  if (phase === "dismissed") {
    const dismissed = avalonChoiceDismissedLine(view, viewerPersonId);
    return { tone: "dismissed", text: dismissed?.text ?? AVALON_CHOICE_DISMISS_COPY.dismissed };
  }
  if (phase === "expired")
    return { tone: "lapsed", text: avalonChoiceClosedLine(view, viewerPersonId, now) };
  const outcome = view.send?.outcome ?? null;
  if (outcome?.tone === "error") return { tone: "failed", text: outcome.text };
  const chosen = view.options.find((option) => option.id === view.answer?.optionId);
  const text =
    (view.outcome === null
      ? avalonChoiceDecidedLine(view, viewerPersonId)
      : saysOnlyChoice(view)
        ? line(view.outcome.text)
        : (outcome?.text ?? view.outcome.title)) ??
    outcome?.text ??
    avalonChoiceOutcomeSentence(view.answer?.label ?? "", view.answer?.personId === viewerPersonId);
  return {
    tone: chosen?.kind === "no" || view.outcome?.refused === true ? "declined" : "done",
    text,
  };
}

/** The folded line's two halves. What came of a tap says it all, so what was asked isn't said beside it. */
export function avalonReviewStatusSaid(
  view: AvalonChoiceCardView,
  line: AvalonReviewStatusLine,
  said: {
    readonly question: string;
    readonly ended: string | null;
    readonly undone: string | null;
  },
): { readonly status: string; readonly summary: string | null } {
  const answer = view.send?.answer;
  if (answer?.warn === true) return { status: answer.text, summary: said.question };
  if (said.undone !== null) return { status: said.undone, summary: said.question };
  const isOutcome =
    view.outcome !== null && (said.ended === null || said.ended === view.outcome.text);
  const status = said.ended ?? line.text;
  // "Set" or "Started" alone leaves out who and when, which its text says.
  const bare = isOutcome && status === view.outcome?.title && !status.includes(" ");
  return { status, summary: bare ? view.outcome.text : isOutcome ? null : said.question };
}

/**
 * How a card ended, where cards that ended alike fold together; null while it is open, and for one
 * that stays in sight: it failed, was refused, warns, or can still be undone.
 */
export function avalonSettledTone(
  view: AvalonChoiceCardView,
): "done" | "declined" | "lapsed" | null {
  if (view.undo !== null || view.outcome?.refused === true || view.send?.answer?.warn === true)
    return null;
  // Closed or answered by the host: one that only ran out of time here is still its own.
  const tone = avalonReviewStatusLine(view, null, new Date(0))?.tone;
  return tone === "done" || tone === "declined" || tone === "lapsed" ? tone : null;
}

const SETTLED_RUN_COPY = {
  done: (count: number) => msg`${{ count }} done`,
  declined: (count: number) => msg`${{ count }} turned down`,
  lapsed: (count: number) => msg`${{ count }} closed`,
} as const;

/** The one line cards answered one after another fold to: how many, then what each was. */
export function avalonSettledRunLine(
  widgets: ReadonlyArray<AvalonWidget | undefined>,
  resolve: M = mSource,
): {
  readonly tone: AvalonReviewStatusTone;
  readonly status: string;
  readonly summary: string;
} | null {
  const views = widgets.flatMap((widget) => {
    const view = widget === undefined ? null : avalonChoiceCardView(widget);
    return view === null ? [] : [view];
  });
  const tone = views[0] === undefined ? null : avalonSettledTone(views[0]);
  if (tone === null) return null;
  const said = views
    .map((view) => {
      const { outcome } = view;
      const to = view.send?.edit?.to;
      if (to) return to;
      if (tone !== "done" || outcome === null || saysOnlyChoice(view)) return view.question;
      // "Recorded" alone leaves out what was, which its text says.
      return outcome.title.includes(" ") ? outcome.title : outcome.text;
    })
    .map(line);
  // "Marked paid: Rent · Desk": what they all begin with is said once.
  const same = /^[^:]+: /u.exec(said[0] ?? "")?.[0] ?? "";
  const rest = said.every((one) => one.startsWith(same))
    ? said.map((one, at) => (at === 0 ? one : one.slice(same.length)))
    : said;
  return {
    tone,
    status: resolve(SETTLED_RUN_COPY[tone](views.length)),
    summary: [...new Set(rest)].join(" · "),
  };
}

/** Whether an ended card's words only say again what its line and its details do. */
export const avalonSettledRepeats = (
  view: Pick<AvalonChoiceCardView, "outcome" | "detail">,
  words: string | null,
) =>
  words !== null &&
  view.outcome !== null &&
  view.detail !== null &&
  (words === view.outcome.title || words.startsWith(`${view.outcome.title} (`));

export type AvalonChoiceCardStatus =
  | (AvalonCardStatus & {
      readonly optionId: string;
      /** The host refused the tap as settled or changed: no answers until its newer card arrives. */
      readonly behind?: true;
    })
  | null;

export const AVALON_CARD_REREAD_COPY = {
  checking: "Checking where this question stands…",
  settled: "This question is already settled.",
} as const;

/** What a card keeps between renders outside React: its tap queue and the tick a press reads. */
export interface AvalonChoiceCardTaps {
  queue: ReturnType<typeof createAvalonCardActions<AvalonChoiceCardView, string>> | null;
  ticked: AvalonSendTry | null;
}
export const avalonChoiceCardTaps = (): AvalonChoiceCardTaps => ({ queue: null, ticked: null });

/**
 * What a choice card's taps do, the same on every client: each app holds the state and draws it.
 */
export function avalonChoiceCardActions(options: {
  readonly choice: AvalonChoiceCardView;
  readonly environmentId: EnvironmentId;
  readonly newId: () => string;
  /** Made once per card (`avalonChoiceCardTaps`): a press reads the tick when it posts. */
  readonly taps: AvalonChoiceCardTaps;
  readonly heldKey: string;
  readonly state: {
    readonly pending: string | null;
    readonly switching: boolean;
    /** The editor as shown (`avalonSendEditShown`), else null. */
    readonly editing: AvalonSendEditing | null;
    readonly editBusy: AvalonSendEditBusy;
    readonly editable: boolean;
    readonly ticked: AvalonSendTry | null;
    readonly nowMs: number;
  };
  readonly commands: {
    readonly post: AvalonChoiceSend<AvalonWidgetsActInput, unknown>;
    readonly setSendFrom: AvalonChoiceSend<
      AvalonConnectionSetSendFromInput,
      AvalonConnectionSetSendFrom
    >;
    readonly sendEdited: AvalonChoiceSend<
      AvalonConnectionSendEditedInput,
      AvalonConnectionSendEdited
    >;
    readonly saveEdited: AvalonChoiceSend<
      AvalonConnectionSaveEditedInput,
      AvalonConnectionSaveEdited
    >;
  };
  readonly set: {
    readonly pending: (pending: string | null) => void;
    readonly lastStatus: (status: AvalonChoiceCardStatus) => void;
    readonly switching: (switching: boolean) => void;
    readonly switchProblem: (problem: string | null) => void;
    readonly editBusy: (busy: AvalonSendEditBusy) => void;
    readonly editing: (editing: AvalonSendEditing | null) => void;
    readonly ack: (ack: AvalonSendEditAck) => void;
    readonly ticked: (ticked: AvalonSendTry | null) => void;
  };
}) {
  const { choice, environmentId, taps, state, commands, set } = options;
  const shownEdit = state.editing;
  const editBound = shownEdit === null ? null : avalonSendEditBound(shownEdit, choice);
  const warnedView = avalonSendEditWarned(choice, shownEdit, new Date(state.nowMs));

  /** The person ticked they checked the sent mail, for the try the warning beside it names. */
  const tick = (next: boolean) => {
    taps.ticked = next ? avalonSendTry(warnedView) : null;
    set.ticked(taps.ticked);
  };
  const press = async (optionId: string) => {
    if (state.pending !== null) return;
    if (taps.queue === null)
      taps.queue = createAvalonCardActions<AvalonChoiceCardView, string>({
        newId: options.newId,
        // Undo is only on an answered card, where no option takes a tap: an open card's option
        // of that id is sent as itself.
        toInput: (view, optionId, id) =>
          isDismissAction(optionId)
            ? avalonChoiceDismissInput(view, optionId === AVALON_CHOICE_UNDISMISS_ACTION, id)
            : optionId === AVALON_CHOICE_UNDO_ACTION && view.answer !== null
              ? avalonChoiceUndoInput(view, id)
              : avalonChoiceActInput(view, optionId, id, avalonSendTicked(view, taps.ticked)),
        failureNotice: avalonChoiceFailureNotice,
        post: async (input) => {
          const result = await commands.post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      });
    const revision = choice.revision;
    const outcome = await taps.queue(choice, optionId, () => {
      set.pending(optionId);
      set.lastStatus(null);
    });
    if (outcome.status === "ignored") return;
    set.pending(null);
    // The host's newer card reaches this chat's stream; until then it takes no answer here.
    if (outcome.status === "failed" && outcome.behind === true)
      return set.lastStatus({
        revision,
        optionId,
        notice:
          optionId === AVALON_CHOICE_UNDO_ACTION
            ? outcome.notice
            : { kind: "stale", text: AVALON_CARD_REREAD_COPY.settled },
        holding: false,
        behind: true,
      });
    set.lastStatus(
      outcome.status === "failed"
        ? { revision, optionId, notice: outcome.notice, holding: false }
        : { revision, optionId, notice: null, holding: true },
    );
  };

  const pickFrom = async (choiceId: string) => {
    if (state.switching || state.pending !== null) return;
    set.switching(true);
    set.switchProblem(null);
    const failed = await avalonConnectionChange(
      commands.setSendFrom({
        environmentId,
        input: {
          orgId: choice.orgId,
          widgetId: choice.widgetId,
          revision: choice.revision,
          choice: choiceId,
        },
      }),
      "change who it's from",
    );
    set.switching(false);
    set.switchProblem(failed);
  };

  /** The editor after the host answered: words it refused stay on this device until let go. */
  const settle = (next: AvalonSendEditing | null, kept: AvalonSendEditing | null = next) => {
    avalonSendEditHold(options.heldKey, kept);
    set.editing(next);
  };
  const sendEdit = async () => {
    if (shownEdit === null || state.editBusy !== null || editBound?.ready !== true) return;
    set.editBusy("sending");
    const result = await commands.sendEdited({
      environmentId,
      input: avalonSendEditInput(
        choice,
        shownEdit,
        options.newId(),
        avalonSendTicked(warnedView, state.ticked),
      ),
    });
    set.editBusy(null);
    settle(
      AsyncResult.isFailure(result)
        ? avalonSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result))
        : null,
    );
  };
  /** Save closes the editor; a save on leaving keeps it open over the saved card. */
  const saveEdit = async (stay = false) => {
    if (shownEdit === null || state.editBusy !== null || editBound?.ready !== true) return;
    if (!avalonSendEditUnsaved(shownEdit)) return settle(null);
    set.editBusy("saving");
    const result = await commands.saveEdited({
      environmentId,
      input: avalonSendEditSaveInput(choice, shownEdit),
    });
    set.editBusy(null);
    if (AsyncResult.isFailure(result))
      return settle(avalonSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result)));
    set.ack({ revision: result.value.revision, saved: shownEdit.draft });
    settle(stay ? avalonSendEditKept(shownEdit, result.value.revision) : null, null);
  };
  const discardEdit = async () => {
    if (shownEdit === null || state.editBusy !== null) return;
    const input = avalonSendEditDiscardInput(choice, shownEdit, state.editable);
    if (input === null) return settle(null);
    set.editBusy("discarding");
    const result = await commands.saveEdited({ environmentId, input });
    set.editBusy(null);
    if (AsyncResult.isSuccess(result)) set.ack({ revision: result.value.revision, saved: null });
    settle(
      AsyncResult.isFailure(result)
        ? avalonSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result))
        : null,
    );
  };
  /** Dismiss posts nothing in the chat; its Undo opens the card again (`avalonChoiceDismissedLine`). */
  const dismiss = (undo = false) =>
    press(undo ? AVALON_CHOICE_UNDISMISS_ACTION : AVALON_CHOICE_DISMISS_ACTION);
  /** A settled card's Undo (`avalonChoiceUndoOffer`). */
  const undo = () => press(AVALON_CHOICE_UNDO_ACTION);
  return { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo };
}
