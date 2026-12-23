// oxlint-disable effecttsgo/global-date -- Pure view helpers format a mail thread's date outside an Effect runtime.
import { mSource, msg, part, plural, select, type M } from "gt-i18n";
import {
  kinClaimText,
  kinMarkedParts,
  kinVisibleText,
  type KinShownPart,
} from "@t3tools/shared/kinShownText";
import { formatAttachmentSize } from "../state/attachments.ts";
import { kinNow } from "./kinNow.ts";
import {
  KIN_AGENT_INSTRUCTIONS_MAX,
  KIN_CHOICE_CARD_ACTION,
  KIN_CHOICE_DISMISS_ACTION,
  KIN_CHOICE_UNDISMISS_ACTION,
  KIN_CHOICE_UNDO_ACTION,
  KinChatError,
  type EnvironmentId,
  type KinConnectionSaveEdited,
  type KinConnectionSaveEditedInput,
  type KinConnectionSendEdited,
  type KinConnectionSendEditedInput,
  type KinConnectionSetSendFrom,
  type KinConnectionSetSendFromInput,
  KIN_CHOICE_CARD_TTL_MS,
  KinChoiceCardState,
  type KinPersonId,
  type KinSendAnswer,
  type KinSendCard,
  type KinSendTry,
  type KinWidget,
  type KinWidgetsActInput,
  formatKinWhen,
  kinApproveOpeningNote,
  kinChoiceActionNote,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { kinPersonWords } from "./kinAnswers.ts";
import { kinConnectionChange } from "./kinConnections.ts";
import { KIN_DOING } from "./kinGerund.ts";
import {
  type KinCardNotice,
  type KinCardStatus,
  createKinCardActions,
  kinActionFailureNotice,
} from "./kinDeferralPresentation.ts";
import { formatKinTime, kinSentences } from "./kinScreenState.ts";

const KIN_CHOICE_EXPIRED_TEXT = "This question expired. Answer in the chat instead.";
const KIN_CHOICE_REPLACED_TEXT = "Replaced by a newer one.";
const kinChoiceReplacedText = (decided: { readonly name: string; readonly label: string }) =>
  `Replaced by a newer one, where ${decided.name} chose “${line(decided.label)}”.`;

export interface KinChoiceCardView {
  readonly orgId: KinWidget["orgId"];
  readonly widgetId: KinWidget["widgetId"];
  /** The card's message: its draft's outside pictures are that message's to sign. */
  readonly chatId: KinWidget["chatId"];
  readonly messageId: KinWidget["messageId"];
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
    readonly personId: KinPersonId;
  } | null;
  /** What the answer did, in the owner's words, on a card Kin asked itself. */
  readonly outcome: {
    readonly title: string;
    readonly text: string;
    /** Where what it made lives, to open from the card: a list, in its place. */
    readonly open: KinChoiceOpen | null;
    /** The Space it put live. */
    readonly space: string | null;
    /** Spaces that went live with nobody but owners in them. */
    readonly unheld: ReadonlyArray<string>;
    /** The tap did nothing: nobody chose, and nothing waits to be approved. */
    readonly refused: boolean;
  } | null;
  /** Who settled it, by name then; null from a host that doesn't say. */
  readonly decidedBy: NonNullable<KinChoiceCardState["decidedBy"]> | null;
  /** What the answer did that its tapper or an owner can reverse, in the host's words. */
  readonly undo: { readonly label: string; readonly line: string } | null;
  /** Who undid what a default Kin took, by name then, and when; null on any other card. */
  readonly undone: {
    readonly personId: KinPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
  /** What a send card would send, in full: shown instead of `detail`. */
  readonly send: KinSendView | null;
  /** Whom the card asks, when the host named them; null on legacy cards. */
  readonly addressedTo: KinChoiceCardState["addressedTo"] | null;
  /** A teammate's draft sent up for approval: rendered as a doc is, instead of `detail`. */
  readonly draft: KinChoiceDraftView | null;
  /** Who it asks: only they see Dismiss, and the host decides. */
  readonly awaiting: ReadonlyArray<KinPersonId>;
  /** Set while the person it asked dismissed it without choosing: who, by name then, and when. */
  readonly dismissed: {
    readonly codingAgent?: true;
    readonly personId: KinPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
  /** When an unanswered card stops taking taps; the host refuses later ones. */
  readonly expiresAtMs: number;
  readonly closed: boolean;
  /** What a closed or expired card says instead of its buttons (`kinChoiceClosedLine`). */
  readonly closedText: string;
  /** Set when nobody answered by its day and it lapsed: who was asked, by name then, and when. */
  readonly lapsed: {
    readonly personId: KinPersonId;
    readonly name: string;
    readonly atMs: number;
  } | null;
}

export type KinChoiceOpen = NonNullable<NonNullable<KinChoiceCardState["outcome"]>["open"]>;

export const KIN_CHOICE_OPEN_LABEL = "Open";

export interface KinChoiceDraftView {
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

export const KIN_CHOICE_DRAFT_COPY = { showAll: "Show all", showLess: "Show less" } as const;

const DRAFT_FOLD_LINES = 12;
const DRAFT_PREVIEW_LINES = 8;

/** The draft's place in the card's detail, which carries it for older clients. */
function choiceDraft(
  detail: string | null,
  draft: string | undefined,
  doc: KinChoiceCardState["draftDoc"],
  refused: boolean,
): KinChoiceDraftView | null {
  if (draft === undefined || detail === null) return null;
  const at = detail.indexOf(draft);
  if (at < 0) return null;
  const around = (text: string) => (text.trim() === "" ? null : text.trim());
  // Refused, there is nothing to approve, so no line asks for it to be read first.
  const note = doc === undefined || !refused ? null : kinApproveOpeningNote(doc.key);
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

export interface KinSendView {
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
  readonly fromChoices: ReadonlyArray<KinSendFromChoice>;
  readonly attachments: ReadonlyArray<{ readonly name: string; readonly detail: string }>;
  /** An attached invoice says nothing about how to pay: what is missing and where to add it. */
  readonly noBank: string | null;
  /** A mail's body folds under Read the whole email on a phone, so who, what and Confirm fit. */
  readonly folds: boolean;
  /** After the tap: "Sending…", "Sent", or why it wasn't sent. */
  readonly outcome: { readonly tone: "pending" | "ok" | "error"; readonly text: string } | null;
  /** A held call's answer: where it went beyond this chat, or, as a warning, why it went nowhere. */
  readonly answer: { readonly warn: boolean; readonly text: string } | null;
  /** A mail's words as stored, which a person may change before it goes; null on other cards. */
  readonly edit: KinSendEditDraft | null;
  /** Who saved the words shown over the agent's draft; null while they are the agent's. */
  readonly edited: { readonly personId: KinPersonId; readonly name: string } | null;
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
  readonly call: KinSendCall | null;
}

/**
 * A call as a person approves it. `tool` is the tool's own name, which the service can't dress
 * up, so it always shows; `says` is the service's description of it, its claim and never fact:
 * the card draws `label` as its own words and `claim` apart, inside quotation marks it draws.
 */
export interface KinSendCall {
  /** On a teammate's held ask: who asked, and while it waits, why an owner or co-owner decides. */
  readonly askedBy: string | null;
  readonly service: string;
  readonly tool: string;
  readonly says: { readonly label: string; readonly claim: string } | null;
  /** One labelled line each; null when the arguments aren't an object (the body shows instead). */
  readonly args: ReadonlyArray<KinSendArg> | null;
  /** "12 details", above the list, so a person knows how many there are before any scroll. */
  readonly count: string;
}

/** One of a call's arguments as a person reads it; a long one is clipped until pressed. */
export interface KinSendArg {
  /** The argument's own name, unique on the card. */
  readonly key: string;
  readonly label: string;
  /** The value as shown, each invisible character in it named, as "⟨U+202E⟩"; it is sent as is. */
  readonly value: string;
  readonly parts: ReadonlyArray<KinShownPart>;
  /** What a list or a group of fields holds, as "3 fields"; null on a plain value. */
  readonly inside: string | null;
  readonly long: boolean;
}

/** The words around a call's arguments. */
export const KIN_SEND_CALL_COPY = {
  moreBelow: msg("More below"),
} as const;

/** "create_invoice" or "createInvoice" read "Create invoice". */
function kinPlainName(name: string): string {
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

const argText = (value: unknown): string =>
  value === null
    ? "None"
    : typeof value === "string"
      ? value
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
function kinCallArgs(body: string, resolve: M): ReadonlyArray<KinSendArg> | null {
  const args = parseArgs(body);
  if (args === null || typeof args !== "object" || Array.isArray(args)) return null;
  const named = Object.entries(args).map(([key, value]) => {
    const own = kinVisibleText(key) || key;
    return { key, own, plain: kinPlainName(own) || own, value };
  });
  return named.map(({ key, own, plain, value }) => {
    const parts = kinMarkedParts(argText(value));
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
export interface KinSendEditDraft {
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly body: string;
}

export const KIN_SEND_EDIT_COPY = {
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

export const KIN_SEND_COPY = {
  noBank:
    "The company has no bank details yet, so this invoice doesn't say how to pay. Add them on your computer, in Settings → Company details, then make its PDF again.",
  readAll: "Read the whole email",
  hideAll: "Hide the email",
} as const;

/** The tick a card for a mail that may already have gone needs before its Confirm. */
export const KIN_SEND_CHECKED = "I've checked the sent mail";

/**
 * "A mail “Quarterly figures” to ravi@… at 9:52 AM may already have gone…"; once Kin found it in
 * the account's sent mail (`seenInSentAt`), when it went and that the tick sends a second copy.
 * A try from a host that names no subject reads as "an earlier try at this mail".
 */
export function kinMayHaveGoneLine(
  sendTry: Pick<KinSendTry, "at" | "seenInSentAt" | "subject" | "to" | "draftLeft">,
  now: Date = new Date(),
  resolve: M = mSource,
): string {
  const line = kinMayHaveGoneSentence(sendTry, now, resolve);
  return sendTry.draftLeft === true && sendTry.seenInSentAt === undefined
    ? `${line} ${resolve(msg("If it didn't go, an unsent copy may still be in the mailbox's Drafts; delete it there so it doesn't go by mistake."))}`
    : line;
}

function kinMayHaveGoneSentence(
  sendTry: Pick<KinSendTry, "at" | "seenInSentAt" | "subject" | "to">,
  now: Date,
  resolve: M,
): string {
  const at = new Date(sendTry.seenInSentAt ?? sendTry.at);
  const day = at.toDateString() === now.toDateString() ? "today" : "other";
  const time = formatKinWhen(at, day === "today" ? "time" : "dayTime");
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
export interface KinSendEditing {
  readonly revision: number;
  /** The card's words when the editor opened: leaving with these unchanged keeps nothing. */
  readonly opened: KinSendEditDraft;
  readonly draft: KinSendEditDraft;
  /** The host's last refusal, shown under the fields. */
  readonly problem: string | null;
  /** The host refused `revision` as changed: Send waits for the card as it is now. */
  readonly stale?: true;
  /** The host acknowledged a save at `revision`: the card holds these words, whatever it shows yet. */
  readonly saved?: true;
  /** The try the host refused these typed words for, until it is ticked; the card's is its own. */
  readonly mayHaveGone?: KinSendTry;
}

export interface KinSendFromChoice {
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
export function kinThreadDate(raw: string | null, now: Date = kinNow()): string | null {
  if (raw === null) return null;
  const at = new Date(raw.trim());
  return Number.isNaN(at.getTime()) || at.getTime() < Date.UTC(1995, 0, 1)
    ? null
    : formatKinTime(at, now);
}

/**
 * The quote's "On <date>, <who> wrote:" line as a person reads it, in the reader's zone: the
 * provider gives the raw header date, the same one as the thread box's.
 */
/**
 * An address line in pieces that may each start a new line: after "@" and each dot of an email,
 * so a long address breaks there rather than mid-word. Joined back, it is the line unchanged.
 */
export function kinAddressPieces(value: string): ReadonlyArray<string> {
  return value
    .split(/(\s+)/u)
    .flatMap((word) => (word.includes("@") ? word.split(/(?<=[@.])(?=[^.])/u) : [word]));
}

export function kinQuotedInZone(quoted: string, raw: string | null): string {
  if (raw === null || !quoted.startsWith(`On ${raw}, `)) return quoted;
  const at = new Date(raw.trim());
  if (Number.isNaN(at.getTime()) || at.getTime() < Date.UTC(1995, 0, 1)) return quoted;
  const day = formatKinWhen(at, "dayYear");
  const time = formatKinWhen(at, "time");
  return `On ${day} at ${time}, ${quoted.slice(`On ${raw}, `.length)}`;
}

function kinSendView(
  send: KinSendCard,
  now: Date,
  confirmId: string | null,
  settled: boolean,
  resolve: M,
): KinSendView {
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
        : { ...send.thread, date: kinThreadDate(send.thread.date, now) },
    body: send.body,
    quoted: send.quoted == null ? null : kinQuotedInZone(send.quoted, send.thread?.date ?? null),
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
      detail: [file.label, formatAttachmentSize(file.bytes, undefined, undefined)]
        .filter((part) => part !== null)
        .join(" · "),
    })),
    noBank: send.attachments.some((file) => file.bankMissing === true)
      ? KIN_SEND_COPY.noBank
      : null,
    folds: send.action === "email" || send.action === "reply",
    outcome:
      send.outcome === null
        ? null
        : send.outcome.state === "sending"
          ? { tone: "pending", text: "Sending…" }
          : send.outcome.state === "sent"
            ? { tone: "ok", text: send.action === "event" ? "Saved and invitations sent" : "Sent" }
            : // Kin's reason says what happened, including "may or may not have gone".
              {
                tone: "error",
                text: send.outcome.reason ?? "Not sent: Avalon Flow couldn't send it.",
              },
    answer:
      send.outcome?.answer === undefined ? null : kinSendAnswerLine(send.outcome.answer, resolve),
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
            line: kinMayHaveGoneLine(send.mayHaveGone, now, resolve),
            tryId: send.mayHaveGone.tryId,
            at: send.mayHaveGone.at,
            confirmId,
          },
    call:
      send.action === "call" && send.calendarDelete !== true
        ? kinSendCall(send, settled, resolve)
        : null,
  };
}

/** Where a held call's answer went, or why its confirmer got none, in the reader's language. */
function kinSendAnswerLine(
  answer: KinSendAnswer,
  resolve: M = mSource,
): { readonly warn: boolean; readonly text: string } {
  const name = kinVisibleText(answer.name) || answer.name;
  const agent = kinVisibleText(answer.agent) || answer.agent;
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
function kinSendAskedBy(
  askedBy: NonNullable<KinSendCard["askedBy"]>,
  settled: boolean,
  resolve: M = mSource,
): string {
  const name = kinVisibleText(askedBy.name) || askedBy.name;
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

function kinSendCall(send: KinSendCard, settled: boolean, resolve: M): KinSendCall {
  const service = kinVisibleText(send.service) || send.service;
  // Cut again here: a card stored before the host cut at quotation marks shows the same claim.
  const claim = kinClaimText(send.does ?? "");
  const args = kinCallArgs(send.body, resolve);
  const count = args?.length ?? 0;
  return {
    askedBy: send.askedBy === undefined ? null : kinSendAskedBy(send.askedBy, settled, resolve),
    service,
    tool: kinVisibleText(send.subject) || send.subject,
    says: claim === "" ? null : { label: resolve(msg`${{ service }} says:`), claim },
    args,
    count: resolve(
      msg`${plural({ count }, { one: part`${{ count }} detail`, other: part`${{ count }} details` })}`,
    ),
  };
}

const decode = Schema.decodeUnknownOption(KinChoiceCardState);

/** A choice card's state as sent, for its blocks (`kinAskView`); null for any other card. */
export const kinChoiceCardState = (widget: Pick<KinWidget, "state">): KinChoiceCardState | null =>
  Option.getOrNull(decode(widget.state));

const sentTitle = (send: KinSendCard) =>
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
const callQuestion = (question: string, send: KinSendCard | undefined, resolve: M) => {
  if (send?.action !== "call" || send.calendarDelete === true) return question;
  const raw = `Run ${send.subject} on ${send.service}?`;
  const service = send.service;
  return question.startsWith(raw)
    ? `${resolve(msg`Do this in ${{ service }}?`)}${question.slice(raw.length)}`
    : question;
};
// The lead writes these, so they are shown as plain text on one line.
const line = (text: string) => text.replace(/\s+/g, " ").trim();

export function kinChoiceCardView(
  widget: KinWidget,
  now: Date = kinNow(),
  resolve: M = mSource,
): KinChoiceCardView | null {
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
  const note = kinChoiceActionNote(card.options);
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
      : kinSendView(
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
      card.answer !== null && card.outcome !== undefined
        ? line(card.outcome.title)
        : card.send?.outcome != null && card.send.outcome.state !== "sending"
          ? sentTitle(card.send)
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
        : Date.parse(widget.updatedAt) + KIN_CHOICE_CARD_TTL_MS,
    closed: widget.closedAt !== null,
    // A question closed unanswered says what became of it ("Went with “Draft it”.").
    decidedBy: card.decidedBy ?? null,
    closedText:
      card.replaced === true
        ? card.replacedBy?.decided === undefined
          ? KIN_CHOICE_REPLACED_TEXT
          : kinChoiceReplacedText(card.replacedBy.decided)
        : card.outcome !== undefined
          ? card.outcome.text
          : KIN_CHOICE_EXPIRED_TEXT,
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
export function kinChoiceClosedLine(
  view: Pick<KinChoiceCardView, "closedText" | "lapsed">,
  viewerPersonId: KinPersonId | null,
  now: Date = kinNow(),
): string {
  const { lapsed } = view;
  if (lapsed === null) return view.closedText;
  const at = new Date(lapsed.atMs);
  const when =
    at.toDateString() === now.toDateString() ? "today" : `on ${formatKinWhen(at, "day")}`;
  return `Lapsed ${when}: ${lapsed.personId === viewerPersonId ? "you" : lapsed.name} didn't answer.`;
}

export type KinChoicePhase = "open" | "answered" | "expired" | "dismissed";

/**
 * When a send card belongs to one specific teammate and someone else (such as an owner reading
 * a shared chat) is viewing it, returns that teammate's id so the client hides the tap buttons
 * and shows one plain line saying whose tap it is.
 */
export function kinSendTapOwner(
  choice: Pick<KinChoiceCardView, "send" | "addressedTo">,
  viewerPersonId: KinPersonId | null,
): KinPersonId | null {
  if (
    choice.send === null ||
    choice.addressedTo?.kind !== "person" ||
    viewerPersonId === null ||
    choice.addressedTo.personId === viewerPersonId
  )
    return null;
  return choice.addressedTo.personId;
}

export const KIN_SEND_TAP_OWNER_COPY = {
  onlyPerson: (name: string) => msg`Only ${{ name }} can confirm this.`,
  onlyMailboxOwner: msg("Only the person this was asked of can confirm this."),
} as const;

export function kinChoicePhase(view: KinChoiceCardView, nowMs: number): KinChoicePhase {
  if (view.answer !== null) return "answered";
  if (view.dismissed !== null) return "dismissed";
  return view.closed || nowMs >= view.expiresAtMs ? "expired" : "open";
}

export const KIN_CHOICE_DISMISS_COPY = {
  dismiss: "Dismiss",
  dismissName: "Dismiss this question without choosing",
  dismissed: "Dismissed",
  undo: "Undo",
  undoName: "Undo dismiss and show the question again",
} as const;

const DISMISS_NEGATIVE_OPTION = /^(?:cancel|decline|not now|dismiss)$/i;

const hasNegativeOption = (
  options: ReadonlyArray<{ readonly kind?: string | null; readonly label: string }> | undefined,
) =>
  options?.some(
    (option) => option.kind === "no" || DISMISS_NEGATIVE_OPTION.test(option.label.trim()),
  ) ?? false;

/**
 * Whether the viewer is offered Dismiss: an open card that asks them, not a Confirm for
 * something leaving the company or any card that already offers Cancel/Decline/Not now.
 */
export function kinChoiceDismissible(
  view: Pick<KinChoiceCardView, "send" | "awaiting"> & {
    readonly options?: ReadonlyArray<{ readonly kind?: string | null; readonly label: string }>;
  },
  phase: KinChoicePhase,
  viewerPersonId: KinPersonId | null,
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
export function kinChoiceDismissedLine(
  view: Pick<KinChoiceCardView, "dismissed">,
  viewerPersonId: KinPersonId | null,
): { readonly text: string; readonly undo: boolean } | null {
  const { dismissed } = view;
  if (dismissed === null) return null;
  const undo = dismissed.personId === viewerPersonId;
  return {
    text:
      undo && !dismissed.codingAgent
        ? KIN_CHOICE_DISMISS_COPY.dismissed
        : `Dismissed by ${dismissed.name}`,
    undo,
  };
}

/**
 * What the chosen option means, said as a sentence: "Go ahead" is "Going ahead.", "Let me change
 * it" is "You'll change it.", and anything else is the option's own words with a full stop.
 */
export function kinChoiceOutcomeSentence(label: string, chosenByViewer: boolean): string {
  const words = line(label).replace(/[.!…]+$/u, "");
  const letMe = /^let me (.+)$/iu.exec(words);
  if (letMe !== null) return `${chosenByViewer ? "You'll" : "They'll"} ${letMe[1]}.`;
  const [first = "", ...rest] = words.split(" ");
  const head =
    KIN_DOING[first.toLowerCase()] ?? `${first.charAt(0).toUpperCase()}${first.slice(1)}`;
  const said = [head, ...rest].join(" ");
  return said.endsWith("?") ? said : `${said}.`;
}

/**
 * Whether the card is answered, by the host or by this device's tap still on its way, and the
 * line that says so. A send card's own outcome ("Sent", "Not sent: …") already says it: no line.
 */
export function kinChoiceAnswered(
  view: KinChoiceCardView,
  viewerPersonId: KinPersonId | null,
  tappedLabel: string | null,
): { readonly text: string | null } | null {
  const text =
    view.outcome !== null
      ? view.outcome.text
      : view.answer !== null
        ? kinChoiceOutcomeSentence(view.answer.label, view.answer.personId === viewerPersonId)
        : tappedLabel !== null
          ? kinChoiceOutcomeSentence(tappedLabel, true)
          : null;
  if (text === null) return null;
  return { text: view.send?.outcome == null ? text : null };
}

/**
 * Who settled the card, under it: "Rhea Rao chose “Same terms”.", "Meera Shah sent it.". Null
 * while it is open, from a host that doesn't say, or for the viewer's own plain answer, which the
 * card already reads as theirs. A send's yes says "sent it" only once the host stored it sent.
 */
export function kinChoiceDecidedLine(
  view: Pick<KinChoiceCardView, "answer" | "decidedBy" | "outcome" | "send" | "options">,
  viewerPersonId: KinPersonId | null,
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
  const chosenLine = `${who} chose “${answer.label}”`;
  if (view.outcome !== null && view.outcome.title.replace(/\.+$/u, "") === chosenLine) return null;
  return `${chosenLine}.`;
}

/** "Undone by you at 9:52 AM.", or by name on another day: under a taken default's note. */
export function kinChoiceUndoneLine(
  view: Pick<KinChoiceCardView, "undone">,
  viewerPersonId: KinPersonId | null,
  now: Date = kinNow(),
): string | null {
  const { undone } = view;
  if (undone === null) return null;
  const at = new Date(undone.atMs);
  const who = undone.personId === viewerPersonId ? "you" : undone.name;
  const when =
    at.toDateString() === now.toDateString()
      ? `at ${formatKinWhen(at, "time")}`
      : `on ${formatKinWhen(at, "dayTime")}`;
  return `Undone by ${who} ${when}.`;
}

/**
 * A settled card's Undo for this viewer: shown to a current owner or co-owner only (unknown kind
 * offers it; the host decides), held while a tap is on its way, with the host's refusal under it.
 */
export function kinChoiceUndoOffer(
  view: Pick<KinChoiceCardView, "undo" | "answer">,
  viewer: { readonly ownerLevel: boolean | undefined; readonly canAct: boolean },
  tap: { readonly pending: string | null; readonly status: KinChoiceCardStatus },
): {
  readonly label: string;
  readonly line: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly notice: KinCardNotice | null;
} | null {
  const { undo, answer } = view;
  if (undo === null || answer === null || !viewer.canAct) return null;
  if (viewer.ownerLevel === false) return null;
  const status = tap.status?.optionId === KIN_CHOICE_UNDO_ACTION ? tap.status : null;
  return {
    ...undo,
    busy: tap.pending === KIN_CHOICE_UNDO_ACTION || status?.holding === true,
    disabled: tap.pending !== null || status?.holding === true || status?.behind === true,
    notice: status?.notice ?? null,
  };
}

/** A settled card's Undo: no value, against the revision on screen. */
export function kinChoiceUndoInput(
  view: Pick<KinChoiceCardView, "widgetId" | "revision">,
  clientActionId: string,
): KinWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: KIN_CHOICE_UNDO_ACTION,
    clientActionId,
  };
}

/**
 * A card's spoken label. Where the group it labels hides its children from the screen reader
 * (the phone), `message` says a send card's words and the quote under them too.
 */
export function kinChoiceAccessibilityLabel(
  view: KinChoiceCardView,
  status: string | null,
  edited: string | null = null,
  spoken: { readonly message?: boolean } = {},
) {
  if (view.send !== null)
    return kinSentences([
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
  return kinSentences([
    view.outcome === null ? "Question" : null,
    view.askedBy,
    view.question,
    view.detail,
    status,
  ]);
}

/** The card's Dismiss, or its dismisser's Undo of it. */
export function kinChoiceDismissInput(
  view: Pick<KinChoiceCardView, "widgetId" | "revision">,
  undo: boolean,
  clientActionId: string,
): KinWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: undo ? KIN_CHOICE_UNDISMISS_ACTION : KIN_CHOICE_DISMISS_ACTION,
    clientActionId,
  };
}

const isDismissAction = (actionId: string) =>
  actionId === KIN_CHOICE_DISMISS_ACTION || actionId === KIN_CHOICE_UNDISMISS_ACTION;
/** Taps whose refusal the host words for the person: why it is settled, not theirs, or changed. */
const saysOwnRefusal = (actionId: string) =>
  isDismissAction(actionId) || actionId === KIN_CHOICE_UNDO_ACTION;

/** `checkedSent`: the try the person's sent-mail tick is for (`kinSendTicked`). */
export function kinChoiceActInput(
  view: Pick<KinChoiceCardView, "widgetId" | "revision">,
  optionId: string,
  clientActionId: string,
  checkedSent: KinSendTry | null = null,
): KinWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId: KIN_CHOICE_CARD_ACTION,
    value: optionId,
    clientActionId,
    ...(checkedSent === null ? {} : { checkedSent }),
  };
}

/**
 * The try a person's tick acknowledges on this card now: null once the warning names another try,
 * so a tick never carries over to a later one.
 */
export function kinSendTicked(
  view: Pick<KinChoiceCardView, "send">,
  ticked: KinSendTry | null,
): KinSendTry | null {
  const gone = view.send?.mayHaveGone ?? null;
  return gone !== null && gone.tryId === ticked?.tryId && gone.at === ticked.at ? ticked : null;
}

/** The try a card's warning names, to tick for. */
export function kinSendTry(view: Pick<KinChoiceCardView, "send">): KinSendTry | null {
  const gone = view.send?.mayHaveGone ?? null;
  return gone === null ? null : { tryId: gone.tryId, at: gone.at };
}

/**
 * The card as the tick beside an open editor reads it: the try the host refused the typed words
 * for, where it named one. The card's own warning stays about its saved words.
 */
export function kinSendEditWarned<V extends Pick<KinChoiceCardView, "send">>(
  view: V,
  editing: KinSendEditing | null,
  now: Date = new Date(),
): V {
  const gone = editing?.mayHaveGone;
  if (gone === undefined || view.send === null) return view;
  return {
    ...view,
    send: {
      ...view.send,
      mayHaveGone: {
        line: kinMayHaveGoneLine(gone, now),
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
export function kinSendCheckPending(
  view: Pick<KinChoiceCardView, "send">,
  ticked: KinSendTry | null,
  optionId?: string,
): boolean {
  const gone = view.send?.mayHaveGone ?? null;
  return (
    gone !== null &&
    kinSendTicked(view, ticked) === null &&
    (optionId === undefined || optionId === gone.confirmId)
  );
}

/**
 * Why a choice tap was refused. A card Kin asked for itself (a receipt, a statement's currency)
 * refuses in the owner's words, such as "The figures changed…", so those are shown as said.
 */
export function kinChoiceFailureNotice(cause: KinChatError, actionId?: string): KinCardNotice {
  const said = cause.message.trim();
  // A refused Dismiss or Undo says why in the host's words: settled since, or not theirs.
  if (actionId !== undefined && saysOwnRefusal(actionId) && kinPersonWords(said))
    return { kind: cause.reason === "widget_changed" ? "stale" : "error", text: said };
  if ((cause.reason === "conflict" || cause.reason === "widget_changed") && said !== "")
    return { kind: cause.reason === "conflict" ? "error" : "stale", text: said };
  // Kin can't send it until the person acts, such as a mail account signing in again: said as is.
  if (cause.reason === "unavailable" && kinPersonWords(said)) return { kind: "error", text: said };
  return kinActionFailureNotice(cause);
}

/** Whether the card offers Edit: an unanswered mail card the viewer may confirm, not yet sent. */
export function kinSendEditOffered(
  view: KinChoiceCardView,
  phase: KinChoicePhase,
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
export interface KinSendEditAck {
  readonly revision: number;
  readonly saved: KinSendEditDraft | null;
}

/**
 * Edit pressed: the stored words, bound to the card as it is now. Until the card's update for
 * this device's last Save or Discard arrives, bound instead to the revision that made, over the
 * words it left, so a Discard there resets the right card.
 */
export function kinSendEditStart(
  view: KinChoiceCardView,
  ack: KinSendEditAck | null = null,
): KinSendEditing | null {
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
export function kinSendEditedLine(
  view: Pick<KinChoiceCardView, "send">,
  viewerPersonId: KinPersonId | null,
): string | null {
  const edited = view.send?.edited ?? null;
  if (edited === null) return null;
  return `Edited by ${edited.personId === viewerPersonId ? "you" : edited.name}`;
}

/** Whether the words differ from what the editor opened with. */
export function kinSendEditUnsaved(editing: KinSendEditing): boolean {
  const { opened, draft } = editing;
  return (
    opened.to !== draft.to ||
    opened.cc !== draft.cc ||
    opened.subject !== draft.subject ||
    opened.body !== draft.body
  );
}

/** What the editor is doing: nothing, or waiting on the host for one of its three buttons. */
export type KinSendEditBusy = "saving" | "sending" | "discarding" | null;
export interface KinSendEditButton {
  readonly label: string;
  readonly disabled: boolean;
}

/**
 * The editor's buttons, Save, Send edited mail and Discard edits, and the line above them. A card
 * that no longer takes edits (`open` false) keeps unsaved words on screen, with only Discard.
 */
export function kinSendEditControls(
  editing: KinSendEditing,
  view: Pick<KinChoiceCardView, "revision">,
  busy: KinSendEditBusy,
  open: boolean,
  /** Send waits for the sent-mail tick (`kinSendCheckPending`). */
  unchecked = false,
): {
  readonly save: KinSendEditButton;
  readonly send: KinSendEditButton;
  readonly discard: KinSendEditButton;
  readonly notice: string | null;
} {
  const takes = busy === null && open && kinSendEditBound(editing, view).ready;
  return {
    save: {
      label: busy === "saving" ? KIN_SEND_EDIT_COPY.saving : KIN_SEND_EDIT_COPY.save,
      disabled: !takes,
    },
    send: {
      label: busy === "sending" ? KIN_SEND_EDIT_COPY.sending : KIN_SEND_EDIT_COPY.send,
      disabled: !takes || unchecked,
    },
    discard: {
      label: busy === "discarding" ? KIN_SEND_EDIT_COPY.discarding : KIN_SEND_EDIT_COPY.discard,
      disabled: busy !== null,
    },
    notice: open ? null : KIN_SEND_EDIT_COPY.closed,
  };
}

/** Whether the editor stays on screen: while the card takes edits, or it holds unsaved words. */
export function kinSendEditShown(editing: KinSendEditing | null, open: boolean): boolean {
  return editing !== null && (open || kinSendEditUnsaved(editing));
}

/**
 * Leaving the chat or the app with unsaved words saves them, bound as Save is: a card that
 * changed since refuses, and one the host already said changed is left for the person to choose.
 */
export function kinSendEditLeaveSaves(
  editing: KinSendEditing | null,
  busy: KinSendEditBusy,
  open: boolean,
): editing is KinSendEditing {
  return (
    editing !== null &&
    busy === null &&
    open &&
    editing.stale !== true &&
    kinSendEditUnsaved(editing)
  );
}

const addresses = (typed: string) => typed.split(/[,;\s]+/u).filter((one) => one !== "");

/**
 * What Send carries: the card the editor opened on, until the host says that card changed. Then it
 * is dead: the editor shows the card's From again beside Send (`review`), and Send waits (`ready`)
 * for the newer card and carries the one on screen beside it, as an ordinary tap does.
 */
export function kinSendEditBound(
  editing: KinSendEditing,
  view: Pick<KinChoiceCardView, "revision">,
): { readonly revision: number; readonly ready: boolean; readonly review: boolean } {
  return editing.stale === true
    ? { revision: view.revision, ready: view.revision !== editing.revision, review: true }
    : { revision: editing.revision, ready: true, review: false };
}

/** The edited mail as the host takes it, for the card Send is bound to; the host checks it. */
export function kinSendEditInput(
  view: Pick<KinChoiceCardView, "orgId" | "widgetId" | "revision">,
  editing: KinSendEditing,
  clientActionId: string,
  checkedSent: KinSendTry | null = null,
): KinConnectionSendEditedInput {
  return {
    orgId: view.orgId,
    widgetId: view.widgetId,
    revision: kinSendEditBound(editing, view).revision,
    clientActionId,
    to: addresses(editing.draft.to),
    cc: addresses(editing.draft.cc),
    subject: editing.draft.subject,
    body: editing.draft.body,
    ...(checkedSent === null ? {} : { checkedSent }),
  };
}

/** Saved on leaving: the editor stays as it was, bound to the card that now holds the words. */
export function kinSendEditKept(editing: KinSendEditing, revision: number): KinSendEditing {
  return { revision, opened: editing.draft, draft: editing.draft, problem: null, saved: true };
}

const held = new Map<string, KinSendEditing>();
/** Which card's words a device holds: one per environment, person and card. */
export function kinSendEditHeldKey(
  environmentId: string,
  viewerPersonId: KinPersonId | null,
  widgetId: string,
): string {
  return `${environmentId}\u0000${viewerPersonId ?? ""}\u0000${widgetId}`;
}
/** Words left unsaved on a card when its editor went away, kept in memory on this device. */
export function kinSendEditHeld(key: string): KinSendEditing | null {
  return held.get(key) ?? null;
}
/** Keeps an editor's words until they are saved, sent or discarded; `null` lets them go. */
export function kinSendEditHold(key: string, editing: KinSendEditing | null): void {
  if (editing === null) held.delete(key);
  else held.set(key, editing);
}

/** The words kept on the card without sending, for the card Save is bound to. */
export function kinSendEditSaveInput(
  view: Pick<KinChoiceCardView, "orgId" | "widgetId" | "revision">,
  editing: KinSendEditing,
): KinConnectionSaveEditedInput {
  return {
    orgId: view.orgId,
    widgetId: view.widgetId,
    revision: kinSendEditBound(editing, view).revision,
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
export function kinSendEditDiscardInput(
  view: Pick<KinChoiceCardView, "orgId" | "widgetId" | "revision" | "send">,
  editing: KinSendEditing,
  open: boolean,
): KinConnectionSaveEditedInput | null {
  // Bound past the card on screen, only what the host acknowledged says whether words are saved.
  const saved =
    editing.saved === true || (editing.revision <= view.revision && view.send?.edited != null);
  return !open || !saved
    ? null
    : {
        orgId: view.orgId,
        widgetId: view.widgetId,
        revision: kinSendEditBound(editing, view).revision,
        edit: null,
      };
}

const isKinChatError = Schema.is(KinChatError);
/** Why the edited mail didn't go: the host's own sentence where it gave one. */
export function kinSendEditFailure(cause: unknown): string {
  return isKinChatError(cause) && cause.reason !== "disabled" && cause.message.trim() !== ""
    ? cause.message.trim()
    : kinActionFailureNotice(cause).text;
}

/**
 * A refused send keeps every typed word. The host's "this card changed" marks the card that press
 * carried (`view` is the card as it was at the press) as dead, so the next Send is for a newer one.
 */
export function kinSendEditRefused(
  editing: KinSendEditing,
  view: Pick<KinChoiceCardView, "revision">,
  cause: unknown,
): KinSendEditing {
  const problem = kinSendEditFailure(cause);
  const gone = isKinChatError(cause) ? cause.mayHaveGone : undefined;
  const next =
    gone === undefined ? { ...editing, problem } : { ...editing, problem, mayHaveGone: gone };
  return isKinChatError(cause) && cause.reason === "widget_changed"
    ? { ...next, revision: kinSendEditBound(editing, view).revision, stale: true }
    : next;
}

type KinChoiceSend<I, A> = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: I;
}) => Promise<AtomCommandResult<A, unknown>>;

// The inline card: three parts a person reads top to bottom, and a settled card's one line.

type KinChoiceOption = KinChoiceCardView["options"][number];

export interface KinChoiceInlineView {
  readonly widgetId: KinChoiceCardView["widgetId"];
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
    readonly editable: KinSendEditDraft | null;
  };
  /** The yes and the no of a yes/no card, and every other choice. */
  readonly actions: {
    readonly confirm: KinChoiceOption | null;
    readonly decline: KinChoiceOption | null;
    readonly others: ReadonlyArray<KinChoiceOption>;
  };
}

export function kinChoiceInlineView(view: KinChoiceCardView): KinChoiceInlineView {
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
export function kinChoiceInlineDirty(
  original: KinSendEditDraft | null,
  edited: KinSendEditDraft | null,
): boolean {
  if (original === null || edited === null) return false;
  return (
    original.to !== edited.to ||
    original.cc !== edited.cc ||
    original.subject !== edited.subject ||
    original.body !== edited.body
  );
}

export function kinChoiceLessonLine(reason: string): string | null {
  const line = `- ${reason.replace(/\s+/gu, " ")}`;
  return line.length > KIN_AGENT_INSTRUCTIONS_MAX ? null : line;
}

/** Shared copy: resolve each with the app's `m`. */
export const KIN_CHOICE_INLINE_COPY = {
  dockHeading: {
    approval: msg("Review before confirming"),
    question: msg("Question for you"),
  },
  feedbackUnavailable: msg("This device can’t send feedback."),
  feedbackFailed: msg("Couldn’t send feedback."),
  lessonFailed: msg("Lesson not saved"),
  lessonSaving: msg("Saving lesson…"),
  lessonSaved: msg("Lesson saved"),
  replyInChat: msg("Reply in chat"),
  sendEdits: msg("Send with edits"),
  why: msg("Why?"),
  whyHint: msg("Say why, so the agent learns for next time (optional)"),
} as const;

export type KinReviewStatusTone = "done" | "declined" | "failed" | "dismissed" | "lapsed";

/** A settled card folded to one line: what happened, and how it reads. */
export interface KinReviewStatusLine {
  readonly tone: KinReviewStatusTone;
  readonly text: string;
}

/**
 * The one line a settled, declined, dismissed or lapsed card folds to, built from the card's own
 * lines; null while it is open.
 */
export function kinReviewStatusLine(
  view: KinChoiceCardView,
  viewerPersonId: KinPersonId | null,
  now: Date = kinNow(),
): KinReviewStatusLine | null {
  const phase = kinChoicePhase(view, now.getTime());
  if (phase === "open") return null;
  if (phase === "dismissed") {
    const dismissed = kinChoiceDismissedLine(view, viewerPersonId);
    return { tone: "dismissed", text: dismissed?.text ?? KIN_CHOICE_DISMISS_COPY.dismissed };
  }
  if (phase === "expired")
    return { tone: "lapsed", text: kinChoiceClosedLine(view, viewerPersonId, now) };
  const outcome = view.send?.outcome ?? null;
  if (outcome?.tone === "error") return { tone: "failed", text: outcome.text };
  const chosen = view.options.find((option) => option.id === view.answer?.optionId);
  const text =
    kinChoiceDecidedLine(view, viewerPersonId) ??
    outcome?.text ??
    kinChoiceOutcomeSentence(view.answer?.label ?? "", view.answer?.personId === viewerPersonId);
  return {
    tone: chosen?.kind === "no" || view.outcome?.refused === true ? "declined" : "done",
    text,
  };
}

export type KinChoiceCardStatus =
  | (KinCardStatus & {
      readonly optionId: string;
      /** The host refused the tap as settled or changed: no answers until its newer card arrives. */
      readonly behind?: true;
    })
  | null;

export const KIN_CARD_REREAD_COPY = {
  checking: "Checking where this question stands…",
  settled: "This question is already settled.",
} as const;

/** What a card keeps between renders outside React: its tap queue and the tick a press reads. */
export interface KinChoiceCardTaps {
  queue: ReturnType<typeof createKinCardActions<KinChoiceCardView, string>> | null;
  ticked: KinSendTry | null;
}
export const kinChoiceCardTaps = (): KinChoiceCardTaps => ({ queue: null, ticked: null });

/**
 * What a choice card's taps do, the same on every client: each app holds the state and draws it.
 */
export function kinChoiceCardActions(options: {
  readonly choice: KinChoiceCardView;
  readonly environmentId: EnvironmentId;
  readonly newId: () => string;
  /** Made once per card (`kinChoiceCardTaps`): a press reads the tick when it posts. */
  readonly taps: KinChoiceCardTaps;
  readonly heldKey: string;
  readonly state: {
    readonly pending: string | null;
    readonly switching: boolean;
    /** The editor as shown (`kinSendEditShown`), else null. */
    readonly editing: KinSendEditing | null;
    readonly editBusy: KinSendEditBusy;
    readonly editable: boolean;
    readonly ticked: KinSendTry | null;
    readonly nowMs: number;
  };
  readonly commands: {
    readonly post: KinChoiceSend<KinWidgetsActInput, unknown>;
    readonly setSendFrom: KinChoiceSend<KinConnectionSetSendFromInput, KinConnectionSetSendFrom>;
    readonly sendEdited: KinChoiceSend<KinConnectionSendEditedInput, KinConnectionSendEdited>;
    readonly saveEdited: KinChoiceSend<KinConnectionSaveEditedInput, KinConnectionSaveEdited>;
  };
  readonly set: {
    readonly pending: (pending: string | null) => void;
    readonly lastStatus: (status: KinChoiceCardStatus) => void;
    readonly switching: (switching: boolean) => void;
    readonly switchProblem: (problem: string | null) => void;
    readonly editBusy: (busy: KinSendEditBusy) => void;
    readonly editing: (editing: KinSendEditing | null) => void;
    readonly ack: (ack: KinSendEditAck) => void;
    readonly ticked: (ticked: KinSendTry | null) => void;
  };
}) {
  const { choice, environmentId, taps, state, commands, set } = options;
  const shownEdit = state.editing;
  const editBound = shownEdit === null ? null : kinSendEditBound(shownEdit, choice);
  const warnedView = kinSendEditWarned(choice, shownEdit, new Date(state.nowMs));

  /** The person ticked they checked the sent mail, for the try the warning beside it names. */
  const tick = (next: boolean) => {
    taps.ticked = next ? kinSendTry(warnedView) : null;
    set.ticked(taps.ticked);
  };
  const press = async (optionId: string) => {
    if (state.pending !== null) return;
    if (taps.queue === null)
      taps.queue = createKinCardActions<KinChoiceCardView, string>({
        newId: options.newId,
        // Undo is only on an answered card, where no option takes a tap: an open card's option
        // of that id is sent as itself.
        toInput: (view, optionId, id) =>
          isDismissAction(optionId)
            ? kinChoiceDismissInput(view, optionId === KIN_CHOICE_UNDISMISS_ACTION, id)
            : optionId === KIN_CHOICE_UNDO_ACTION && view.answer !== null
              ? kinChoiceUndoInput(view, id)
              : kinChoiceActInput(view, optionId, id, kinSendTicked(view, taps.ticked)),
        failureNotice: kinChoiceFailureNotice,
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
          optionId === KIN_CHOICE_UNDO_ACTION
            ? outcome.notice
            : { kind: "stale", text: KIN_CARD_REREAD_COPY.settled },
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
    const failed = await kinConnectionChange(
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
  const settle = (next: KinSendEditing | null, kept: KinSendEditing | null = next) => {
    kinSendEditHold(options.heldKey, kept);
    set.editing(next);
  };
  const sendEdit = async () => {
    if (shownEdit === null || state.editBusy !== null || editBound?.ready !== true) return;
    set.editBusy("sending");
    const result = await commands.sendEdited({
      environmentId,
      input: kinSendEditInput(
        choice,
        shownEdit,
        options.newId(),
        kinSendTicked(warnedView, state.ticked),
      ),
    });
    set.editBusy(null);
    settle(
      AsyncResult.isFailure(result)
        ? kinSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result))
        : null,
    );
  };
  /** Save closes the editor; a save on leaving keeps it open over the saved card. */
  const saveEdit = async (stay = false) => {
    if (shownEdit === null || state.editBusy !== null || editBound?.ready !== true) return;
    if (!kinSendEditUnsaved(shownEdit)) return settle(null);
    set.editBusy("saving");
    const result = await commands.saveEdited({
      environmentId,
      input: kinSendEditSaveInput(choice, shownEdit),
    });
    set.editBusy(null);
    if (AsyncResult.isFailure(result))
      return settle(kinSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result)));
    set.ack({ revision: result.value.revision, saved: shownEdit.draft });
    settle(stay ? kinSendEditKept(shownEdit, result.value.revision) : null, null);
  };
  const discardEdit = async () => {
    if (shownEdit === null || state.editBusy !== null) return;
    const input = kinSendEditDiscardInput(choice, shownEdit, state.editable);
    if (input === null) return settle(null);
    set.editBusy("discarding");
    const result = await commands.saveEdited({ environmentId, input });
    set.editBusy(null);
    if (AsyncResult.isSuccess(result)) set.ack({ revision: result.value.revision, saved: null });
    settle(
      AsyncResult.isFailure(result)
        ? kinSendEditRefused(shownEdit, choice, squashAtomCommandFailure(result))
        : null,
    );
  };
  /** Dismiss posts nothing in the chat; its Undo opens the card again (`kinChoiceDismissedLine`). */
  const dismiss = (undo = false) =>
    press(undo ? KIN_CHOICE_UNDISMISS_ACTION : KIN_CHOICE_DISMISS_ACTION);
  /** A settled card's Undo (`kinChoiceUndoOffer`). */
  const undo = () => press(KIN_CHOICE_UNDO_ACTION);
  return { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo };
}

/** Whether a tap on this option is a mail card's Cancel, which is asked and held for Undo. */
export function kinMailCancels(
  view: Pick<KinChoiceCardView, "send" | "options">,
  optionId: string,
): boolean {
  return (
    view.send?.edit != null && view.options.find((option) => option.id === optionId)?.kind === "no"
  );
}

export interface KinHeldPress {
  /** Starts the wait; a second hold while one waits changes nothing. */
  readonly hold: () => void;
  /** Drops the waiting press: nothing is sent. */
  readonly undo: () => void;
  /** Sends a waiting press now, as leaving the screen does. */
  readonly flush: () => void;
  readonly waiting: () => boolean;
}

/** A press held back `delayMs` so it can be undone; it is sent at most once. */
export function createKinHeldPress<H>(input: {
  readonly delayMs: number;
  readonly send: () => void;
  readonly timers: {
    readonly set: (run: () => void, ms: number) => H;
    readonly clear: (handle: H) => void;
  };
}): KinHeldPress {
  const { timers } = input;
  let handle: { readonly value: H } | null = null;
  const fire = () => {
    if (handle === null) return;
    timers.clear(handle.value);
    handle = null;
    input.send();
  };
  return {
    hold: () => {
      if (handle === null) handle = { value: timers.set(fire, input.delayMs) };
    },
    undo: () => {
      if (handle === null) return;
      timers.clear(handle.value);
      handle = null;
    },
    flush: fire,
    waiting: () => handle !== null,
  };
}
