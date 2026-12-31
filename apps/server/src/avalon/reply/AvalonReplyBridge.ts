import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { codingAgentSource, outsideStamp, renderSource } from "../lead/OutsideContent.ts";
import { cutText } from "../text.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AvalonWidgetId,
  AVALON_REPLY_FAILURE_KIND,
  AvalonAgentMessageBody,
  AvalonChatId,
  AvalonChatError,
  avalonIsMorningNote,
  AvalonMessageId,
  type AvalonAgentId,
  AvalonAttachment,
  AvalonMessageRelay,
  type AvalonMessage,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonPresenceState,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_FIGURE_SCHEME } from "@t3tools/contracts/avalonEmbed";
import { AVALON_TROUBLE_WHY, type AvalonTroubleCause } from "@t3tools/contracts/avalonHostCare";
import { AvalonEventId, AvalonEvent, type MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { avalonIsStructured, avalonReplyBubbles } from "@t3tools/contracts/avalonPage";
import {
  AVALON_SECRET_REQUEST_CARD,
  type AvalonSecretRequestCardState,
} from "@t3tools/contracts/avalonSecretRequest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import {
  CommandId,
  RunId,
  MessageId,
  type ProjectId,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderFailure,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import { scheduledWake } from "../pulse/briefPage.ts";
import { nothingElseToTell } from "../pulse/quietMorning.ts";
import * as Duration from "effect/Duration";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { avalonVisualRepeats } from "@t3tools/shared/avalonVisual";
import { ownerOf, postCard, updateCard } from "../chat/ownerCards.ts";
import { stableStringify } from "@t3tools/shared/relaySigning";

import { reconnect } from "../followDomainEvents.ts";
import type { OrchestratorV2Error } from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as SecretRequests from "../../secrets/SecretRequests.ts";
import { askedFor } from "../connections/keyCardUses.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { failedReplyRequest, systemNoticeId } from "../chat/systemNotice.ts";
import { typedSql } from "../chat/keySent.ts";
import { cappedText } from "../lead/quote.ts";
import { privateDirectChat, teammateScheduleSql } from "../scheduled/personal.ts";
import { ownerPrivateChat } from "../chat/ownerPrivateChat.ts";
import {
  AvalonChatRepository,
  isContinuation,
  isPrivateWriteRefused,
  storedClientId,
  type WriteAudience,
} from "../chat/AvalonChatRepository.ts";
import { refusedReplyRun } from "../floor/AvalonFloor.ts";
import {
  AvalonIdentity,
  isAdoptedRunMessage,
  isSteerMessage,
  steerMessageId,
  wakeupMessageId,
  nudgeMessageId,
  rescueMessageId,
  type AgentIdentity,
} from "../chat/AvalonIdentity.ts";
import * as ToolBlockStarts from "./ToolBlockStarts.ts";
import { isClaudeThinkingItem } from "./claudeThinkingItem.ts";
import { forReply, laneFor, type Lane } from "./replyLane.ts";
import {
  followUpFor,
  heldForWords,
  PERSON_TAGS,
  replyNudgePrompt,
  SEND_REFUSALS,
  STORED_UPDATE_PREFIX,
  UPDATE_REFUSALS,
  updateClientMessageId,
  sendClientMessageId,
  sendRescuePrompt,
} from "./turnVoice.ts";
import { githubOwnerChat } from "../github/githubWatchStore.ts";
import { AUDIENCE_MOVED, aborted, effectiveAudience, ownerOnlyChat } from "../lead/Audience.ts";
import { stoppedByJoinNotice, tellStopped } from "../lead/ChatSharing.ts";
import {
  didVisibleWork,
  endLostToJoin,
  LAST_RETRY_MS,
  requeueForAudience,
  returnUnheard,
  wasPersonStopped,
} from "../lead/AvalonEventQueue.ts";
import { privateTo } from "../connections/privateTurn.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import { leftNote } from "../lead/Handoff.ts";
import { secretAddressee } from "../lead/SharedTools.ts";
import { secretAsker } from "../lead/secretAddressee.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { leftKind, nextCheckIn } from "../pulse/leftForCheckIn.ts";
import { holdLine, personQuiet } from "../triggers/quietHold.ts";
import { shortHash } from "../shortHash.ts";
import { accessSql, ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";
import { activityAt, waitAsking } from "../lead/runSilence.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as Reach from "../lead/Reach.ts";
import { turnRecords } from "../lead/wakeupRuns.ts";
import * as Memory from "../memory/Memory.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import {
  CAPTION_PROMPT,
  classifySegment,
  cutLabel,
  isToolItem,
  PHASE_LABELS,
  isProviderErrorText,
  normalized,
  RESCUE_PROMPT,
  resolveToolItem,
  UPDATES_RESCUE_PROMPT,
  toolLabel,
  toolNameLabel,
  toolNext,
  uniqueParagraphs,
  type SegmentNext,
  type SetupFailure,
  withoutAsked,
} from "./classify.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { AvalonPresence, syncQueued } from "./AvalonPresence.ts";
import { personReads } from "../chat/sharing.ts";
import {
  answerMessage,
  missingCard,
  SHOWS_ONLY,
  relayPrefix,
  type RelayAttempt,
} from "./promises.ts";
import { briefLinesForChat } from "../spaceEngine/brief/index.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { reservedByFailures, settleCheckInTold } from "../pulse/told.ts";
import { openPromises } from "../pulse/quietPromises.ts";
import { weeklyFigures } from "../pulse/weekly.ts";
import { textLocale } from "../work/companyProfile.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { flagTextQuestion } from "../questions/openQuestions.ts";
import { tellDraftMade } from "../questions/sentUpDraft.ts";
import { iso } from "../dayText.ts";
import { fitParts } from "./fitParts.ts";

export { rescueMessageId };
/** No output from the lead or its helpers for this long shows the owner a stall and Stop. */
const STALL_MS = 120_000;
// Room left for the heading and for entry keys Avalon replaces with longer names when it stores.
/** Where a long reply turns into its next message: each part whole, in order, nothing cut. */
const REPLY_PART_CHARS = 16_000;
/** What a reply's readers are told when figures made for it couldn't be posted after it. */
export const figuresUnshownLine = (count: number) =>
  `${count === 1 ? "1 figure" : `${count} figures`} made for the reply above couldn't be shown.`;
const MORNING_HEADROOM = 200;
/** The morning message Avalon posts when the turn wrote none and nothing waits. */
export const QUIET_LINE = "Nothing new needs you.";
const WAITS_LEAD_IN = "Waiting on you:";
const LINE_MAX = 200;
/** The quiet line, unless cards from earlier turns still wait: then it counts them. */
const quietWords = (before: number) =>
  before === 0
    ? QUIET_LINE
    : `Nothing new; ${before === 1 ? "1 card" : `${before} cards`} from before still ${before === 1 ? "waits" : "wait"} on you.`;
/** One item per card the turn left waiting on them, within `room`. */
const waitingWords = (lines: ReadonlyArray<string>, before: number, room: number) => {
  if (lines.length === 0) return quietWords(before);
  let words = WAITS_LEAD_IN;
  for (const [index, text] of lines.entries()) {
    const line = cutText(text, LINE_MAX, { trimEnd: true });
    const next = `${words}\n- ${line}`;
    if (next.length <= room) words = next;
    else if (index === 0) words = next.slice(0, Math.max(room, WAITS_LEAD_IN.length + 5));
    else break;
  }
  return words;
};
/** Split at section starts or lines where possible, retaining all text between them. */
// Which wake-ups owe words: a message, card tap or reaction asked in its chat (`reply`); an entry
// someone gave the lead and finished work wait on it too (`owedNotice`). Reminders, briefs and
// Scheduled runs owe theirs through `LeadDelivery`.

// `replied`: the turn failed after its reply answered every message it held.
// `held`: Avalon keeps its events until the cause clears (`AvalonHostCare`).
export type FailedOutcome =
  | "partway"
  | "replied"
  | "retrying"
  | "retrying_later"
  | "gave_up"
  | "stopped"
  | "held"
  | SetupFailure;
/** "<lead> couldn't start" and why, from the one table (`AVALON_TROUBLE_WHY`); bare when unknown. */
const couldnt = (lead: string, cause: AvalonTroubleCause | undefined) =>
  cause === undefined || cause === "unknown"
    ? `${lead} couldn't start`
    : `${lead} couldn't start: ${AVALON_TROUBLE_WHY[cause]}`;
const GAVE_UP = "It won't try again on its own.";
// It already did something visible, so Avalon never repeats the turn itself.
const CARRY_ON = "Send a message to have it carry on.";
const RETRY_SOON = "Trying again in a moment.";
const RETRY_LATER = `Trying once more in about ${Math.round(LAST_RETRY_MS / 60_000)} minutes.`;
// Plain words with the lead's name: the inbox shows this as the chat's latest line.
const failedNotices: Record<
  Exclude<FailedOutcome, SetupFailure | "replied" | "held">,
  { prefix: string; body: (lead: string, cause: AvalonTroubleCause | undefined) => string }
> = {
  partway: {
    prefix: STORED_ID.partway,
    body: (lead, cause) =>
      cause === undefined || cause === "unknown"
        ? `${lead} stopped partway. ${CARRY_ON}`
        : `${lead} stopped partway: ${AVALON_TROUBLE_WHY[cause]}. ${CARRY_ON}`,
  },
  retrying: {
    prefix: STORED_ID.retryingNotice,
    body: (lead, cause) => `${couldnt(lead, cause)}. ${RETRY_SOON}`,
  },
  // Before the long wait: the same kind of line for clients, now saying when.
  retrying_later: {
    prefix: STORED_ID.retryingNotice,
    body: (lead, cause) => `${couldnt(lead, cause)}. ${RETRY_LATER}`,
  },
  gave_up: {
    prefix: AVALON_REPLY_FAILURE_KIND,
    body: (lead, cause) =>
      cause === undefined || cause === "unknown"
        ? `${lead} couldn't reply.`
        : `${couldnt(lead, cause)}. ${GAVE_UP}`,
  },
  // A run that ignored Stop ended for certain; repeating its work needs a new request.
  stopped: {
    prefix: AVALON_REPLY_FAILURE_KIND,
    body: (lead) =>
      `${lead} took too long and was stopped. Nothing it hadn't finished was sent. Ask again to start fresh.`,
  },
};
/**
 * Only the owner level can fix the cause, so only an owner-only chat hears which; everyone else
 * hears that the owner was told, when a notice reached them. The request waits either way.
 */
const heldNotice = (lead: string, cause: AvalonTroubleCause, ownerOnly: boolean, told: boolean) =>
  ownerOnly
    ? `${couldnt(lead, cause)}. Avalon Flow is keeping this and will run it as soon as it can.`
    : told
      ? `${lead} is unavailable right now. Avalon Flow has told the owner, and will run this as soon as it can.`
      : `${lead} is unavailable right now. Avalon Flow will run this as soon as it can.`;

type UpdateInput = {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly text: string;
};

type SentFiles = {
  readonly names: ReadonlyArray<string>;
  /** Files IDs from a new-format receipt; `undefined` for a main-format receipt row. */
  readonly fileIds?: ReadonlySet<string> | undefined;
};
type PreparedAttachments = {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  readonly drop: (keep: ReadonlyArray<{ readonly id: string }>) => Effect.Effect<void>;
};
type SendLevel = "now" | "quiet" | "check_in";
type SendInput = UpdateInput & {
  readonly level: SendLevel | "update";
  /** Copies of Files items `avalon_send` checked first (`files/chatFiles.ts`), on its first part. */
  readonly attachments?: ReadonlyArray<AvalonAttachment>;
  /** Requested Files IDs checked before copying bytes so replays and refusals copy nothing. */
  readonly requestedFileIds?: ReadonlyArray<string>;
  /** Copies file bytes into `AvalonAttachmentStore` only when this wake-up has not sent yet. */
  readonly prepareAttachments?: () => Effect.Effect<PreparedAttachments, AvalonChatError>;
};
type UpdateResult = { readonly shown: true; readonly messageId: AvalonMessageId };

type SendResult =
  | {
      readonly sent: true;
      readonly messageId: AvalonMessageId;
      readonly files?: ReadonlyArray<string>;
    }
  | { readonly held: true; readonly when: string };

export class AvalonReplySendError extends Schema.TaggedError<AvalonReplySendError>()(
  "AvalonReplySendError",
  {
    reason: Schema.Literals([
      "quiet",
      "already skipped",
      "already sent",
      "non-owner check-in",
      "no check-in",
      "not running",
      "not posted",
      "repeat",
      "page owed",
      "page repeated",
      "github only",
      "person wrote",
    ]),
    held: Schema.optionalKey(Schema.String),
  },
) {
  override get message() {
    return this.reason === "person wrote" ? (this.held ?? "") : SEND_REFUSALS[this.reason];
  }
}

class AvalonReplyUpdateError extends Schema.TaggedError<AvalonReplyUpdateError>()(
  "AvalonReplyUpdateError",
  {
    reason: Schema.Literals([
      "not running",
      "quiet",
      "trigger",
      "not direct",
      "already sent",
      "too long",
      "same",
      "withheld",
    ]),
    why: Schema.optionalKey(Schema.String),
  },
) {
  override get message() {
    return this.reason === "withheld"
      ? this.why === undefined
        ? UPDATE_WITHHELD_ANY
        : `Not shown: ${this.why}`
      : UPDATE_REFUSALS[this.reason];
  }
}

const decodeSendText = Schema.decodeUnknownEffect(AvalonAgentMessageBody);
const decodeStoredEvent = Schema.decodeEffect(Schema.fromJsonString(AvalonEvent));
const decodeStoredAttachments = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AvalonAttachment)),
);
const decodeStoredRelay = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMessageRelay));

const sendResultFor = (
  messageId: AvalonMessageId,
  names: ReadonlyArray<string>,
): Extract<SendResult, { readonly sent: true }> =>
  names.length === 0 ? { sent: true, messageId } : { sent: true, messageId, files: names };

const sentFilesFrom = (
  attachments: ReadonlyArray<AvalonAttachment>,
  fileIds?: ReadonlySet<string>,
): SentFiles => ({
  names: attachments.map((one) => one.name),
  ...(fileIds === undefined ? {} : { fileIds }),
});

const decodeStoredFileIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

const parseSendHash = (
  raw: string,
): { readonly baseHash: string; readonly fileIds?: ReadonlySet<string> } => {
  const sep = raw.indexOf(":");
  if (sep === -1) return { baseHash: raw };
  const parsed = decodeStoredFileIds(raw.slice(sep + 1));
  return Option.isSome(parsed)
    ? { baseHash: raw.slice(0, sep), fileIds: new Set(parsed.value) }
    : { baseHash: raw.slice(0, sep) };
};

const fileSetMatches = (requested: ReadonlySet<string>, sent: SentFiles): boolean =>
  requested.size === 0 ||
  sent.fileIds === undefined ||
  [...requested].every((id) => sent.fileIds!.has(id));

type SkipInput = {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly note?: string;
};

export class AvalonReplySkipError extends Schema.TaggedError<AvalonReplySkipError>()(
  "AvalonReplySkipError",
  {
    reason: Schema.Literals(["not running", "person waiting", "page owed", "page repeated"]),
  },
) {
  override get message() {
    return this.reason === "person waiting"
      ? "Not ended: someone here is waiting on your answer; write it as plain text."
      : this.reason === "page owed"
        ? "Not ended: your scheduled post is waiting on its page. Call avalon_visual, then avalon_send, or avalon_send again to post the text as written."
        : this.reason === "page repeated"
          ? "Not ended: your page is waiting for its line. Call avalon_send with the takeaway, or again with the same text to post it as written."
          : "Nothing was ended: this turn is no longer running.";
  }
}

type Ending =
  | "reacted"
  | "text"
  | "sent"
  | "skipped"
  | "none"
  | "rescued_text"
  | "rescued_none"
  | "rescued_sent"
  | "notice"
  | "nudged_sent"
  | "nudged_skipped"
  | "nudged_neither"
  | "failed";

type Outcome = "held" | "posted" | "note" | "empty" | "withheld" | "dropped";

const WITHHELD_ANY =
  "Avalon Flow couldn't post it for a reason it didn't expect, and logged why. Ask again, and if this line comes back, tell whoever looks after Avalon Flow.";
const UPDATE_WITHHELD_ANY =
  "Not shown, for a reason Avalon Flow didn't give; your message stays as it was posted. Don't try the same update again.";
type Withheld = {
  readonly _tag: "withheld";
  readonly reason: AvalonChatError["reason"] | "wake-up ended" | "past_its_day";
  readonly message: string;
  readonly moved?: boolean;
  readonly private?: boolean;
  readonly floorRunId?: string | undefined;
  readonly ownMessageId?: AvalonMessageId | undefined;
  readonly auxiliary?: true;
  readonly chatId?: AvalonChatId;
};

const refusedWrite = (error: AvalonChatError, ownMessageId?: AvalonMessageId): Withheld => ({
  _tag: "withheld",
  reason: error.reason,
  message: error.message,
  moved: error.message === AUDIENCE_MOVED,
  private: isPrivateWriteRefused(error),
  floorRunId: refusedReplyRun(error),
  ownMessageId: error.reason === "not_found" ? ownMessageId : undefined,
});

const missingAuthor: Withheld = {
  _tag: "withheld",
  reason: "wake-up ended",
  message: "No active agent identity for this wake-up.",
};

/** A stored message Avalon can still add to, such as the brief or an earlier review. */
type Slot = {
  readonly messageId: AvalonMessageId;
  body: string;
  /** An earlier turn's message of the same ask (`askMessage`): joined only while still last. */
  readonly earlier?: true;
};
type Segment = {
  readonly id: TurnItemId;
  ordinal: number;
  text: string;
  finalAnswer: boolean;
  complete: boolean;
  outcome: Outcome | null;
};
type PageAsked = {
  readonly reason: "page owed" | "page repeated";
  readonly text: string;
  readonly level: SendLevel;
  readonly through: number;
  readonly ordinal: number;
  readonly said: ReadonlySet<string>;
  readonly parts: ReadonlyArray<string>;
};
type Wake = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: AvalonWakeupId;
  readonly threadId: ThreadId;
  readonly startedAt: number;
  // A message steered into a notice wake-up makes it owe a reply in the same chat.
  lane: Lane;
  readonly startedByPerson: boolean;
  readonly quietMorning?: boolean;
  readonly startingVoice: Lane["voice"];
  droppedReasons?: Set<"reply.quiet" | "reply.skipped">;
  readonly lock: Semaphore.Semaphore;
  readonly updates: Array<string>;
  sendReceipt?: {
    readonly text: string;
    readonly level: SendLevel;
    readonly result: SendResult;
    readonly files: SentFiles;
  };
  sentThrough: number | undefined;
  // A schedule's text sent back once, for its page or for repeating it (`send`): if none comes
  // back, it posts as if sent then, with that moment's steer boundary, answered messages and earlier words.
  pageAsked?: PageAsked;
  // `avalon_visual` refused or failed in this turn, so its text stands in for the page.
  pageFailed?: true;
  // What was held back, once a turn, for a person's words it hadn't read (`unreadWords`). A restart
  // loses this, so a turn it interrupts may be held once more.
  heldBack?: "send" | "ask";
  // The sentences of the pages this turn made. A restart loses them, and only the check on them.
  pageSentences?: ReadonlySet<string>;
  readonly segments: Map<TurnItemId, Segment>;
  readonly tools: Map<number, ReturnType<typeof toolNext>>;
  readonly notes: Array<Segment>;
  readonly relayAttempts: Map<AvalonPersonId, RelayAttempt>;
  // A reply of this wake-up reached the chat.
  replied: boolean;
  // A segment reached the chat, so the lane is answered.
  answered: boolean;
  // Avalon refused a segment: nothing reached the chat for it, and a rescue would be refused too.
  withheld: Withheld | null;
  refusalMessage?: string;
  lastReply?: Slot;
  // Steer number by transcript ordinal, with -1 as the original request's slot.
  readonly steers: Map<number, number>;
  // The events the model had read by an ordinal: the claim's own at -1, then each steer's.
  readonly heard: Array<{ readonly ordinal: number; readonly eventIds: ReadonlyArray<string> }>;
  // Events a steer carries, by its number, until its message shows in the thread.
  readonly steerEvents: Map<number, ReadonlyArray<string>>;
  movedNoticed: boolean;
  lastOutputAt: number;
  helpers?: { readonly threads: ReadonlyArray<ThreadId>; readonly label: string };
  // When the provider last worked on the thread, by the event's own time (`activityAt`).
  workedAt: number;
  state: AvalonPresenceState;
  label: string | null;
  // What a stall interrupted, so the line returns to it when output resumes.
  live: { readonly state: AvalonPresenceState; readonly label: string | null };
  // The highest item ordinal seen live: only the latest tool's end turns the line to Thinking.
  latest: number;
  earlyTool?: ToolBlockStarts.ToolBlockStart;
  since: number;
  stall: Fiber.Fiber<void> | undefined;
  // What the line reads once the model has the turn: its files, when the message brought some.
  readonly opening: string;
  // T3's secret requests drawn in the chat, still waiting, with the audience each was posted
  // for: closed if the wake-up ends first.
  readonly secrets: Map<
    AvalonWidgetId,
    {
      readonly state: AvalonSecretRequestCardState;
      readonly audience: WriteAudience;
      readonly to: AvalonPersonId;
    }
  >;
  // Every secret request this wake-up asked: its value is deleted when the wake-up ends.
  readonly secretItems: Map<string, ThreadId>;
  // The reply is settled or the wake-up ended: nothing may show a line for it again.
  done: boolean;
  // Latency stages already stamped on the wake-up row.
  stamped: Set<"first_token_at" | "posted_at">;
};

type WaitForFollowUp = (
  runId: RunId,
) => Effect.Effect<
  void,
  ThreadManagement.ThreadManagementError | OrchestratorV2Error | SqlError.SqlError
>;

export class AvalonReplyBridge extends Context.Service<
  AvalonReplyBridge,
  {
    /** Read once the wake-up's events are claimed. */
    readonly lane: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
    }) => Effect.Effect<Option.Option<Lane>>;
    /** Relabels what waits on the agent, as when the budget holds a turn back. */
    readonly waiting: (orgId: AvalonOrgId, agentId: AvalonAgentId) => Effect.Effect<void>;
    /** A wake-up claimed its events and is preparing: its lane reads "Catching up". */
    readonly preparing: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly lane: Lane;
      readonly startedAt: number;
    }) => Effect.Effect<void>;
    /** Starts mirroring the wake-up's thread into its lane. Call before its run starts. */
    readonly begin: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly threadId: ThreadId;
      readonly startedAt: number;
      /** The messages it answers brought files: the line says it is looking at them. */
      readonly attachments?: boolean;
      /** A quiet bills read Avalon queued: its files came by mail or earlier, not in this turn. */
      readonly bills?: boolean;
      /** A morning check-in with nothing to tell. A turn resumed after a restart owes its page. */
      readonly quietMorning?: boolean;
    }) => Effect.Effect<void>;
    /**
     * After the wake-up's run ends: posts what the live stream did not, then, when the lane
     * still owes a reply and `rescue` is set, one rescue turn and finally an honest notice.
     */
    readonly complete: (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly projectId: ProjectId;
      readonly rootRunId: RunId;
      readonly rescue: boolean;
      readonly stopped?: boolean;
      readonly waitForFollowUp?: WaitForFollowUp;
    }) => Effect.Effect<void>;
    /** A batch started or a helper changed state. Unchanged polls never reach the bridge. */
    readonly helperProgress: (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly children: ReadonlyArray<ThreadId | null>;
      readonly label: string;
    }) => Effect.Effect<void>;
    readonly recordRelayAttempt: (attempt: RelayAttempt) => Effect.Effect<void>;
    readonly send: (
      input: SendInput,
    ) => Effect.Effect<
      SendResult | UpdateResult,
      AvalonReplySendError | AvalonReplyUpdateError | AvalonChatError
    >;
    readonly update: (input: UpdateInput) => Effect.Effect<UpdateResult, AvalonReplyUpdateError>;
    readonly skip: (input: SkipInput) => Effect.Effect<string, AvalonReplySkipError>;
    /** The refusal for a question to this turn's own chat, once, when a person's words there are unread. */
    readonly holdAsk: (
      input: Pick<SendInput, "orgId" | "wakeupId">,
    ) => Effect.Effect<string | undefined>;
    /** `avalon_visual` refused or failed in the turn on `threadId`: its text may stand in. */
    readonly pageFailed: (threadId: ThreadId) => Effect.Effect<void>;
    /** `avalon_visual` made a page in the turn on `threadId`, saying these (`readAvalonVisualPage`). */
    readonly pageMade: (threadId: ThreadId, sentences: ReadonlySet<string>) => Effect.Effect<void>;
    /**
     * A message was steered into the wake-up: re-reads its lane, which may now owe a reply.
     * `steer` names its number and events, so a reply after it marks them answered.
     */
    readonly steered: (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
      steer?: { readonly n: number; readonly eventIds: ReadonlyArray<string> },
    ) => Effect.Effect<boolean>;
    /**
     * The wake-up failed, in the lane read before the queue closed it: `partway` after
     * something visible (not retried), `replied` when its reply already answered every message
     * (a line only for a card the reply named and never posted, or a promise not kept),
     * `retrying` (`retrying_later` before the long wait) when it showed nothing, `gave_up` last.
     */
    readonly failed: (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly lane: Lane;
      readonly outcome: FailedOutcome;
      readonly cause?: AvalonTroubleCause;
      /** The owner was told of the cause in a chat only they read. */
      readonly told?: boolean;
      /** The owner's own notice for the cause follows and rings, so this line stays silent. */
      readonly ownerHears?: boolean;
    }) => Effect.Effect<void>;
    /**
     * The wake-up was aborted for its audience: its line goes and its drafts end without the
     * rest of their text, and nothing it streams shows again.
     */
    readonly abort: (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) => Effect.Effect<void>;
    /** Clears the wake-up's line; a queue line stays, or comes back, where a message still waits. */
    readonly end: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
    }) => Effect.Effect<void>;
  }
>()("t3/avalon/reply/AvalonReplyBridge") {}

type AnswerItem = Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>;
// Commentary, like reasoning, can drive presence but must never become the last-note fallback.
const isAnswer = (item: OrchestrationV2TurnItem) =>
  item.type === "assistant_message" && item.phase !== "commentary" && !isClaudeThinkingItem(item);
const encodeReplyIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(AvalonMessageId)));
const withoutNul = (text: string) => text.replaceAll("\u0000", "");
/** Whether an `avalon_chat_read` call shows `chatId`'s newest messages, not one message or an older page. */
const readsNewest = (input: unknown, chatId: AvalonChatId) =>
  Predicate.hasProperty(input, "chatId") &&
  input.chatId === chatId &&
  !["messageId", "beforeSeq", "afterSeq"].some((key) => Predicate.hasProperty(input, key));
/** The most of people's unread words a held message hands over (`unreadWords`), shared among them. */
const UNREAD_CHARS = 4_000;
const textOf = (item: AnswerItem, projection?: Pick<OrchestrationV2ThreadProjection, "messages">) =>
  withoutNul(
    item.textOmitted === true
      ? (projection?.messages.find((message) => message.id === item.messageId)?.text ?? item.text)
      : item.text,
  );
/**
 * A company turn's secret files go when it ends (`settleLine`). No reply survives a restart, so at
 * start every company request of the last day loses its files; T3's own sweep takes older ones,
 * and a turn that never ends.
 */
const sweepSecretFiles = Effect.fn("AvalonReplyBridge.sweepSecretFiles")(
  function* (
    sql: SqlClient.SqlClient,
    secretRequests: Option.Option<SecretRequests.SecretRequests["Service"]>,
  ) {
    if (Option.isNone(secretRequests)) return;
    const since = DateTime.formatIso(
      DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.hours(25))),
    );
    const left = yield* sql<{ threadId: ThreadId; turnItemId: string }>`
      SELECT i.thread_id AS "threadId", i.turn_item_id AS "turnItemId"
      FROM orchestration_v2_projection_turn_items i
      WHERE i.type = 'secret_request' AND i.updated_at >= ${since}
        AND (i.thread_id LIKE ${`${STORED_ID.prefix}%`} OR i.thread_id LIKE ${`${STORED_ID.shared}%`})`;
    for (const one of left) yield* secretRequests.value.removeFiles(one);
    if (left.length > 0)
      yield* Effect.logDebug("Avalon swept secret files", { requests: left.length });
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon couldn't sweep secret files", { cause })),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const gate = yield* AvalonLevelGate;
  const chat = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const cardServices = yield* Effect.context<AvalonChatHub | AvalonChatRepository>();
  const withCardServices = <A, E>(
    effect: Effect.Effect<A, E, AvalonChatHub | AvalonChatRepository | SqlClient.SqlClient>,
  ) =>
    effect.pipe(
      Effect.provideContext(cardServices),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  const care = yield* Effect.serviceOption(AvalonHostCare);
  const troubleOpen = (orgId: AvalonOrgId, cause: AvalonTroubleCause) =>
    Option.isSome(care) ? care.value.troubleOpen(orgId, cause) : Effect.succeed(false);
  const identity = yield* AvalonIdentity;
  const presence = yield* AvalonPresence;
  const secretRequests = yield* Effect.serviceOption(SecretRequests.SecretRequests);
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const writer = yield* Effect.serviceOption(Writer.MemoryWriter);
  const memory = yield* Effect.serviceOption(Memory.Memory);
  const scope = yield* Effect.scope;
  const toolStarts = yield* Effect.serviceOption(ToolBlockStarts.ToolBlockStarts);
  const wakes = new Map<ThreadId, Wake>();
  const helperParents = new Map<ThreadId, Wake>();
  const clearHelpers = (wake: Wake) => {
    if (wake.helpers === undefined) return;
    for (const id of wake.helpers.threads) helperParents.delete(id);
    delete wake.helpers;
  };
  const byWakeup = new Map<AvalonWakeupId, Wake>();
  // Wake-ups between their claim and `begin`, and the chat whose line they hold.
  const prepared = new Map<
    AvalonWakeupId,
    { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly chatId: AvalonChatId }
  >();

  const stamp = Effect.fn("AvalonReplyBridge.stamp")(
    function* (wake: Wake, column: "first_token_at" | "posted_at") {
      if (wake.stamped.has(column)) return;
      wake.stamped.add(column);
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_wakeups SET ${sql(column)} = COALESCE(${sql(column)}, ${now})
        WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonReplyBridge.stamp")),
      );
    },
    Effect.catchCause((cause) => Effect.logWarning("Avalon wake-up timing failed", { cause })),
  );
  const recordEnding = Effect.fn("AvalonReplyBridge.recordEnding")(
    function* (
      input: { readonly orgId: AvalonOrgId; readonly wakeupId: AvalonWakeupId },
      ending: Ending,
    ) {
      const wake = byWakeup.get(input.wakeupId);
      if (wake && ending !== "failed") yield* returnUnheard(sql, input, [...wake.steers.values()]);
      yield* sql`UPDATE avalon_wakeups SET ending = ${ending}
        WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
    },
    sql.withTransaction,
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon wake-up ending write failed", { cause }),
    ),
  );
  // The messages the model had read before a reply are answered for good, in the reply's own
  // transaction (the gate's `bind`): no restart finds the reply stored and its message unanswered.
  const heardBefore = (wake: Wake, ordinal: number) =>
    wake.heard.filter((one) => one.ordinal < ordinal).flatMap((one) => one.eventIds);
  const repliedBy =
    (wake: Wake, ordinal: number) =>
    (messages: ReadonlyArray<AvalonMessage> = []) =>
      Effect.gen(function* () {
        const eventIds = heardBefore(wake, ordinal);
        if (eventIds.length === 0) return;
        const now = yield* Clock.currentTimeMillis;
        const ids = yield* encodeReplyIds(messages.map((message) => message.messageId)).pipe(
          Effect.orDie,
        );
        yield* sql`UPDATE avalon_events SET replied_at = COALESCE(replied_at, ${now}),
          json = CASE WHEN ${messages.length} > 0 AND tag = 'chat.message' AND EXISTS (
            SELECT 1 FROM avalon_event_outside stamp
            WHERE stamp.org_id = avalon_events.org_id AND stamp.event_id = avalon_events.event_id
              AND instr(stamp.outside_from, ${codingAgentSource("")}) = 1
          ) THEN json_set(json, '$._keyReply', json((
            SELECT json_group_array(id ORDER BY batch, position) FROM (
              SELECT value AS id, 0 AS batch, key AS position FROM json_each(avalon_events.json, '$._keyReply')
              UNION ALL
              SELECT value, 1, key FROM json_each(${ids}) AS added
              WHERE NOT EXISTS (
                SELECT 1 FROM json_each(avalon_events.json, '$._keyReply') AS prior
                WHERE prior.value = added.value
              )
            )
          ))) ELSE json END
        WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
          AND (json_extract(json, '$._reply.refusal') IS NULL OR
            COALESCE(json_extract(json, '$._reply.steer'), -1) = ${wake.steers.get(slotKey(wake, ordinal)) ?? -1})
          AND event_id IN ${sql.in(eventIds)}`;
      });
  const markReplied = Effect.fn("AvalonReplyBridge.markReplied")(
    function* (wake: Wake, ordinal: number) {
      yield* repliedBy(wake, ordinal)();
    },
    Effect.catchCause((cause) => Effect.logWarning("Avalon couldn't mark a reply", { cause })),
  );
  const journal = Effect.fn("AvalonReplyBridge.journal")(
    function* (wake: Wake, lines: ReadonlyArray<string>) {
      if (Option.isNone(writer)) return;
      if ((yield* privateTo(wake).pipe(Effect.provideService(SqlClient.SqlClient, sql))) !== null)
        return;
      yield* writer.value.appendJournal(wake.orgId, wake.wakeupId, lines);
    },
    Effect.catchCause(() => Effect.logWarning("Avalon reply journal failed")),
  );

  const show = Effect.fnUntraced(function* (
    wake: Wake,
    state: AvalonPresenceState,
    label: string | null,
    since?: number,
  ) {
    if (wake.done) return;
    // Parallel tools can finish while the batch is still open. Keep its counts until it ends.
    if (wake.helpers !== undefined && (state === "working" || state === "thinking")) {
      state = "working";
      label = wake.secrets.size > 0 ? PHASE_LABELS.secret : wake.helpers.label;
    }
    if (wake.state === state && wake.label === label && since === undefined) return;
    wake.state = state;
    wake.label = label;
    if (state !== "stalled") wake.live = { state, label };
    wake.since = since ?? (yield* Clock.currentTimeMillis);
    yield* presence.set(wake.orgId, wake.lane.chatId, {
      agentId: wake.agentId,
      wakeupId: wake.wakeupId,
      state,
      label,
      startedAt: iso(wake.startedAt),
      since: iso(wake.since),
    });
  });

  const lane = (input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  }) => {
    const lookup = laneFor(input).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    return Option.isSome(settings)
      ? lookup.pipe(Effect.provideService(ServerSettingsService, settings.value))
      : lookup;
  };

  // The bridge's identity comes from stored rows, never from anything the model wrote.
  const agent = (wake: Wake) =>
    identity.agentForWakeup({ orgId: wake.orgId, wakeupId: wake.wakeupId }).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed((): AgentIdentity | undefined => undefined),
    );

  // A lead that still posted with avalon_chat_post, out of habit, already said this.
  const saidBodies = Effect.fn("AvalonReplyBridge.saidBodies")(
    function* (wake: Wake) {
      const rows = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE org_id = ${wake.orgId} AND chat_id = ${wake.lane.chatId} AND author_kind = 'agent'
        AND posting_wakeup_id = ${wake.wakeupId}
        AND substr(COALESCE(client_message_id, ''), 1, ${STORED_UPDATE_PREFIX.length}) <> ${STORED_UPDATE_PREFIX}
      ORDER BY seq`;
      return new Set(rows.map((row) => normalized(row.body)));
    },
    Effect.orElseSucceed(() => new Set<string>()),
  );
  const alreadySaid = (said: ReadonlySet<string>, body: string) => said.has(normalized(body));

  // The questions on cards this turn posted in the lane: the card asks it, so the reply needn't.
  const asked = Effect.fn("AvalonReplyBridge.asked")(function* (wake: Wake) {
    const rows = yield* sql<{ question: string | null }>`
      SELECT json_extract(w.state_json, '$.question') AS question FROM avalon_widgets w
      JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
      WHERE w.org_id = ${wake.orgId} AND w.chat_id = ${wake.lane.chatId} AND w.type = 'choice'
        AND m.posting_wakeup_id = ${wake.wakeupId}
      ORDER BY m.seq`;
    return rows.flatMap((row) => (row.question === null ? [] : [row.question]));
  });

  // The evening summary is posted on its own day in the company's zone or not at all.
  const pastItsDay = Effect.fn("AvalonReplyBridge.pastItsDay")(
    function* (wake: Wake) {
      const [row] = yield* sql<{ day: string | null }>`SELECT
          json_extract(json, '$.checkIn.day') AS day FROM avalon_events
        WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND tag = 'pulse'
          AND json_extract(json, '$.checkIn.scheduleId') = 'checkin-evening'
        ORDER BY event_id LIMIT 1`;
      if (row?.day == null) return false;
      const zone = yield* ownerZone(wake.orgId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      return dayIn(yield* Clock.currentTimeMillis, zone) !== row.day;
    },
    Effect.orElseSucceed(() => false),
  );

  const deliver = Effect.fn("AvalonReplyBridge.deliver")(function* (
    wake: Wake,
    clientMessageId: string,
    parts: ReadonlyArray<string>,
    ordinal: number,
    options: {
      readonly silent?: true | undefined;
      readonly namedOnly?: boolean;
      readonly answers?: false;
      readonly attachments?: ReadonlyArray<AvalonAttachment> | undefined;
    } = {},
  ) {
    const lead = yield* agent(wake);
    if (lead === undefined) return missingAuthor;
    if (yield* pastItsDay(wake))
      return {
        _tag: "withheld" as const,
        reason: "past_its_day" as const,
        message: "The check-in's day has passed.",
      };
    return yield* gate
      .postReply(
        lead,
        wake.lane.chatId,
        parts.map((body, i) => ({
          clientMessageId: i === 0 ? clientMessageId : `${clientMessageId}~b${i + 1}`,
          body,
          placeReplyFigures: i === parts.length - 1 && !options.namedOnly ? true : "named",
          ...(options.silent === true || i > 0 ? { silent: true as const } : {}),
          intent: wake.lane.mode === "reply" ? "answer" : "evidence",
          ...(options.answers === false ? {} : { reply: true as const }),
          ...(i === 0 && options.attachments !== undefined && options.attachments.length > 0
            ? { preStoredAttachments: options.attachments }
            : {}),
        })),
        options.answers === false ? () => Effect.void : repliedBy(wake, ordinal),
      )
      .pipe(
        Effect.map((messages) => {
          const last = messages.at(-1)!;
          return {
            _tag: "posted" as const,
            messageId: messages[0]!.messageId,
            attachments: messages[0]!.attachments ?? [],
            last: { messageId: last.messageId, body: last.body },
          };
        }),
        Effect.catch((error) => Effect.succeed(refusedWrite(error))),
      );
  });

  const appendTo = (wake: Wake, slot: Slot, text: string, ordinal: number) =>
    store(
      wake,
      slot,
      slot.body === "" || text === "" ? slot.body + text : `${slot.body}\n\n${text}`,
      ordinal,
    );

  const store = Effect.fn("AvalonReplyBridge.store")(function* (
    wake: Wake,
    slot: Slot,
    body: string,
    ordinal: number,
  ) {
    const author = yield* agent(wake);
    if (author === undefined) return missingAuthor;
    return yield* gate
      .extend(
        author,
        {
          chatId: wake.lane.chatId,
          messageId: slot.messageId,
          body,
          ...(slot.earlier === true ? { onlyIfLast: true as const } : {}),
        },
        (message) => repliedBy(wake, ordinal)([message]),
      )
      .pipe(
        Effect.map((message) => {
          slot.body = message.body;
          return { _tag: "posted" as const, messageId: slot.messageId, body: message.body };
        }),
        Effect.catch((error) =>
          Effect.succeed(refusedWrite(error, slot.earlier === true ? undefined : slot.messageId)),
        ),
      );
  });
  // Registration reserves a number before dispatch. Only transcript items count as heard.
  const lastSteerOf = (wake: Wake) => Math.max(-1, ...wake.steers.values());
  const skipCutoff = Effect.fnUntraced(function* (wake: Wake, n = lastSteerOf(wake)) {
    const [row] = yield* sql<{ cutoff: number }>`
      SELECT json_extract(json, '$._reply.skip') AS cutoff FROM avalon_events
      WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
        AND COALESCE(json_extract(json, '$._reply.steer'), -1) = ${n}
        AND json_extract(json, '$._reply.skip') IS NOT NULL LIMIT 1`;
    return row?.cutoff;
  });

  // A steered message is a new request: its answer gets a message of its own.
  const slotKey = (wake: Wake, ordinal: number) =>
    Math.max(-1, ...[...wake.steers.keys()].filter((steer) => steer < ordinal));

  const hasFigures = Effect.fn("AvalonReplyBridge.hasFigures")(function* (wake: Wake) {
    const rows = yield* sql`SELECT 1 FROM avalon_turn_figures
      WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
        AND agent_id = ${wake.agentId} AND chat_id = ${wake.lane.chatId} AND message_id IS NULL LIMIT 1`;
    return rows.length > 0;
  });
  // The seeded brief this wake-up runs alone (`pulse/checkInSeeds.ts`), not a turn someone asked.
  const briefIn = (wake: Wake, scheduleIds: ReadonlyArray<string>) =>
    sql<{
      eventId: string;
      scheduleId: string;
      figures: number | null;
    }>`SELECT e.event_id AS "eventId",
        json_extract(e.json, '$.checkIn.scheduleId') AS "scheduleId", CASE
        WHEN json_extract(e.json, '$.checkIn.scheduleId') = 'checkin-weekly' THEN 1
        ELSE json_extract(e.json, '$.checkIn.figures') END AS figures
      FROM avalon_events e WHERE e.org_id = ${wake.orgId}
      AND e.wakeup_id = ${wake.wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NOT NULL
      AND json_extract(e.json, '$.checkIn.scheduleId') IN ${sql.in(scheduleIds)}
      -- The company's briefs only: never a check-in a teammate set up, whatever its id.
      AND (json_extract(e.json, '$.origin.personId') IS NULL
        OR ${sql.literal(ownerLevelSql("e.org_id", "json_extract(e.json, '$.origin.personId')"))})
      AND NOT EXISTS (SELECT 1 FROM avalon_events m WHERE m.org_id = e.org_id
        AND m.wakeup_id = e.wakeup_id AND m.tag = 'chat.message')
      ORDER BY e.event_id LIMIT 1`.pipe(Effect.map((rows) => rows[0]));
  // A schedule woke this turn and nobody spoke in it (`toldToPostPage`). Plain text reaches the
  // chat only without the send-only voice, so the voice is not asked here.
  const scheduledTurn = (wake: Wake) =>
    scheduledWake(wake.orgId, wake.wakeupId, { ...wake.lane, voice: "send" }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed(() => false),
    );
  // Where a page shows in a message. No title here: `placeFigures` takes it from the stored page,
  // and a `]` in one would break the line.
  const pageLine = (page: { readonly id: string }) => `![](${AVALON_FIGURE_SCHEME}${page.id})`;
  // A schedule's page leads its one message, the text beside it its caption and the push's line
  // (`avalonPageGist`).
  const withPages = Effect.fn("AvalonReplyBridge.withPages")(function* (wake: Wake, text: string) {
    if (wake.replied || text.includes(AVALON_FIGURE_SCHEME)) return text;
    const pages = yield* pendingPages(wake);
    return pages.length > 0 && (yield* scheduledTurn(wake))
      ? [...pages.map(pageLine), text].join("\n\n")
      : text;
  });
  // A page (`avalon_visual`) this turn made in its chat.
  const postedPage = (wake: Wake) =>
    sql`SELECT 1 FROM avalon_turn_figures WHERE org_id = ${wake.orgId}
      AND wakeup_id = ${wake.wakeupId} AND chat_id = ${wake.lane.chatId} AND kind = 'visual'
      LIMIT 1`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orElseSucceed(() => false),
    );
  // The pages this turn made that no reply holds yet.
  const pendingPages = (wake: Wake) =>
    sql<{ id: string; title: string | null }>`SELECT figure_id AS id,
        -- One that names something goes untitled: words of a reply are the same to all its readers.
        CASE WHEN EXISTS (SELECT 1 FROM avalon_message_names n, json_each(n.names_json) named
            WHERE n.org_id = avalon_turn_figures.org_id
              AND n.message_id = avalon_turn_figures.attachment_id
              AND json_extract(named.value, '$.hidden') IS NULL)
          THEN 'Page' ELSE json_extract(embed_json, '$.title') END AS title
      FROM avalon_turn_figures
      WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
        AND chat_id = ${wake.lane.chatId} AND kind = 'visual' AND message_id IS NULL
      ORDER BY created_at, rowid`.pipe(
      Effect.map((rows) => rows.map((row) => ({ id: row.id, title: row.title ?? "" }))),
      Effect.orElseSucceed(() => []),
    );
  // A morning check-in the runner found nothing in, with nothing found since and no card left by the
  // turn: its one line needs no page (`QUIET_CHECK_IN_RULE`).
  const quietMorning = Effect.fn("AvalonReplyBridge.quietMorning")(function* (wake: Wake) {
    if (wake.quietMorning !== true) return false;
    const brief = yield* briefIn(wake, ["checkin-morning"]);
    return (
      brief !== undefined &&
      (yield* waitingOn(wake)).length === 0 &&
      (yield* nothingElseToTell({
        orgId: wake.orgId,
        eventId: AvalonEventId.make(brief.eventId),
        chatId: wake.lane.chatId,
        now: yield* Clock.currentTimeMillis,
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
    );
  });
  const quietLine = (wake: Wake, text: string) =>
    text.trim().length > LINE_MAX || text.trim().includes("\n")
      ? Effect.succeed(false)
      : quietMorning(wake).pipe(Effect.orElseSucceed(() => false));
  const notePageMiss = Effect.fn("AvalonReplyBridge.notePageMiss")(
    function* (wake: Wake) {
      if (!(yield* scheduledWake(wake.orgId, wake.wakeupId, wake.lane))) return;
      if (!wake.replied || (yield* postedPage(wake))) return;
      if (yield* quietMorning(wake)) return;
      yield* Effect.logWarning("Avalon scheduled turn posted no page", {
        orgId: wake.orgId,
        wakeupId: wake.wakeupId,
      });
    },
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.catchCause((cause) => Effect.logWarning("Avalon page miss not noted", { cause })),
  );
  // The check-in's message: the first text its turn stored in its chat, by tool or reply.
  const checkInMessage = Effect.fn("AvalonReplyBridge.checkInMessage")(function* (wake: Wake) {
    const [row] = yield* sql<{ messageId: AvalonMessageId; body: string }>`SELECT
        message_id AS "messageId", body FROM avalon_messages
      WHERE org_id = ${wake.orgId} AND chat_id = ${wake.lane.chatId} AND author_kind = 'agent'
        AND posting_wakeup_id = ${wake.wakeupId} AND kind = 'text' AND body <> ''
        AND status = 'posted'
      ORDER BY seq LIMIT 1`;
    return wake.lastReply?.messageId === row?.messageId ? wake.lastReply : row;
  });
  // Cards this turn raised that wait on the lane's person, as each card itself says it.
  const waitingOn = Effect.fn("AvalonReplyBridge.waitingOn")(function* (wake: Wake) {
    const rows = yield* sql<{ line: string | null }>`SELECT line FROM (
      SELECT w.created_at AS at, w.waiting_id AS id, CASE WHEN w.reason = 'approval' THEN m.body
          ELSE COALESCE(json_extract(g.state_json, '$.question'), json_extract(g.state_json, '$.title'),
            NULLIF(m.body, '')) END AS line
        FROM avalon_waiting w
        JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
        LEFT JOIN avalon_widgets g ON g.org_id = w.org_id AND g.widget_id = w.widget_id
        WHERE w.org_id = ${wake.orgId} AND w.resolved_at IS NULL AND w.reason <> 'mention'
          AND w.person_id IN (SELECT person_id FROM avalon_chat_members WHERE org_id = ${wake.orgId}
            AND chat_id = ${wake.lane.chatId} AND person_id IS NOT NULL AND left_at IS NULL)
          AND m.posting_wakeup_id = ${wake.wakeupId}
      UNION ALL
      SELECT created_at, message_id, body FROM avalon_messages
        WHERE org_id = ${wake.orgId} AND status = 'suggested' AND author_kind = 'agent'
          AND posting_wakeup_id = ${wake.wakeupId})
      ORDER BY at, id`;
    return rows.flatMap((row) => {
      const line = row.line?.split("\n").find((one) => one.trim() !== "");
      return line === undefined ? [] : [normalized(line)];
    });
  });
  // Open cards from earlier turns that wait on the lane's person, counted on the quiet line.
  const waitingBefore = Effect.fn("AvalonReplyBridge.waitingBefore")(function* (wake: Wake) {
    const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM avalon_waiting w
      WHERE w.org_id = ${wake.orgId} AND w.resolved_at IS NULL AND w.reason <> 'mention'
        AND w.person_id IN (SELECT person_id FROM avalon_chat_members WHERE org_id = ${wake.orgId}
          AND chat_id = ${wake.lane.chatId} AND person_id IS NOT NULL AND left_at IS NULL)`;
    return row?.count ?? 0;
  });
  // Read before the transaction the page settles in: memory's lock comes before the database's.
  const weeksPromises = Effect.fn("AvalonReplyBridge.weeksPromises")(
    function* (wake: Wake) {
      if (Option.isNone(memory)) return [];
      const brief = yield* briefIn(wake, ["checkin-morning", "checkin-weekly"]);
      if (brief?.figures !== 1) return [];
      return yield* openPromises(memory.value, wake.orgId, wake.agentId);
    },
    Effect.orElseSucceed(() => []),
  );
  // What a finished morning or weekly check-in still owes: a turn that drew its own page was given
  // Avalon's lines for it (`pulse.page-lines`), so nothing follows that page. Otherwise Avalon posts
  // its quiet line when the turn wrote nothing, and its Space lines or the week's figures end the
  // message, or follow it when it has no room. A failed turn posts nothing.
  const settlePage = Effect.fn("AvalonReplyBridge.settlePage")(
    function* (wake: Wake, finished: boolean, promises: ReadonlyArray<MemoryItemHead>) {
      if (!finished || wake.withheld !== null) return;
      if (yield* postedPage(wake)) {
        // A schedule's page drawn with nothing said after it still goes as one message that
        // rings, its title the caption; left to `settleFigures` it would be a silent card.
        const pages = yield* pendingPages(wake);
        if (pages.length === 0 || wake.replied || !(yield* scheduledTurn(wake))) return;
        const result = yield* deliver(
          wake,
          `${STORED_ID.page}${wake.wakeupId}`,
          [[...pages.map(pageLine), pages[0]!.title].join("\n\n").trim()],
          -1,
        );
        if (result._tag !== "posted") {
          wake.withheld ??= result;
          return;
        }
        wake.lastReply = result.last;
        wake.answered = true;
        wake.replied = true;
        return;
      }
      const brief = yield* briefIn(wake, ["checkin-morning", "checkin-weekly"]);
      if (brief === undefined) return;
      // Avalon's lines carry what the company's Spaces say: only for a turn only the owner level reads.
      if (
        (yield* effectiveAudience(wake).pipe(Effect.provideService(SqlClient.SqlClient, sql))) !==
        "owner_only"
      )
        return;
      let slot = yield* checkInMessage(wake);
      if (slot === undefined) {
        const waiting = yield* waitingOn(wake);
        const before = waiting.length > 0 ? 0 : yield* waitingBefore(wake);
        const words = waitingWords(waiting, before, REPLY_PART_CHARS - MORNING_HEADROOM);
        // A morning with nothing to tell never rings, whoever writes its line.
        const quiet = yield* quietMorning(wake).pipe(Effect.orElseSucceed(() => false));
        const result = yield* deliver(wake, `${STORED_ID.page}${wake.wakeupId}`, [words], -1, {
          silent: quiet ? true : undefined,
        });
        if (result._tag !== "posted") {
          wake.withheld ??= result;
          return;
        }
        slot = result.last;
        wake.lastReply = slot;
        wake.answered = true;
        wake.replied = true;
      }
      // Each morning but the figures' day, which lists them, Avalon Flow's Space lines end the message.
      if (brief.figures !== 1) {
        const lines = yield* briefLinesForChat({
          orgId: wake.orgId,
          chatId: wake.lane.chatId,
          now: yield* Clock.currentTimeMillis,
          said: slot.body,
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        if (lines.length === 0) return;
        const words = ["From your Spaces:", ...lines.map((line) => `- ${line}`)].join("\n");
        if (slot.body.length + 2 + words.length <= REPLY_PART_CHARS) {
          const result = yield* appendTo(wake, slot, words, -1);
          if (result._tag === "posted") return;
          if (result.reason !== "not_found") {
            wake.withheld = { ...result, auxiliary: true };
            return;
          }
        }
        const result = yield* deliver(wake, `avalon-spaces:${wake.wakeupId}`, [words], -1);
        if (result._tag === "withheld") wake.withheld = { ...result, auxiliary: true };
        return;
      }
      // The figures and the chat's owner-level readership must still agree at the write.
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const figures = yield* weeklyFigures({
            orgId: wake.orgId,
            chatId: wake.lane.chatId,
            now: yield* Clock.currentTimeMillis,
            promises,
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
          if (figures === "") return;
          if (slot.body.length + 2 + figures.length <= REPLY_PART_CHARS - MORNING_HEADROOM) {
            const result = yield* appendTo(wake, slot, figures, -1);
            if (result._tag === "posted") return;
            if (result._tag === "withheld" && result.reason !== "not_found") {
              wake.withheld = { ...result, auxiliary: true };
              return;
            }
          }
          for (const [index, part] of fitParts(
            figures,
            REPLY_PART_CHARS - MORNING_HEADROOM,
          ).entries()) {
            const result = yield* deliver(
              wake,
              `${STORED_ID.week}${wake.wakeupId}:${index}`,
              [part],
              -1,
            );
            if (result._tag === "withheld") {
              wake.withheld = { ...result, auxiliary: true };
              return;
            }
          }
        }),
      );
    },
    Effect.catchCause((cause) => Effect.logWarning("Avalon morning page not settled", { cause })),
  );
  // The reviews one ask queued answer in one message, while nothing but Avalon's lines came after it.
  const askMessage = Effect.fn("AvalonReplyBridge.askMessage")(function* (wake: Wake) {
    const [row] = yield* sql<Slot>`SELECT m.message_id AS "messageId", m.body FROM avalon_events e
      JOIN avalon_events o ON o.org_id = e.org_id AND o.agent_id = e.agent_id AND o.tag = 'github'
        AND o.wakeup_id <> e.wakeup_id
        AND json_extract(o.json, '$.askedIn[0]') = json_extract(e.json, '$.askedIn[0]')
      JOIN avalon_messages m ON m.org_id = o.org_id AND m.source_wakeup_id = o.wakeup_id
        AND m.chat_id = ${wake.lane.chatId} AND m.author_kind = 'agent'
        AND m.author_agent_id = ${wake.agentId} AND m.author_thread_id = ${wake.threadId}
        AND m.status = 'posted' AND m.kind = 'text' AND NOT ${isContinuation(sql, "m")}
      WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId} AND e.tag = 'github'
        AND json_extract(e.json, '$.chatId') = ${wake.lane.chatId}
        AND NOT EXISTS (SELECT 1 FROM avalon_messages n WHERE n.org_id = m.org_id
          AND n.chat_id = m.chat_id AND n.seq > m.seq AND n.author_kind <> 'system')
      ORDER BY m.seq DESC LIMIT 1`;
    return row;
  });
  const replyText = Effect.fn("AvalonReplyBridge.replyText")(function* (wake: Wake, text: string) {
    return withoutAsked(
      withoutNul(text)
        .replace(/^(?:[ \t]*\r?\n)+/, "")
        .trimEnd(),
      yield* asked(wake).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
    );
  });

  const wholeReply = Effect.fn("AvalonReplyBridge.wholeReply")(function* (wake: Wake) {
    const [row] = yield* sql<{ whole: number }>`SELECT (
      EXISTS (
        SELECT 1 FROM avalon_events e WHERE e.org_id = c.org_id AND e.wakeup_id = ${wake.wakeupId}
          AND ((e.tag = 'pulse' AND json_extract(e.json, '$.checkIn') IS NOT NULL)
            OR (e.tag = 'routine' AND json_extract(e.json, '$.routine') IN ('morning_brief', 'evening_summary')))
          AND NOT EXISTS (SELECT 1 FROM avalon_events m WHERE m.org_id = e.org_id
            AND m.wakeup_id = e.wakeup_id AND m.tag = 'chat.message')
      )
    ) AS whole FROM avalon_chats c WHERE c.org_id = ${wake.orgId} AND c.chat_id = ${wake.lane.chatId}`;
    return row?.whole === 1;
  });

  const replyParts = Effect.fn("AvalonReplyBridge.replyParts")(function* (
    wake: Wake,
    text: string,
  ) {
    const body = yield* withPages(wake, text);
    const bubbles = (yield* wholeReply(wake)) ? [body] : avalonReplyBubbles(body);
    return bubbles.flatMap((bubble) => fitParts(bubble, REPLY_PART_CHARS));
  });

  const sentWords = Effect.fn("AvalonReplyBridge.sentWords")(function* (
    wake: Wake,
    key: string,
    body: string,
    silent?: true,
    attachments?: ReadonlyArray<AvalonAttachment>,
    kept?: PageAsked,
  ) {
    const text = yield* replyText(wake, body);
    if (text === "") return yield* new AvalonReplySendError({ reason: "not posted" });
    if (alreadySaid(kept?.said ?? (yield* saidBodies(wake)), text))
      return yield* new AvalonReplySendError({ reason: "repeat" });
    const parts = kept?.parts ?? (yield* replyParts(wake, text));
    const result = yield* deliver(wake, key, parts, kept?.ordinal ?? Infinity, {
      silent,
      attachments,
    });
    if (result._tag === "withheld")
      return yield* Effect.fail({ ...result, text, chatId: wake.lane.chatId });
    return result;
  });

  const inChat = (wake: Wake, chatId = wake.lane.chatId) => ({
    ...wake,
    lane: { ...wake.lane, chatId },
  });
  const refusedReply = Effect.fn("AvalonReplyBridge.refusedReply")(function* (
    wake: Wake,
    text: string,
    result: Withheld,
    ordinal: number,
  ) {
    const chatId = result.chatId ?? wake.lane.chatId;
    if (result.moved || result.ownMessageId) wake.withheld ??= result;
    else {
      // Retain the diagnostic for logging only. The saved refusal never contains draft text.
      wake.refusalMessage = result.message;
      const ids = heardBefore(wake, ordinal);
      if (ids.length > 0)
        yield* sql`UPDATE avalon_events SET json = json_set(json, '$._reply.refusal',
            json_object('reason', ${result.reason}, 'chat', ${chatId},
              'seq', (SELECT last_seq FROM avalon_chats WHERE org_id = ${wake.orgId} AND chat_id = ${chatId}),
              'private', ${result.private ? 1 : 0}, 'floor', ${result.floorRunId ?? null}))
          WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'
            AND replied_at IS NULL AND event_id IN ${sql.in(ids)}`;
    }
    yield* journal(wake, [`Withheld (${result.reason}): ${cutLabel(text)}`]);
    // Lost, not refused. An aborted turn says nothing: a fresh wake-up answers instead, and
    // one that did nothing visible is aborted for that, once; otherwise the chat hears it once.
    if (
      result.moved &&
      !wake.movedNoticed &&
      !(yield* aborted(wake).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => true),
      ))
    ) {
      wake.movedNoticed = true;
      if (
        yield* requeueForAudience(wake).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orElseSucceed(() => false),
        )
      )
        return;
      wake = inChat(wake, chatId);
      const partway = yield* didVisibleWork(wake).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => false),
      );
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (yield* aborted(wake).pipe(Effect.provideService(SqlClient.SqlClient, sql))) return;
          const [source] = yield* sql<{ kind: string }>`
            SELECT kind FROM avalon_chats
            WHERE org_id = ${wake.orgId} AND chat_id = ${wake.lane.chatId}`;
          const askers =
            source === undefined || source.kind === "direct"
              ? []
              : yield* sql<{ personId: string }>`
                  SELECT DISTINCT m.author_person_id AS "personId"
                  FROM avalon_events e JOIN avalon_messages m ON m.org_id = e.org_id
                    AND m.message_id = json_extract(e.json, '$.messageId')
                  WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId}
                    AND e.state = 'claimed' AND e.replied_at IS NULL
                    AND json_extract(e.json, '$.chatId') = ${wake.lane.chatId}
                    AND m.author_kind = 'human' AND m.author_person_id IS NOT NULL
                  ORDER BY m.author_person_id`;
          yield* endLostToJoin({ ...wake, chatId: wake.lane.chatId }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          if (source === undefined || source.kind === "direct") {
            yield* chat.notice({
              messageId: AvalonMessageId.make(`${STORED_ID.audienceMoved}${wake.wakeupId}`),
              orgId: wake.orgId,
              chatId: wake.lane.chatId,
              audience: "chat",
              body: stoppedByJoinNotice(partway),
            });
            return;
          }
          yield* tellStopped({
            orgId: wake.orgId,
            chatId: wake.lane.chatId,
            lines: askers.map((row) => ({
              personId: AvalonPersonId.make(row.personId),
              messageId: AvalonMessageId.make(
                `${STORED_ID.audienceMoved}${wake.wakeupId}:${row.personId}`,
              ),
              partway,
            })),
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(AvalonChatRepository, repo),
            Effect.provideService(AvalonChatHub, hub),
          );
        }),
      );
    }
    if (result.reason === "limit")
      yield* show(
        wake,
        wake.state,
        wake.lane.mode === "notice" ? "Couldn't post: notice limit" : "Couldn't post: limit",
      );
  });

  const wasStopped = (wake: Wake) =>
    wasPersonStopped(wake).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const flushReplies = Effect.fn("AvalonReplyBridge.flushReplies")(function* (
    wake: Wake,
    interrupted: boolean,
    failed: boolean,
    skip: number | undefined,
  ) {
    let stopped = interrupted || (yield* wasStopped(wake));
    const held = [...wake.segments.values()]
      .filter((segment) => segment.outcome === "held")
      .toSorted((a, b) => a.ordinal - b.ordinal);
    const note = wake.notes.at(-1);
    if (
      !stopped &&
      held.length === 0 &&
      note?.outcome === "note" &&
      (wake.startingVoice === "text" || slotKey(wake, note.ordinal) !== -1 || failed) &&
      wake.sentThrough === undefined &&
      skip === undefined &&
      (failed || wake.lane.voice === "text") &&
      !(yield* answered(wake))
    )
      held.push(note);
    const droppedReply = Effect.fnUntraced(
      function* (rule: "reply.quiet" | "reply.skipped") {
        const recorded = (wake.droppedReasons ??= new Set());
        if (recorded.has(rule)) return;
        recorded.add(rule);
        yield* AvalonBlocks.record({
          orgId: wake.orgId,
          agentId: wake.agentId,
          wakeupId: wake.wakeupId,
          chatId: wake.lane.chatId,
          personId: yield* AvalonBlocks.turnAsker(wake),
          place: "chat",
          attempted: "reply",
          rule,
        });
      },
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const slots = [...Map.groupBy(held, (segment) => slotKey(wake, segment.ordinal))];
    for (const [index, [slot, segments]] of slots.entries()) {
      const steer = wake.steers.get(slot) ?? -1;
      const cutoff = steer === lastSteerOf(wake) ? skip : yield* skipCutoff(wake, steer);
      if (cutoff !== undefined && segments.at(-1)!.ordinal > cutoff) {
        const dropped = segments.splice(segments.findIndex((part) => part.ordinal > cutoff));
        for (const part of dropped) part.outcome = "dropped";
        yield* journal(wake, [
          `Not sent: ${cutLabel(dropped.map((part) => part.text).join("\n\n"))}`,
        ]);
        if (!stopped) yield* droppedReply("reply.skipped");
        if (segments.length === 0) continue;
      }
      const heldText = uniqueParagraphs(segments.map((segment) => segment.text).join("\n\n"));
      const setOutcome = (outcome: Outcome) => {
        for (const segment of segments) segment.outcome = outcome;
      };
      const drop = journal(wake, [`Not sent: ${cutLabel(heldText)}`]).pipe(
        Effect.tap(() => Effect.sync(() => setOutcome("dropped"))),
      );
      if (
        stopped ||
        (!failed &&
          (wake.lane.voice === "send" || (steer === -1 && wake.startingVoice === "send"))) ||
        (cutoff === undefined && wake.sentThrough !== undefined && steer <= wake.sentThrough)
      ) {
        yield* drop;
        continue;
      }
      const text = yield* replyText(wake, heldText);
      const last = segments.at(-1)!;
      if (wake.lane.quiet === true) {
        setOutcome("dropped");
        yield* droppedReply("reply.quiet");
        continue;
      }
      if (text === "") {
        setOutcome("empty");
        continue;
      }
      const said = yield* saidBodies(wake);
      const parts = alreadySaid(said, text)
        ? []
        : (yield* replyParts(wake, text)).filter((body) => !alreadySaid(said, body));
      if (parts.length === 0) {
        setOutcome("posted");
        wake.answered = true;
        wake.replied = true;
        yield* markReplied(wake, last.ordinal);
        continue;
      }
      const author = parts.length === 1 && !wake.replied ? yield* agent(wake) : undefined;
      const body = parts[0]!;
      const result = yield* sql.withTransaction(
        Effect.gen(function* () {
          // Serialize with Stop: nothing from this slot can commit after its fence.
          if (yield* wasStopped(wake)) return;
          if (
            author !== undefined &&
            wake.lane.mode === "reply" &&
            body.length <= 600 &&
            !body.includes(AVALON_FIGURE_SCHEME) &&
            !avalonIsStructured(body) &&
            !(yield* hasFigures(wake)) &&
            (yield* gate
              .setChoiceOutcome(
                author,
                { chatId: wake.lane.chatId, text: body },
                repliedBy(wake, last.ordinal),
              )
              .pipe(Effect.orElseSucceed(() => false)))
          )
            return { _tag: "choice" } as const;
          const earlier = wake.replied
            ? undefined
            : yield* askMessage(wake).pipe(Effect.orElseSucceed(() => undefined));
          const sameAsk =
            earlier !== undefined && earlier.body.length + text.length + 2 <= REPLY_PART_CHARS;
          const cardId =
            author === undefined || sameAsk
              ? null
              : yield* chat
                  .replyCard(author, wake.lane.chatId)
                  .pipe(Effect.orElseSucceed(() => null));
          const join: Slot | undefined = sameAsk
            ? { ...earlier, earlier: true }
            : cardId !== null
              ? { messageId: cardId, body: "" }
              : undefined;
          const joined =
            join === undefined
              ? undefined
              : yield* appendTo(wake, join, join.earlier === true ? text : body, last.ordinal);
          if (
            joined !== undefined &&
            !(
              joined._tag === "withheld" &&
              joined.reason === "not_found" &&
              joined.ownMessageId === undefined
            )
          )
            return { ...joined, ...(join?.earlier === true ? { earlier: true } : {}) };
          return yield* deliver(wake, `reply:${segments[0]!.id}`, parts, last.ordinal, {
            namedOnly: index < slots.length - 1,
          });
        }),
      );
      if (result === undefined) {
        stopped = true;
        yield* drop;
        continue;
      }
      if (result._tag === "withheld") {
        setOutcome("withheld");
        yield* refusedReply(wake, text, result, last.ordinal);
        continue;
      }
      setOutcome("posted");
      wake.answered = true;
      wake.replied = true;
      if (result._tag !== "choice") wake.lastReply = "last" in result ? result.last : result;
      yield* stamp(wake, "posted_at");
    }
    return stopped || (yield* wasStopped(wake));
  });

  const holdSend = Effect.fn("AvalonReplyBridge.holdSend")(
    function* (wake: Wake, clientMessageId: string, text: string) {
      const lead = yield* agent(wake);
      if (lead === undefined) return yield* new AvalonReplySendError({ reason: "not running" });
      const [owner] = yield* sql<{ name: string }>`SELECT p.display_name AS name FROM avalon_leads l
        JOIN avalon_people p ON p.org_id = l.org_id AND p.person_id = ${lead.ownerPersonId}
        JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
        WHERE l.org_id = ${wake.orgId} AND l.agent_id = ${wake.agentId}
          AND c.chat_id = ${wake.lane.chatId} AND c.kind = 'direct'
          AND c.direct_key = ${directKey(lead.ownerPersonId, wake.agentId)}`;
      if (owner === undefined)
        return yield* new AvalonReplySendError({ reason: "non-owner check-in" });
      const next = yield* nextCheckIn(wake.orgId, lead.ownerPersonId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      if (next === undefined) return yield* new AvalonReplySendError({ reason: "no check-in" });
      yield* gate.amend(
        lead,
        wake.lane.chatId,
        holdLine({
          orgId: wake.orgId,
          chatId: wake.lane.chatId,
          personId: lead.ownerPersonId,
          key: clientMessageId,
          body: text,
          audience: "chat",
          at: next.fallbackAt,
          deferred: "check_in",
          wakeupId: wake.wakeupId,
          agentId: wake.agentId,
        }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(
            () =>
              // oxlint-disable-next-line t3code/require-error-cause -- the send result crosses the agent boundary; the hold record is private.
              new AvalonChatError({ reason: "unavailable", message: SEND_REFUSALS["not posted"] }),
          ),
        ),
      );
      return { held: true as const, when: leftNote(owner.name, next, owner.name) };
    },
    Effect.catchTags({
      AvalonChatError: () => Effect.fail(new AvalonReplySendError({ reason: "not posted" })),
      SqlError: () => Effect.fail(new AvalonReplySendError({ reason: "not posted" })),
    }),
  );

  /**
   * When an automated GitHub wake is configured for `notifyMode = 'chat'` with a live target chat
   * in the same org (e.g. a `#github` channel), route its `avalon_send` there instead of owner DM.
   */
  const githubNotifyChat = Effect.fn("AvalonReplyBridge.githubNotifyChat")(function* (wake: Wake) {
    if (wake.startedByPerson) return undefined;
    const [row] = yield* sql<{ chatId: AvalonChatId }>`SELECT p.notify_chat_id AS "chatId"
      FROM avalon_events e
      JOIN avalon_github_repo_prefs p
        ON p.org_id = e.org_id AND p.repo = lower(json_extract(e.json, '$.repo'))
      JOIN avalon_chats c
        ON c.org_id = p.org_id AND c.chat_id = p.notify_chat_id AND c.archived_at IS NULL
      JOIN avalon_chat_members cm
        ON cm.org_id = c.org_id AND cm.chat_id = c.chat_id
          AND cm.principal_kind = 'agent' AND cm.agent_id = ${wake.agentId} AND cm.left_at IS NULL
      WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId}
        AND e.tag = 'github' AND json_extract(e.json, '$.askedBy') IS NULL
        AND p.notify_mode = 'chat' AND p.notify_chat_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM avalon_events other WHERE other.org_id = e.org_id
          AND other.wakeup_id = e.wakeup_id
          AND (other.tag <> 'github' OR json_extract(other.json, '$.askedBy') IS NOT NULL))
      ORDER BY e.event_id LIMIT 1`;
    if (!row) return undefined;
    return (yield* githubOwnerChat(wake.orgId, row.chatId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    ))
      ? row.chatId
      : undefined;
  });

  /**
   * A turn only GitHub started, for no one who asked, in the agent's chat with its owner while a
   * check-in reaches the owner: its quiet line waits for that check-in with the rest.
   */
  const routineGitHub = Effect.fn("AvalonReplyBridge.routineGitHub")(function* (wake: Wake) {
    if (wake.startedByPerson) return false;
    const [row] = yield* sql<{ owner: AvalonPersonId }>`SELECT a.owner_person_id AS owner
      FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${wake.orgId} AND l.agent_id = ${wake.agentId}
        AND l.owner_chat_id = ${wake.lane.chatId}
        AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = l.org_id
          AND e.wakeup_id = ${wake.wakeupId} AND e.tag = 'github')
        AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = l.org_id
          AND e.wakeup_id = ${wake.wakeupId}
          AND (e.tag <> 'github' OR json_extract(e.json, '$.askedBy') IS NOT NULL))`;
    if (row === undefined) return false;
    const next = yield* nextCheckIn(wake.orgId, row.owner).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return next !== undefined;
  });

  /**
   * A turn only GitHub triggers started, for no one who asked, on repos set to `github_only`
   * (the default): only a `now` send reaches anyone; the turn's prompt is not the only guard.
   */
  const githubOnly = Effect.fn("AvalonReplyBridge.githubOnly")(function* (wake: Wake) {
    if (wake.startedByPerson) return false;
    const [row] = yield* sql<{ total: number; githubOnly: number }>`SELECT COUNT(*) AS total,
        COUNT(*) FILTER (WHERE e.tag = 'github' AND json_extract(e.json, '$.trigger') IS NOT NULL
          AND json_extract(e.json, '$.askedBy') IS NULL
          AND COALESCE(p.notify_mode, 'github_only') NOT IN ('check_in', 'chat')) AS "githubOnly"
      FROM avalon_events e
      LEFT JOIN avalon_github_repo_prefs p
        ON p.org_id = e.org_id AND p.repo = lower(trim(json_extract(e.json, '$.repo')))
      WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId}`;
    return row !== undefined && row.total > 0 && row.githubOnly === row.total;
  });

  const storedSend = Effect.fn("AvalonReplyBridge.storedSend")(function* (
    wake: Pick<Wake, "orgId" | "wakeupId" | "agentId">,
    chatId: AvalonChatId,
  ) {
    const key = sendClientMessageId(wake.wakeupId);
    const prefix = `${key}:`;
    const [receipt] = yield* sql<{
      key: string;
      hash: string;
    }>`SELECT call_key AS key, request_hash AS hash
      FROM avalon_lead_tool_calls WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
        AND call_key GLOB ${`${prefix}*`} ORDER BY call_key LIMIT 1`;
    const [posted] = yield* sql<{
      messageId: AvalonMessageId;
      body: string;
      attachmentsJson: string | null;
    }>`SELECT message_id AS "messageId", body, attachments_json AS "attachmentsJson" FROM avalon_messages
      WHERE org_id = ${wake.orgId} AND chat_id = ${chatId} AND author_agent_id = ${wake.agentId}
        AND source_wakeup_id = ${wake.wakeupId} AND client_message_id = ${storedClientId("send", key)}
      ORDER BY seq LIMIT 1`;
    const [held] = yield* sql`SELECT 1 FROM avalon_held_posts WHERE org_id = ${wake.orgId}
      AND chat_id = ${chatId} AND agent_id = ${wake.agentId} AND kind = ${key}
      ORDER BY hold_id LIMIT 1`;
    if (receipt === undefined && posted === undefined && held === undefined) return;
    // Old in-flight sends have no stored steer boundary, so recovery must not repost their text.
    const through = receipt === undefined ? Infinity : Number(receipt.key.slice(prefix.length));
    // Exclude automatically placed reply pictures so recovered receipts match a first send's file list.
    const pictureIds = new Set(
      posted === undefined
        ? []
        : (yield* sql<{ attachmentId: string }>`SELECT attachment_id AS "attachmentId"
              FROM avalon_turn_figures
              WHERE org_id = ${wake.orgId} AND message_id = ${posted.messageId}
                AND kind = 'picture' AND attachment_id IS NOT NULL`).map((row) => row.attachmentId),
    );
    const attachments = (
      posted?.attachmentsJson === undefined || posted.attachmentsJson === null
        ? []
        : Option.getOrElse(decodeStoredAttachments(posted.attachmentsJson), () => [])
    ).filter((one) => !pictureIds.has(one.id));
    return {
      through,
      hash: receipt?.hash,
      posted:
        posted === undefined
          ? undefined
          : { messageId: posted.messageId, body: posted.body, attachments },
      held: held !== undefined,
    };
  });

  // When the turn last read its chat's newest messages itself, by its own tool call.
  const lastLook = Effect.fn("AvalonReplyBridge.lastLook")(function* (wake: Wake) {
    const [row] = yield* sql<{ runId: RunId | null }>`SELECT run_id AS "runId" FROM avalon_wakeups
      WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}`;
    if (row?.runId == null) return -Infinity;
    const { turnItems } = yield* turnRecords(threads, wake.threadId, row.runId, {
      turnItemTypes: ["dynamic_tool"],
      turnItemStatuses: ["completed"],
    });
    return Math.max(
      ...turnItems.map((item) =>
        item.type === "dynamic_tool" &&
        /(?:^|__|\.)avalon_chat_read$/.test(item.toolName ?? "") &&
        readsNewest(item.input, wake.lane.chatId) &&
        item.startedAt !== null
          ? DateTime.toEpochMillis(item.startedAt)
          : -Infinity,
      ),
    );
  });

  // What people wrote in the turn's chat that it hasn't read: still queued, or joining the turn with
  // no sign yet that the model has it. `gate.read` decides what the turn may be shown.
  const unreadWords = Effect.fn("AvalonReplyBridge.unreadWords")(
    function* (wake: Wake) {
      const rows = yield* sql<{ messageId: AvalonMessageId; name: string; at: number }>`SELECT
          m.message_id AS "messageId", p.display_name AS name, e.received_at AS at
        FROM avalon_events e
        JOIN avalon_messages m ON m.org_id = e.org_id
          AND m.message_id = json_extract(e.json, '$.messageId')
        JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
        WHERE e.org_id = ${wake.orgId} AND e.agent_id = ${wake.agentId} AND e.tag = 'chat.message'
          AND m.chat_id = ${wake.lane.chatId} AND m.status = 'posted'
          AND ${sql.literal(typedSql("m"))}
          AND ((e.state = 'queued' AND e.received_at >= ${wake.startedAt})
            OR (e.state = 'claimed' AND e.wakeup_id = ${wake.wakeupId}
              AND NOT ${forReply(sql, wake.wakeupId)}
              AND NOT ${forReply(sql, wake.wakeupId, wake.steers.values())}))
        GROUP BY m.message_id ORDER BY m.seq`;
      const looked = rows.length === 0 ? -Infinity : yield* lastLook(wake);
      const unread = rows.filter((row) => row.at > looked);
      const reader = unread.length === 0 ? undefined : yield* agent(wake);
      if (reader === undefined) return [];
      const each = Math.floor(UNREAD_CHARS / unread.length);
      const found = yield* Effect.forEach(unread, ({ messageId, name }) =>
        gate.read(reader, { chatId: wake.lane.chatId, messageId }).pipe(
          Effect.map((messages) =>
            messages.map(({ body }) => ({
              name: cappedText(name),
              body: body.trim() === "" ? "(a file, no words)" : cappedText(body, each),
            })),
          ),
        ),
      );
      return found.flat();
    },
    // A failed look never keeps the agent from speaking.
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't look for unread words", { cause }).pipe(Effect.as([])),
    ),
  );

  const holdAsk = Effect.fn("AvalonReplyBridge.holdAsk")(
    function* (input: Pick<SendInput, "orgId" | "wakeupId">) {
      const wake = byWakeup.get(input.wakeupId);
      if (wake === undefined || wake.orgId !== input.orgId) return undefined;
      return yield* wake.lock.withPermits(1)(
        Effect.gen(function* () {
          if (wake.done || wake.heldBack !== undefined || (yield* wasStopped(wake)))
            return undefined;
          yield* replyBoundary(wake, true);
          const said = yield* unreadWords(wake);
          if (said.length === 0) return undefined;
          wake.heldBack = "ask";
          return heldForWords("avalon_ask", said);
        }),
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't check a question", { cause }).pipe(Effect.as(undefined)),
    ),
  );

  const update = Effect.fn("AvalonReplyBridge.update")(function* (input: UpdateInput) {
    const wake = byWakeup.get(input.wakeupId);
    const notRunning = new AvalonReplyUpdateError({ reason: "not running" });
    if (wake === undefined || wake.orgId !== input.orgId) return yield* notRunning;
    return yield* wake.lock.withPermits(1)(
      Effect.gen(function* () {
        const words = normalized(input.text);
        const shown = yield* sql.withTransaction(
          Effect.gen(function* () {
            if (
              wake.done ||
              (yield* skipCutoff(wake)) !== undefined ||
              byWakeup.get(input.wakeupId) !== wake ||
              (yield* wasStopped(wake))
            )
              return yield* notRunning;
            if (wake.lane.quiet === true)
              return yield* new AvalonReplyUpdateError({ reason: "quiet" });
            if (wake.lane.mode !== "reply")
              return yield* new AvalonReplyUpdateError({ reason: "trigger" });
            if (wake.lane.direct !== true)
              return yield* new AvalonReplyUpdateError({ reason: "not direct" });
            if (wake.sendReceipt !== undefined || wake.sentThrough !== undefined || wake.replied)
              return yield* new AvalonReplyUpdateError({ reason: "already sent" });
            if (input.text.length > 600 || avalonIsStructured(input.text))
              return yield* new AvalonReplyUpdateError({ reason: "too long" });
            if (wake.updates.includes(words))
              return yield* new AvalonReplyUpdateError({ reason: "same" });
            const key = yield* updateClientMessageId(wake.wakeupId, input.text).pipe(
              Effect.provideService(Digest.Digest, digest),
            );
            const result = yield* deliver(wake, key, [input.text], Infinity, {
              silent: true,
              answers: false,
            });
            if (result._tag === "withheld")
              return yield* new AvalonReplyUpdateError({ reason: "withheld", why: result.message });
            return { shown: true, messageId: result.messageId } satisfies UpdateResult;
          }),
        );
        wake.updates.push(words);
        wake.lastOutputAt = yield* Clock.currentTimeMillis;
        yield* show(wake, wake.live.state, wake.live.label, wake.lastOutputAt);
        return shown;
      }).pipe(
        Effect.mapError((error) =>
          error._tag === "AvalonReplyUpdateError"
            ? error
            : new AvalonReplyUpdateError({ reason: "withheld" }),
        ),
        Effect.uninterruptible,
      ),
    );
  });

  const send = Effect.fn("AvalonReplyBridge.send")(function* (input: SendInput, kept?: PageAsked) {
    const { level: requestedLevel } = input;
    if (requestedLevel === "update") return yield* update(input);
    const wake = byWakeup.get(input.wakeupId);
    const notRunning = new AvalonReplySendError({ reason: "not running" });
    const alreadySent = new AvalonReplySendError({ reason: "already sent" });
    if (wake === undefined || wake.orgId !== input.orgId) return yield* notRunning;
    return yield* wake.lock.withPermits(1)(
      Effect.gen(function* () {
        yield* replyBoundary(wake, true);
        if ((yield* skipCutoff(wake)) !== undefined)
          return yield* new AvalonReplySendError({ reason: "already skipped" });
        if (wake.lane.quiet === true) return yield* new AvalonReplySendError({ reason: "quiet" });
        const baseHash = yield* digest
          .digest(
            Digest.sha256,
            new TextEncoder().encode(stableStringify([input.text, requestedLevel])),
          )
          .pipe(Effect.map(Hex.encode));
        const requestedIds = new Set(
          input.requestedFileIds ?? (input.attachments ?? []).map((one) => one.id),
        );
        const hash = `${baseHash}:${stableStringify([...requestedIds].toSorted())}`;
        const clientMessageId = sendClientMessageId(wake.wakeupId);
        // Check existing receipts and repeats before copying any file bytes so replays and refusals copy nothing.
        if (yield* wasStopped(wake)) return yield* notRunning;
        if (wake.sendReceipt !== undefined) {
          if (
            wake.sendReceipt.text !== input.text ||
            wake.sendReceipt.level !== requestedLevel ||
            !fileSetMatches(requestedIds, wake.sendReceipt.files)
          )
            return yield* alreadySent;
          return wake.sendReceipt.result;
        }
        if (wake.done || byWakeup.get(input.wakeupId) !== wake) return yield* notRunning;
        const body = yield* decodeSendText(input.text).pipe(
          // oxlint-disable-next-line t3code/require-error-cause -- a schema error can contain the full unpublished draft.
          Effect.mapError(() => new AvalonReplySendError({ reason: "not posted" })),
        );
        const existingStored = yield* storedSend(wake, wake.lane.chatId);
        if (existingStored !== undefined) {
          const parsed =
            existingStored.hash === undefined ? undefined : parseSendHash(existingStored.hash);
          if (parsed !== undefined && parsed.baseHash !== baseHash) return yield* alreadySent;
          if (existingStored.posted !== undefined) {
            const sentFiles = sentFilesFrom(existingStored.posted.attachments, parsed?.fileIds);
            if (!fileSetMatches(requestedIds, sentFiles)) return yield* alreadySent;
            const result = sendResultFor(existingStored.posted.messageId, sentFiles.names);
            wake.sentThrough = existingStored.through;
            wake.sendReceipt = {
              text: input.text,
              level: requestedLevel,
              result,
              files: sentFiles,
            };
            wake.answered = true;
            wake.replied = true;
            return result;
          }
          if (requestedIds.size > 0) return yield* alreadySent;
        }
        if (input.prepareAttachments !== undefined && requestedLevel !== "check_in") {
          const text = yield* replyText(wake, body);
          if (text === "") return yield* new AvalonReplySendError({ reason: "not posted" });
          if (alreadySaid(kept?.said ?? (yield* saidBodies(wake)), text))
            return yield* new AvalonReplySendError({ reason: "repeat" });
        }
        const prepared =
          input.prepareAttachments === undefined ? undefined : yield* input.prepareAttachments();
        const attachments = prepared?.attachments ?? input.attachments;
        const committed = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              if (yield* wasStopped(wake)) return yield* notRunning;
              if (wake.done || byWakeup.get(input.wakeupId) !== wake) return yield* notRunning;
              if ((yield* skipCutoff(wake)) !== undefined)
                return yield* new AvalonReplySendError({ reason: "already skipped" });
              const routedChatId = yield* githubNotifyChat(wake);
              const sendWake =
                routedChatId === undefined
                  ? wake
                  : { ...wake, lane: { ...wake.lane, chatId: routedChatId } };
              const stored = yield* storedSend(sendWake, sendWake.lane.chatId);
              if (stored !== undefined) {
                const parsed = stored.hash === undefined ? undefined : parseSendHash(stored.hash);
                if (parsed !== undefined && parsed.baseHash !== baseHash) return yield* alreadySent;
                if (stored.posted !== undefined) {
                  const sentFiles = sentFilesFrom(stored.posted.attachments, parsed?.fileIds);
                  if (!fileSetMatches(requestedIds, sentFiles)) return yield* alreadySent;
                  return {
                    result: sendResultFor(stored.posted.messageId, sentFiles.names),
                    through: stored.through,
                    last: undefined,
                    files: sentFiles,
                    postedAttachments: stored.posted.attachments,
                  };
                }
              }
              const [reminder] = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${wake.orgId}
                AND agent_id = ${wake.agentId} AND wakeup_id = ${wake.wakeupId} AND tag = 'deferral.due'
                AND json_extract(json, '$.subject.type') = 'reminder' ORDER BY event_id LIMIT 1`;
              // A schedule's page rings whatever level was asked: the person set it to hear it.
              const paged =
                requestedLevel === "quiet" &&
                (yield* pendingPages(wake)).length > 0 &&
                (yield* scheduledTurn(wake));
              // A held post is read by the next company check-in: a private turn's posts quietly.
              const level =
                wake.startedByPerson || reminder !== undefined || paged
                  ? "now"
                  : routedChatId !== undefined
                    ? requestedLevel === "check_in"
                      ? "quiet"
                      : requestedLevel
                    : requestedLevel === "quiet" &&
                        (attachments?.length ?? 0) === 0 &&
                        (yield* routineGitHub(wake))
                      ? "check_in"
                      : requestedLevel === "check_in" &&
                          (yield* privateTo(wake).pipe(
                            Effect.provideService(SqlClient.SqlClient, sql),
                          )) !== null
                        ? "quiet"
                        : requestedLevel;
              if (requestedLevel !== "now" && (yield* githubOnly(wake)))
                return yield* new AvalonReplySendError({ reason: "github only" });
              if (stored !== undefined) {
                if (!stored.held || level !== "check_in") return yield* alreadySent;
                return {
                  result: yield* holdSend(wake, clientMessageId, body),
                  through: stored.through,
                  last: undefined,
                  files: sentFilesFrom([]),
                  postedAttachments: [] as ReadonlyArray<AvalonAttachment>,
                };
              }
              // Returned, not failed: what `gate.read` marks the turn with must commit.
              if (
                kept === undefined &&
                wake.heldBack === undefined &&
                level !== "check_in" &&
                routedChatId === undefined
              ) {
                const said = yield* unreadWords(wake);
                if (said.length > 0) return { held: heldForWords("avalon_send", said) };
              }
              // A schedule's text with no page, or one that says its page again, goes back to the
              // agent once (`SEND_REFUSALS`); one with files is already made, and a quiet morning's
              // line needs none.
              if (
                wake.pageAsked === undefined &&
                wake.pageFailed === undefined &&
                (attachments?.length ?? 0) === 0 &&
                !wake.startedByPerson &&
                (yield* scheduledWake(wake.orgId, wake.wakeupId, wake.lane).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.orElseSucceed(() => false),
                ))
              ) {
                const paged = (yield* pendingPages(wake)).length > 0 || (yield* postedPage(wake));
                const back = paged
                  ? wake.pageSentences !== undefined &&
                    avalonVisualRepeats(input.text, wake.pageSentences)
                    ? "page repeated"
                    : undefined
                  : (yield* quietLine(wake, input.text))
                    ? undefined
                    : "page owed";
                if (back !== undefined) {
                  wake.pageAsked = {
                    reason: back,
                    text: input.text,
                    level: requestedLevel,
                    through: lastSteerOf(wake),
                    ordinal: Math.max(-1, ...wake.heard.map((one) => one.ordinal)) + 1,
                    said: yield* saidBodies(wake),
                    parts: yield* replyParts(wake, yield* replyText(wake, body)),
                  };
                  return yield* new AvalonReplySendError({ reason: back });
                }
              }
              const through = kept?.through ?? lastSteerOf(wake);
              const delivered =
                level === "check_in"
                  ? undefined
                  : yield* sentWords(
                      sendWake,
                      clientMessageId,
                      body,
                      level === "quiet" ? true : undefined,
                      attachments,
                      kept,
                    );
              const postedAttachments = delivered?.attachments ?? [];
              const sentAttachments =
                delivered === undefined || attachments === undefined
                  ? []
                  : attachments.filter((copy) =>
                      postedAttachments.some((keptCopy) => keptCopy.id === copy.id),
                    );
              const files = sentFilesFrom(
                sentAttachments,
                delivered !== undefined && sentAttachments.length === (attachments?.length ?? 0)
                  ? requestedIds
                  : new Set(),
              );
              const result: SendResult =
                delivered === undefined
                  ? yield* holdSend(wake, clientMessageId, body)
                  : sendResultFor(delivered.messageId, files.names);
              // A posted send marks its events in `deliver`; a held one is answered here.
              if (delivered === undefined) yield* repliedBy(wake, kept?.ordinal ?? Infinity)();
              // The steer boundary belongs to the committed send, not to the provider transcript.
              const receiptKey = `${clientMessageId}:${through}`;
              const [receipt] =
                yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
                  VALUES (${wake.orgId}, ${wake.wakeupId}, ${receiptKey}, ${hash})
                  ON CONFLICT DO NOTHING RETURNING call_key`;
              if (receipt === undefined) return yield* alreadySent;
              return { result, through, last: delivered?.last, files, postedAttachments };
            }),
          )
          .pipe(
            Effect.onError(() => (prepared === undefined ? Effect.void : prepared.drop([]))),
            Effect.catchTags({
              withheld: Effect.fnUntraced(function* ({ text, ...result }) {
                yield* refusedReply(wake, text, result, kept?.ordinal ?? Infinity);
                return yield* new AvalonReplySendError({ reason: "not posted" });
              }),
            }),
          );
        if (prepared !== undefined)
          yield* prepared.drop("held" in committed ? [] : committed.postedAttachments);
        if ("held" in committed) {
          wake.heldBack = "send";
          return yield* new AvalonReplySendError({ reason: "person wrote", held: committed.held });
        }
        const { result, through, last, files } = committed;
        wake.sentThrough = through;
        wake.sendReceipt = { text: input.text, level: requestedLevel, result, files };
        wake.answered = true;
        if (last !== undefined) {
          wake.lastReply = last;
          wake.replied = true;
          yield* stamp(wake, "posted_at");
        }
        return result;
      }).pipe(
        Effect.mapError((error) =>
          error._tag === "AvalonReplySendError" || error._tag === "AvalonChatError"
            ? error
            : new AvalonReplySendError({ reason: "not posted" }),
        ),
        Effect.uninterruptible,
      ),
    );
  });

  const decide = Effect.fn("AvalonReplyBridge.decide")(function* (
    wake: Wake,
    segment: Segment,
    next: SegmentNext | null,
  ) {
    if (segment.outcome !== null || !segment.complete) return;
    const decision = classifySegment(segment.text, next, wake.startedByPerson, segment.finalAnswer);
    if (decision === null) return;
    switch (decision) {
      case "post":
        segment.outcome = "held";
        return;
      case "note":
        segment.outcome = "note";
        wake.notes.push(segment);
        yield* journal(wake, [`Note: ${cutLabel(segment.text)}`]);
        return;
      case "empty":
      case "dropped":
        segment.outcome = decision;
    }
  });

  // A message steered in asks something new: the text answering it is a reply of its own.
  const reopen = (wake: Wake, item: OrchestrationV2TurnItem) => {
    if (item.status !== "completed") return;
    if (item.type !== "user_message" || !isSteerMessage(wake.wakeupId, item.messageId)) return;
    if (!wake.steers.has(item.ordinal)) {
      const n = Number(item.messageId.slice(item.messageId.lastIndexOf(":") + 1));
      wake.steers.set(item.ordinal, n);
      wake.heard.push({ ordinal: item.ordinal, eventIds: wake.steerEvents.get(n) ?? [] });
      if (wake.steerEvents.get(n)?.length && wake.lane.mode === "notice")
        wake.lane = { ...wake.lane, mode: "reply", owed: true, voice: "text" };
    }
  };
  // Unknown until the next item or the run's end: a short segment then is the reply.
  const nextAfter = (wake: Wake, ordinal: number): SegmentNext | null => {
    let nearest = Infinity;
    let next: SegmentNext | null = null;
    for (const [position, kind] of wake.tools) {
      if (position <= ordinal || position >= nearest) continue;
      nearest = position;
      next = kind;
    }
    for (const segment of wake.segments.values()) {
      if (segment.ordinal <= ordinal || segment.ordinal >= nearest) continue;
      nearest = segment.ordinal;
      next = "text";
    }
    return next;
  };

  const segmentFor = (wake: Wake, { id, ordinal, phase }: AnswerItem) => {
    let segment = wake.segments.get(id);
    if (segment === undefined) {
      segment = {
        id,
        ordinal,
        text: "",
        finalAnswer: phase === "final_answer",
        complete: false,
        outcome: null,
      };
      wake.segments.set(id, segment);
    } else if (phase === "final_answer" && !segment.finalAnswer) {
      segment.finalAnswer = true;
      if (segment.outcome === "note") segment.outcome = null;
    }
    return segment;
  };
  const pendingBefore = (wake: Wake, ordinal: number) =>
    [...wake.segments.values()]
      .filter(
        (segment) => segment.outcome === null && segment.complete && segment.ordinal < ordinal,
      )
      .toSorted((a, b) => a.ordinal - b.ordinal);

  /**
   * T3's own secret card, drawn in the direct chat the agent is answering: what it asks, never the
   * value, which goes from T3's card to T3's store. It waits on that chat's one person, the only
   * one who can see or answer it (`secretAddressee`), or for a key `avalon_connection_key` asked, on
   * the person it asked, still alone there (`secretAsker`). With no such person it isn't drawn.
   */
  const secretCard = Effect.fn("AvalonReplyBridge.secretCard")(
    function* (wake: Wake, item: Extract<OrchestrationV2TurnItem, { type: "secret_request" }>) {
      const cardId = AvalonWidgetId.make(`${STORED_ID.secretRequest}${item.id}`);
      // A drawn card keeps its use and its person on its answer, whenever `avalon_connection_key`
      // lets go of it.
      const pending = wake.secrets.get(cardId);
      const asked = item.delivery === undefined ? askedFor(item.threadId, item.label) : undefined;
      wake.secretItems.set(item.id, item.threadId);
      const to =
        pending !== undefined
          ? pending.to
          : asked === undefined
            ? yield* secretAddressee(wake)
            : (yield* secretAsker(wake, { allowAfterOutside: true }))?.personId === asked.person
              ? asked.person
              : undefined;
      if (to === undefined) return;
      const use = asked?.use ?? pending?.state.use;
      const stamp =
        pending !== undefined || asked?.afterReading !== undefined
          ? undefined
          : yield* outsideStamp(wake);
      const afterReading =
        pending?.state.afterReading ??
        asked?.afterReading ??
        (stamp === undefined
          ? undefined
          : renderSource(stamp, yield* ownerLevel(wake.orgId, to), to));
      const reason =
        afterReading === undefined ||
        item.reason.startsWith(`Requested after reading ${afterReading}.`)
          ? item.reason
          : `Requested after reading ${afterReading}.\n\n${item.reason}`;
      const state: AvalonSecretRequestCardState = {
        type: "secret_request",
        threadId: item.threadId,
        id: item.id,
        label: item.label,
        reason,
        ...(item.url === undefined ? {} : { url: item.url }),
        ...(item.placeholder === undefined ? {} : { placeholder: item.placeholder }),
        ...(item.delivery === undefined ? {} : { delivery: item.delivery }),
        ...(item.fields === undefined ? {} : { fields: item.fields }),
        secretStatus: item.secretStatus,
        ...(item.delivery === "file" ? { lifetime: "reply" as const } : {}),
        ...(use === undefined ? {} : { use }),
        ...(afterReading === undefined ? {} : { afterReading }),
      };
      const audience: WriteAudience =
        to === (yield* ownerOf(wake.orgId, wake.agentId)) ? "owner" : "chat";
      const widgetId = yield* postCard({
        orgId: wake.orgId,
        chatId: wake.lane.chatId,
        agentId: wake.agentId,
        widgetId: cardId,
        type: AVALON_SECRET_REQUEST_CARD,
        text: `Asked for: ${item.label}`,
        state,
        to,
        sourceWakeupId: wake.wakeupId,
      });
      if (item.secretStatus === "pending") {
        wake.secrets.set(widgetId, { state, audience, to });
        wake.lastOutputAt = yield* Clock.currentTimeMillis;
        yield* show(wake, "working", PHASE_LABELS.secret);
        return;
      }
      const waited = wake.secrets.delete(widgetId);
      yield* updateCard(wake.orgId, widgetId, state, true, undefined, audience);
      if (waited && wake.secrets.size === 0) {
        wake.lastOutputAt = yield* Clock.currentTimeMillis;
        yield* show(wake, "working", PHASE_LABELS.tool);
      }
    },
    withCardServices,
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't draw a secret request in the chat", { cause }),
    ),
  );

  // Per stream event for registered lead threads only; a span each would swamp tracing.
  const onItem = Effect.fnUntraced(function* (wake: Wake, item: OrchestrationV2TurnItem) {
    wake.latest = Math.max(wake.latest, item.ordinal);
    if (item.type === "secret_request") return yield* secretCard(wake, item);
    const now = yield* Clock.currentTimeMillis;
    wake.lastOutputAt = now;
    reopen(wake, item);
    const early = wake.earlyTool;
    if (
      early !== undefined &&
      isToolItem(item) &&
      item.providerTurnId === early.providerTurnId &&
      item.nativeItemRef?.nativeId === early.toolUseId
    )
      delete wake.earlyTool;
    if (item.type === "assistant_message" && isAnswer(item)) {
      const segment = segmentFor(wake, item);
      for (const earlier of pendingBefore(wake, item.ordinal))
        yield* decide(wake, earlier, nextAfter(wake, earlier.ordinal));
      if (segment.outcome !== null) return;
      segment.text = textOf(item);
      segment.ordinal = item.ordinal;
      if (segment.text.trim() !== "") yield* stamp(wake, "first_token_at");
      if (item.streaming) {
        if (wake.earlyTool !== undefined) return;
        yield* wake.lane.voice === "send"
          ? show(wake, "thinking", PHASE_LABELS.thinking)
          : show(wake, "writing", PHASE_LABELS.writing);
        return;
      }
      segment.complete = true;
      // The final transcript item can be the terminal diagnostic, even when it is structured.
      const next = nextAfter(wake, segment.ordinal);
      if (next !== null) return yield* decide(wake, segment, next);
      return;
    }
    if (item.type === "reasoning" || item.type === "assistant_message") {
      if (wake.earlyTool === undefined) yield* show(wake, "thinking", PHASE_LABELS.thinking);
      return;
    }
    if (!isToolItem(item)) return;
    wake.tools.set(item.ordinal, toolNext(item));
    for (const earlier of pendingBefore(wake, item.ordinal))
      yield* decide(wake, earlier, nextAfter(wake, earlier.ordinal));
    if (wake.earlyTool !== undefined || item.ordinal < wake.latest) return;
    if (item.status === "pending" || item.status === "running" || item.status === "waiting") {
      const label = toolLabel(item);
      if (label !== null) yield* show(wake, "working", label);
      return;
    }
    // The latest call ended: the model is deciding what comes next.
    yield* show(wake, "thinking", PHASE_LABELS.thinking);
  });

  const onToolStart = Effect.fn("AvalonReplyBridge.toolBlockStart")(function* (
    start: ToolBlockStarts.ToolBlockStart,
  ) {
    const wake = wakes.get(start.threadId);
    if (
      wake === undefined ||
      (start.messageId !== wakeupMessageId(wake.wakeupId) &&
        !isAdoptedRunMessage(wake.wakeupId, start.messageId))
    )
      return;
    yield* wake.lock
      .withPermits(1)(
        Effect.gen(function* () {
          if (wake.done) return;
          wake.workedAt = wake.lastOutputAt = yield* Clock.currentTimeMillis;
          const label = toolNameLabel(start.toolName);
          if (label === null) return;
          // Claude projects Agent launches as subagents, not matching tool items.
          if (start.toolName !== "Agent") wake.earlyTool = start;
          else delete wake.earlyTool;
          yield* show(wake, "working", label);
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon tool block start failed", { cause }),
        ),
      );
  });

  const onEvent = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    const wake = wakes.get(event.threadId) ?? helperParents.get(event.threadId);
    if (wake === undefined) return;
    const at = activityAt(event);
    if (at !== undefined) wake.workedAt = Math.max(wake.workedAt, at);
    yield* wake.lock
      .withPermits(1)(
        Effect.gen(function* () {
          // An event read before the wake-up ended must not bring its line or draft back.
          if (wake.done) return;
          // Only activity crosses from a helper to its parent, never its text or tool arguments.
          if (wake.threadId !== event.threadId) {
            if (at === undefined || at <= wake.lastOutputAt || !helperParents.has(event.threadId))
              return;
            wake.lastOutputAt = at;
            if (wake.state === "stalled") yield* show(wake, wake.live.state, wake.live.label);
            return;
          }
          if (event.type === "turn-item.updated")
            return yield* onItem(wake, resolveToolItem(event.payload));
          if (event.type === "provider-turn.updated" || event.type === "run.updated") {
            wake.lastOutputAt = yield* Clock.currentTimeMillis;
            if (wake.state === "stalled") yield* show(wake, wake.live.state, wake.live.label);
          }
          if (
            event.type === "provider-turn.updated" &&
            event.payload.completedAt !== null &&
            event.payload.id === wake.earlyTool?.providerTurnId
          ) {
            delete wake.earlyTool;
            yield* show(wake, "thinking", PHASE_LABELS.thinking);
          }
          // The provider has the turn: the model is running.
          if (
            event.type === "provider-turn.updated" &&
            event.payload.status === "running" &&
            wake.live.state === "starting"
          )
            yield* show(wake, "thinking", wake.opening);
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon reply bridge event failed", { cause }),
        ),
      );
  });

  const watchStall = Effect.fn("AvalonReplyBridge.watchStall")((wake: Wake) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const due = wake.lastOutputAt + STALL_MS - now;
      if (due > 0) return yield* Effect.sleep(due);
      const next = yield* wake.lock.withPermits(1)(
        Effect.gen(function* () {
          const remaining = wake.lastOutputAt + STALL_MS - (yield* Clock.currentTimeMillis);
          if (remaining > 0) return remaining;
          // Waiting on the owner's secret is waiting on them, never a stalled agent.
          if (wake.secrets.size > 0) return STALL_MS;
          if (wake.state !== "stalled") yield* show(wake, "stalled", null, wake.lastOutputAt);
          return STALL_MS;
        }),
      );
      yield* Effect.sleep(next);
    }).pipe(Effect.forever),
  );

  const settleFigures = Effect.fn("AvalonReplyBridge.settleFigures")(function* (wake: Wake) {
    if (!(yield* hasFigures(wake))) return;
    const lead = yield* agent(wake);
    if (lead === undefined) return;
    const slot = wake.lastReply;
    if (wake.withheld === null && slot !== undefined) {
      const result = yield* appendTo(wake, slot, "", -1);
      if (result._tag === "withheld") wake.withheld = { ...result, auxiliary: true };
    }
    if (!(yield* hasFigures(wake))) return;
    // What the reply had no room for follows it, each in a message of its own, never dropped: a
    // failed post is tried once more, and what still can't go is said in the chat, not only logged.
    if (wake.withheld === null) {
      const settle = gate
        .settleFigures(lead, wake.lane.chatId, wake.lane.mode === "reply" ? "answer" : "evidence")
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      if ((yield* settle) || (yield* settle)) return;
    }
    const removed = yield* chat.discardFigures({ ...wake, chatId: wake.lane.chatId });
    if (removed === 0) return;
    yield* sql.afterCommit(journal(wake, [`Omitted ${removed} unplaced answer figures.`]));
    if (wake.withheld === null && slot !== undefined)
      yield* chat
        .notice({
          orgId: wake.orgId,
          chatId: wake.lane.chatId,
          audience: "chat",
          messageId: AvalonMessageId.make(`${STORED_ID.figuresUnshown}${wake.wakeupId}`),
          sourceWakeupId: wake.wakeupId,
          body: figuresUnshownLine(removed),
        })
        .pipe(
          Effect.catchCause(() => Effect.logWarning("Avalon couldn't say figures went unshown")),
        );
  });
  const orderedItems = (projection: {
    readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  }) => projection.turnItems.toSorted((a, b) => a.ordinal - b.ordinal);
  const answerNext = (
    items: ReadonlyArray<OrchestrationV2TurnItem>,
    index: number,
  ): SegmentNext => {
    const item = items.slice(index + 1).find((next) => isAnswer(next) || isToolItem(next));
    if (item === undefined) return "end";
    return item.type === "assistant_message" ? "text" : toolNext(item);
  };
  const settle = Effect.fn("AvalonReplyBridge.settle")(function* (wake: Wake, rootRunId: RunId) {
    const projection = yield* turnRecords(threads, wake.threadId, rootRunId);
    const nudged = projection.runs.some(
      (run) => run.userMessageId === nudgeMessageId(wake.wakeupId),
    );
    wake.steers.clear();
    wake.heard.length = 1;
    if (projection.runs.length === 0) return { finalText: false, nudged };
    const items = orderedItems(projection);
    const failures = new Map<RunId, OrchestrationV2ProviderFailure>();
    const lastAnswers = new Map<RunId, TurnItemId>();
    for (const item of items) {
      if (item.runId === null) continue;
      if (item.type === "error" && item.status === "failed") failures.set(item.runId, item.failure);
      if (isAnswer(item)) lastAnswers.set(item.runId, item.id);
      else if (item.type === "assistant_message") {
        // The completed item can supply a phase missing from the live stream.
        const segment = wake.segments.get(item.id);
        if (segment !== undefined) segment.outcome = "dropped";
      }
    }
    for (const [index, item] of items.entries()) {
      reopen(wake, item);
      if (
        item.type !== "assistant_message" ||
        item.runId === null ||
        !isAnswer(item) ||
        item.streaming
      )
        continue;
      const segment = segmentFor(wake, item);
      if (segment.outcome !== null && segment.outcome !== "held") continue;
      segment.text = textOf(item, projection);
      segment.complete = true;
      const failure = failures.get(item.runId);
      if (
        failure !== undefined &&
        lastAnswers.get(item.runId) === item.id &&
        isProviderErrorText(segment.text, failure)
      ) {
        segment.outcome = "dropped";
        continue;
      }
      segment.outcome = null;
      yield* decide(wake, segment, answerNext(items, index));
    }
    const last = items.findLast((item) => isAnswer(item) || isToolItem(item));
    return {
      finalText: last !== undefined && wake.segments.get(last.id)?.outcome === "held",
      nudged,
    };
  });

  // A passed hand-off already answered its message. A new reaction or hand-back, and what people
  // say to each other in a group, can also close quietly, but only when the agent chose to skip.
  const quietAllowed = Effect.fn("AvalonReplyBridge.quietAllowed")(function* (
    wake: Wake,
    allowAcknowledgements: boolean,
  ) {
    const [row] = yield* sql<{ owed: number }>`SELECT COUNT(*) FILTER (WHERE NOT (
        (${allowAcknowledgements ? 1 : 0} = 1 AND (
          (e.tag = 'chat.reaction' AND json_extract(e.json, '$.changedFrom') IS NULL
            AND COALESCE(json_extract(e.json, '$.withdrawn'), 0) <> 1)
          OR (e.tag = 'chat.message' AND e.event_id GLOB 'handoff-back-*')
          OR (e.tag = 'chat.message' AND EXISTS (SELECT 1 FROM avalon_messages m
            JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.kind <> 'direct'
            WHERE m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
              AND NOT EXISTS (SELECT 1 FROM json_each(m.mentions_json) named
                JOIN avalon_chat_members me ON me.org_id = m.org_id AND me.member_id = named.value
                WHERE me.agent_id = ${wake.agentId})
              AND NOT EXISTS (SELECT 1 FROM avalon_messages mine WHERE mine.org_id = m.org_id
                AND mine.message_id = m.reply_to AND mine.author_agent_id = ${wake.agentId})))
        ))
        OR (e.tag = 'chat.message' AND EXISTS (SELECT 1 FROM avalon_handoffs h
          WHERE h.org_id = e.org_id AND h.message_id = json_extract(e.json, '$.messageId')
            AND h.from_agent_id = ${wake.agentId} AND (h.route_state = 'passed'
              OR (h.route_state = 'stale' AND EXISTS (SELECT 1 FROM avalon_messages n
                WHERE n.org_id = h.org_id
                  AND n.message_id = ${STORED_ID.forwardStale} || h.event_id)))))
      )) AS owed
      FROM avalon_events e WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId}
        AND ${forReply(sql, wake.wakeupId, wake.steers.values())}
        AND e.tag IN ${sql.in(PERSON_TAGS)}
      HAVING COUNT(*) > 0`;
    return row?.owed === 0;
  });

  // A tool can run before the stream delivers the user item already on the thread.
  const replyBoundary = Effect.fnUntraced(function* (wake: Wake, sending: boolean) {
    if (sending && wake.steerEvents.size === 0) return -1;
    const [row] = yield* sql<{ runId: string | null }>`SELECT run_id AS "runId" FROM avalon_wakeups
      WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND status = 'running'`;
    if (row?.runId == null) return wake.lane.mode === "notice" ? -1 : undefined;
    const projection = yield* turnRecords(threads, wake.threadId, RunId.make(row.runId));
    const items = orderedItems(projection);
    for (const item of items) reopen(wake, item);
    if (sending || wake.lane.mode === "notice" || (yield* quietAllowed(wake, true))) return -1;
    const number = lastSteerOf(wake);
    const lastSteer =
      number < 0
        ? -1
        : items.findIndex(
            (item) =>
              item.type === "user_message" &&
              item.messageId === steerMessageId(wake.wakeupId, number),
          );
    if (number >= 0 && lastSteer === -1) return undefined;
    const skipIndex = items.findLastIndex(
      (item, index) =>
        index > lastSteer &&
        item.status !== "failed" &&
        isToolItem(item) &&
        toolNext(item) === "end",
    );
    const beforeSkip = skipIndex === -1 ? items : items.slice(0, skipIndex);
    const held = beforeSkip.flatMap((item, index) => {
      if (
        index <= lastSteer ||
        item.type !== "assistant_message" ||
        !isAnswer(item) ||
        item.streaming
      )
        return [];
      const text = textOf(item, projection);
      return classifySegment(
        text,
        answerNext(items, index),
        true,
        item.phase === "final_answer",
      ) === "post"
        ? [{ ordinal: item.ordinal, text }]
        : [];
    });
    if (held.length === 0) return undefined;
    if ((yield* replyText(wake, held.map((one) => one.text).join("\n\n"))) === "") return undefined;
    return held.at(-1)!.ordinal;
  });

  const skip = Effect.fn("AvalonReplyBridge.skip")(function* (input: SkipInput) {
    const notRunning = new AvalonReplySkipError({ reason: "not running" });
    const wake = byWakeup.get(input.wakeupId);
    if (wake === undefined || wake.orgId !== input.orgId) return yield* notRunning;
    const result = "Nothing sent; this turn is over.";
    return yield* wake.lock.withPermits(1)(
      Effect.gen(function* () {
        if (wake.done || byWakeup.get(input.wakeupId) !== wake) return yield* notRunning;
        if (wake.sentThrough !== undefined) return result;
        if (wake.pageAsked !== undefined)
          return yield* new AvalonReplySkipError({ reason: wake.pageAsked.reason });
        const cutoff = yield* replyBoundary(wake, false);
        if ((yield* skipCutoff(wake)) !== undefined) return result;
        if (cutoff === undefined)
          return yield* new AvalonReplySkipError({ reason: "person waiting" });
        yield* sql.withTransaction(
          Effect.gen(function* () {
            if ((yield* wasStopped(wake)) || wake.done || byWakeup.get(input.wakeupId) !== wake)
              return yield* notRunning;
            if (cutoff === -1 && wake.lane.mode === "reply" && !(yield* quietAllowed(wake, true)))
              return yield* new AvalonReplySkipError({ reason: "person waiting" });
            const marked = yield* sql`UPDATE avalon_events
            SET json = json_set(json, '$._reply.skip', ${cutoff})
            WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'
              AND ${forReply(sql, wake.wakeupId, wake.steers.values())} AND json_extract(json, '$._reply.skip') IS NULL
              AND EXISTS (SELECT 1 FROM avalon_wakeups w WHERE w.org_id = ${wake.orgId}
                AND w.wakeup_id = ${wake.wakeupId} AND w.status = 'running' AND w.aborted_at IS NULL)
            RETURNING event_id`;
            if (marked.length === 0) return yield* notRunning;
          }),
        );
        if (input.note !== undefined) yield* journal(wake, [`Skipped: ${input.note}`]);
        return result;
      }).pipe(
        Effect.mapError((error) => (error._tag === "AvalonReplySkipError" ? error : notRunning)),
        Effect.uninterruptible,
      ),
    );
  });

  const reacted = Effect.fn("AvalonReplyBridge.reacted")(function* (wake: Wake) {
    const rows = yield* sql<{
      authorKind: string;
      kind: string;
      widgetId: string | null;
      attachments: string | null;
      relay: string | null;
      messageId: AvalonMessageId;
      withdrawn: string | null;
    }>`SELECT target.author_kind AS "authorKind", target.kind, target.widget_id AS "widgetId",
        target.attachments_json AS attachments, target.relay_json AS relay,
        target.message_id AS "messageId", target.withdrawn_json AS withdrawn
      FROM avalon_reactions r
      JOIN avalon_chat_members m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
        AND m.member_id = r.member_id AND m.principal_kind = 'agent' AND m.agent_id = ${wake.agentId}
      JOIN avalon_messages target ON target.org_id = r.org_id AND target.chat_id = r.chat_id
        AND target.message_id = r.message_id AND target.status = 'posted'
      WHERE r.org_id = ${wake.orgId} AND r.chat_id = ${wake.lane.chatId}
        AND r.source_wakeup_id = ${wake.wakeupId} AND r.removed_at IS NULL`;
    // Neither web nor mobile renders reactions on system notice or relay rows (including
    // agent-authored `sent_by` relays), so reacting there never satisfies a turn that owes a reply.
    return rows.some((target) => {
      if (target.withdrawn !== null) return false;
      const system = target.kind === "system" || target.authorKind === "system";
      if (!system) {
        if (target.authorKind === "agent" && target.relay !== null) {
          const relay = Option.getOrUndefined(decodeStoredRelay(target.relay));
          if (
            relay?.kind === "sent_by" &&
            (relay.personId !== undefined || relay.personName !== undefined)
          )
            return false;
        }
        return true;
      }
      if (target.relay !== null) return false;
      const hasAttachments =
        target.attachments !== null && target.attachments !== "" && target.attachments !== "[]";
      return target.widgetId !== null || hasAttachments || avalonIsMorningNote(target.messageId);
    });
  });

  const answered = Effect.fn("AvalonReplyBridge.answered")(function* (wake: Wake) {
    if (wake.answered || !wake.lane.owed) return true;
    if ((yield* skipCutoff(wake)) === -1 || (yield* quietAllowed(wake, false))) return true;
    // A relay or nudge this turn sent the asker is someone else's message, not their answer.
    const rows = yield* sql`SELECT 1 FROM avalon_messages a
        WHERE org_id = ${wake.orgId} AND chat_id = ${wake.lane.chatId} AND author_kind = 'agent'
          AND posting_wakeup_id = ${wake.wakeupId}
          AND ${answerMessage(sql, wake.wakeupId)}
      LIMIT 1`;
    return rows.length > 0;
  });

  // Whether the turn's only answer so far is a chart, visual or file: the rescue asks for its line.
  const showed = Effect.fn("AvalonReplyBridge.showed")(function* (wake: Wake) {
    const rows = yield* sql`SELECT 1 FROM avalon_messages m JOIN avalon_widgets w
        ON w.org_id = m.org_id AND w.message_id = m.message_id AND w.type IN ${sql.in(SHOWS_ONLY)}
      WHERE m.org_id = ${wake.orgId} AND m.chat_id = ${wake.lane.chatId} AND m.author_kind = 'agent'
        AND m.posting_wakeup_id = ${wake.wakeupId}
      LIMIT 1`;
    return rows.length > 0;
  });

  const recordRelayAttempt = (attempt: RelayAttempt) =>
    Effect.sync(() => {
      const wake = byWakeup.get(attempt.wakeupId);
      if (wake === undefined || wake.orgId !== attempt.orgId || wake.done) return;
      if (wake.relayAttempts.get(attempt.personId)?.sent !== true)
        wake.relayAttempts.set(attempt.personId, attempt);
    });

  const reportRelayFailure = Effect.fn("AvalonReplyBridge.reportRelayFailure")(function* (
    wake: Wake,
  ) {
    const failures = [...wake.relayAttempts.values()].filter((attempt) => !attempt.sent);
    if (
      failures.length === 0 ||
      wake.lane.quiet === true ||
      (yield* aborted(wake).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
    )
      return;
    // A relay can have committed before a later receipt or notice failed.
    const failed = yield* Effect.findFirst(failures, (attempt) => {
      const hash = shortHash(attempt.personId, 16);
      const keys = [`${relayPrefix(wake.wakeupId)}${hash}`, leftKind(wake.wakeupId, hash)];
      return sql`SELECT 1 FROM avalon_messages WHERE org_id = ${wake.orgId}
        AND (message_id IN ${sql.in(keys)} OR client_message_id IN ${sql.in(keys.map((key) => storedClientId("send", key)))})
        UNION ALL SELECT 1 FROM avalon_held_posts WHERE org_id = ${wake.orgId} AND kind IN ${sql.in(keys)}
        LIMIT 1`.pipe(Effect.map((rows) => rows.length === 0));
    });
    if (Option.isNone(failed)) return;
    const attempt = failed.value;
    const chatId = wake.lane.chatId;
    // Never repeat the outgoing body, which might contain words the source chat cannot read.
    const [source] = yield* sql<{ body: string }>`SELECT avalon_messages.body FROM avalon_events e
      JOIN avalon_messages ON avalon_messages.org_id = e.org_id
        AND avalon_messages.message_id = json_extract(e.json, '$.messageId')
      WHERE e.org_id = ${wake.orgId} AND e.wakeup_id = ${wake.wakeupId}
        AND e.event_id = ${attempt.sourceEventId} AND e.tag = 'chat.message'
        AND avalon_messages.chat_id = ${chatId} AND avalon_messages.author_kind = 'human'
        AND avalon_messages.status = 'posted'
        AND NOT EXISTS (SELECT 1 FROM avalon_chat_members reader
          WHERE reader.org_id = e.org_id AND reader.chat_id = ${chatId}
            AND reader.principal_kind = 'person' AND reader.left_at IS NULL
            AND NOT ${personReads(sql, sql`reader.person_id`)})
      ORDER BY e.event_id LIMIT 1`;
    const label = cutLabel(source?.body ?? "");
    yield* chat.notice({
      orgId: wake.orgId,
      chatId,
      audience: "chat",
      messageId: AvalonMessageId.make(`${STORED_ID.unsent}${wake.wakeupId}`),
      body: `Couldn't reach ${attempt.name} about ${label === "" ? "forwarding the message" : `“${label}”`}.`,
    });
  });

  const rescue = Effect.fn("AvalonReplyBridge.rescue")(function* (
    wake: Wake,
    projectId: ProjectId,
    prompt: string,
    waitForFollowUp: WaitForFollowUp | undefined,
    kind: "rescue" | "nudge" = "rescue",
  ) {
    const messageId = MessageId.make(
      kind === "nudge" ? nudgeMessageId(wake.wakeupId) : rescueMessageId(wake.wakeupId),
    );
    const sent = yield* threads.sendToThread({
      commandId: CommandId.make(`${STORED_ID.base}${kind}:${wake.wakeupId}`),
      projectId,
      threadId: wake.threadId,
      messageId,
      text: prompt,
      attachments: [],
      mode: "queue",
      createdBy: "system",
      creationSource: "server",
    });
    const run = sent.run;
    yield* wake.lock.withPermits(1)(show(wake, "thinking", PHASE_LABELS.thinking));
    wake.workedAt = Math.max(wake.workedAt, yield* Clock.currentTimeMillis);
    if (waitForFollowUp !== undefined) yield* waitForFollowUp(run.id);
    else
      yield* waitAsking(
        threads,
        { projectId, threadId: wake.threadId, runId: run.id },
        () => wake.workedAt,
        () => Effect.void,
        () => Effect.void,
      );
  });

  /**
   * Why a reply refused in a person's direct chat didn't land, for them: a restricted pair, or a
   * level the owner set below talking. Anything else there (a mute) is the chat's own no.
   */
  const refusedHere = Effect.fn("AvalonReplyBridge.refusedHere")(
    function* (wake: Wake) {
      const [row] = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
        FROM avalon_chats c JOIN avalon_people p ON p.org_id = c.org_id
          AND c.direct_key = p.person_id || ':' || ${wake.agentId}
        WHERE c.org_id = ${wake.orgId} AND c.chat_id = ${wake.lane.chatId} AND c.kind = 'direct'
        ORDER BY p.person_id LIMIT 1`;
      if (row === undefined) return null;
      const lead = wake.lane.leadName;
      const ask = Effect.provideService(SqlClient.SqlClient, sql);
      if (
        (yield* Reach.mayReach(
          wake.orgId,
          Reach.person(row.personId),
          Reach.agent(wake.agentId),
        ).pipe(ask)) === "restricted"
      )
        return `you and ${lead} can't message each other here.`;
      const level = yield* AvalonLevels.effectiveLevel({
        orgId: wake.orgId,
        agentId: wake.agentId,
        chatId: wake.lane.chatId,
      }).pipe(ask);
      return AvalonLevels.atLeast(level, "L1")
        ? null
        : `the owner has set ${lead} not to post here.`;
    },
    Effect.orElseSucceed(() => null),
  );

  const pendingRefusal = Effect.fn("AvalonReplyBridge.pendingRefusal")(function* (wake: Wake) {
    if (wake.withheld?.ownMessageId || wake.withheld?.moved || wake.withheld?.auxiliary)
      return false;
    const [row] = yield* sql<
      Pick<Withheld, "reason" | "chatId"> & { hidden: number; floorRunId: string | null }
    >`
      SELECT json_extract(json, '$._reply.refusal.reason') AS reason,
        json_extract(json, '$._reply.refusal.chat') AS "chatId",
        json_extract(json, '$._reply.refusal.private') AS hidden,
        json_extract(json, '$._reply.refusal.floor') AS "floorRunId"
      FROM avalon_events WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId}
        AND state = 'claimed' AND replied_at IS NULL AND json_extract(json, '$._reply.refusal') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = avalon_events.org_id
          AND m.chat_id = json_extract(json, '$._reply.refusal.chat') AND m.seq > json_extract(json, '$._reply.refusal.seq')
          AND m.posting_wakeup_id = ${wake.wakeupId} AND m.source_wakeup_id IS NULL
          AND m.author_agent_id = ${wake.agentId} AND m.kind = 'text' AND m.status = 'posted'
          AND COALESCE(json_extract(json, '$._reply.steer'), -1) = ${lastSteerOf(wake)})
      ORDER BY received_at, event_id LIMIT 1`;
    if (!row) return false;
    wake.withheld = {
      ...row,
      floorRunId: row.floorRunId ?? undefined,
      _tag: "withheld",
      message: wake.refusalMessage ?? row.reason,
      private: row.hidden === 1,
    };
    return wake.lane.owed;
  });

  const failureNotice = Effect.fn("AvalonReplyBridge.failureNotice")(function* (
    wake: Wake,
    wasAnswered: boolean,
    nothingSent: boolean,
  ) {
    wake = inChat(wake, wake.withheld?.chatId);
    const { orgId, agentId, wakeupId, threadId, lane } = wake;
    const { chatId, leadName, mode } = lane;
    const refusal = wake.withheld;
    if ((yield* wasStopped(wake)) || refusal?.reason === "past_its_day") return;
    const retryId = AvalonMessageId.make(`${STORED_ID.noReply}${wakeupId}`);
    const plainId = AvalonMessageId.make(`${STORED_ID.notPosted}${wakeupId}`);
    const [state] = yield* sql<{
      alreadyNoticed: number;
      retired: number;
      stopped: number;
      leftChat: number;
      deletedReply: number;
      answeredByAnother: number;
    }>`SELECT
      EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.message_id IN (${retryId}, ${plainId})) AS "alreadyNoticed",
      EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = c.org_id AND a.agent_id = ${agentId}
        AND a.retired_at IS NOT NULL) AS retired,
      (EXISTS (SELECT 1 FROM avalon_wakeups w WHERE w.org_id = c.org_id AND w.wakeup_id = ${wakeupId}
        AND w.agent_id = ${agentId} AND w.status <> 'running')
      OR EXISTS (SELECT 1 FROM avalon_agent_threads t WHERE t.org_id = c.org_id
        AND t.agent_id = ${agentId} AND t.thread_id = ${threadId} AND t.ended_at IS NOT NULL)) AS stopped,
      EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NOT NULL) AS "leftChat",
      EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.message_id = ${refusal?.ownMessageId ?? null} AND m.author_agent_id = ${agentId}
        AND m.source_wakeup_id = ${wakeupId} AND m.status <> 'posted') AS "deletedReply",
      EXISTS (SELECT 1 FROM avalon_floor_runs r JOIN avalon_events e ON e.org_id = r.org_id
          AND json_extract(e.json, '$.messageId') = r.opened_by AND e.wakeup_id = ${wakeupId}
          AND e.agent_id = ${agentId}
        WHERE r.org_id = c.org_id AND r.chat_id = c.chat_id AND r.run_id = ${refusal?.floorRunId ?? null}
          AND r.agent_turns > 0 AND r.last_speaker <> ${agentId}) AS "answeredByAnother"
      FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId}`;
    if (state === undefined)
      return yield* new AvalonChatError({
        reason: "not_found",
        message: "Avalon Flow record not found.",
      });
    if (state.alreadyNoticed === 1) return;
    if (refusal?.auxiliary === true && refusal.reason !== "not_allowed" && state.deletedReply !== 1)
      return;

    const notice = (body: string, messageId = retryId) =>
      chat.notice({ orgId, chatId, messageId, audience: "chat", body }).pipe(Effect.asVoid);
    const explain = (why: string, messageId = retryId) =>
      notice(`${leadName}'s reply couldn't be posted: ${why}`, messageId);
    if (refusal === null)
      return yield* notice(
        nothingSent
          ? `${leadName} finished this and sent no word on it.`
          : `${leadName} didn't reply.`,
      );
    // A deleted part needs a line even when the original post marked the request answered.
    if (wasAnswered && state.deletedReply !== 1) return;
    if (state.retired === 1)
      return yield* explain(
        `${leadName} has been retired, so nothing more will come from it here.`,
        plainId,
      );
    if (state.stopped === 1)
      return yield* explain(`${leadName} was stopped before it finished. Send your message again.`);
    if (state.leftChat === 1)
      return yield* explain(
        `${leadName} is no longer in this chat. Add ${leadName} back to ask here.`,
        plainId,
      );
    if (state.deletedReply === 1)
      return yield* explain(`someone deleted it while ${leadName} was still writing.`, plainId);
    if (refusal.reason === "unavailable")
      return yield* explain("Avalon Flow couldn't save it just now. Send your message again.");
    if (state.answeredByAnother === 1)
      return yield* explain("another agent had already answered here.", plainId);
    if (refusal.private === true && refusal.auxiliary !== true)
      return yield* explain(
        "it included things only the owner and co-owners see, and someone else is in this chat. Ask again and the answer will be one everyone here may read.",
      );
    if (refusal.reason === "not_allowed") {
      const why = yield* refusedHere(wake);
      if (why !== null) yield* explain(why);
      return;
    }
    if (refusal.reason === "limit")
      return yield* explain("this chat reached its message limit for now. Try again later.");
    if (refusal.reason === "floor_not_granted" || refusal.reason === "floor_closed")
      return yield* explain("it came after the time to answer ran out. Send your message again.");

    yield* explain(WITHHELD_ANY);
    yield* sql.afterCommit(
      Effect.logWarning("Avalon reply withheld for an unknown reason", {
        orgId,
        agentId,
        wakeupId,
        chatId,
        mode,
        reason: refusal.reason,
        message: refusal.message,
      }),
    );
  });

  // Ends the wake-up's line for good; queue lines belong to the queue.
  const settleLine = (wake: Wake) =>
    wake.lock.withPermits(1)(
      Effect.gen(function* () {
        wake.done = true;
        clearHelpers(wake);
        if (wake.stall !== undefined) yield* Fiber.interrupt(wake.stall);
        // T3 closes a request with its run; a card still waiting here says it ended.
        for (const [widgetId, { state, audience }] of wake.secrets)
          yield* updateCard(
            wake.orgId,
            widgetId,
            { ...state, secretStatus: "cancelled" },
            true,
            undefined,
            audience,
          ).pipe(
            withCardServices,
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't close a secret request card", { cause }),
            ),
          );
        wake.secrets.clear();
        // A value the turn asked for lives only as long as the turn, not T3's 24 hours. Read from
        // the thread too: a request whose event a reconnect missed is still this turn's.
        if (Option.isSome(secretRequests)) {
          const asked = yield* sql<{ turnItemId: string }>`SELECT turn_item_id AS "turnItemId"
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${wake.threadId} AND type = 'secret_request'
              AND updated_at >= ${iso(wake.startedAt)}`.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't list a turn's secret requests", { cause }).pipe(
                Effect.as([]),
              ),
            ),
          );
          const items = new Map(wake.secretItems);
          for (const one of asked) items.set(one.turnItemId, wake.threadId);
          for (const [turnItemId, threadId] of items)
            yield* secretRequests.value.removeFiles({ threadId, turnItemId });
        }
        wake.secretItems.clear();
        yield* presence.clear(wake.orgId, wake.lane.chatId, wake.agentId);
      }),
    );

  const complete = Effect.fn("AvalonReplyBridge.complete")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly projectId: ProjectId;
      readonly rootRunId: RunId;
      readonly rescue: boolean;
      readonly stopped?: boolean;
      readonly waitForFollowUp?: WaitForFollowUp;
    }) {
      const wake = byWakeup.get(input.wakeupId);
      if (wake === undefined || wake.orgId !== input.orgId || wake.done) return;
      let stopped = input.stopped === true;
      const settleDelivery = Effect.gen(function* () {
        const promises = yield* weeksPromises(wake);
        const finished = yield* sql.withTransaction(
          Effect.gen(function* () {
            if (yield* wasStopped(wake)) return false;
            yield* settlePage(wake, input.rescue, promises);
            yield* settleFigures(wake);
            yield* reportRelayFailure(wake).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon relay notice failed", { cause }),
              ),
            );
            return true;
          }),
        );
        if (!finished) {
          stopped = true;
          return;
        }
        yield* notePageMiss(wake);
        // A reply ending on a question to the one person here: stored as open, for every agent.
        yield* flagTextQuestion({ ...wake, chatId: wake.lane.chatId }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon question check failed", { cause }),
          ),
        );
        // The owner's turn on an approved draft: the teammate who asked hears it was made.
        yield* tellDraftMade(wake, chat).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catchCause((cause) => Effect.logWarning("Avalon draft notice failed", { cause })),
        );
      });
      // Sent back for its page and nothing came back: the first text goes as it would have.
      let skipped: number | undefined;
      const unanswered = Effect.suspend(() => {
        const asked = wake.pageAsked;
        return stopped || asked === undefined || wake.sentThrough !== undefined
          ? Effect.void
          : send(
              { orgId: wake.orgId, wakeupId: wake.wakeupId, text: asked.text, level: asked.level },
              asked,
            ).pipe(Effect.ignore);
      });
      const finish = (finalize: boolean) =>
        unanswered.pipe(
          Effect.andThen(
            wake.lock.withPermits(1)(
              Effect.gen(function* () {
                if (wake.done) return { answered: true, finalText: false, nudged: false };
                const turn = yield* settle(wake, input.rootRunId);
                skipped = yield* skipCutoff(wake);
                stopped = yield* flushReplies(wake, stopped, !input.rescue, skipped);
                if (stopped) return { answered: false, ...turn };
                const refused = yield* pendingRefusal(wake);
                if (finalize) yield* settleDelivery;
                return { answered: !stopped && !refused && (yield* answered(wake)), ...turn };
              }),
            ),
          ),
        );
      // What follows, such as the memory commit, isn't work on the owner's message.
      const settled = (stopped: boolean) =>
        settleLine(wake).pipe(
          Effect.andThen(
            settleCheckInTold({
              orgId: wake.orgId,
              wakeupId: wake.wakeupId,
              chatId: wake.lane.chatId,
              completed: input.rescue && !stopped,
              readFacts: (factKeys) =>
                Effect.flatMap(Clock.currentTimeMillis, (at) =>
                  AvalonPulse.read({
                    orgId: wake.orgId,
                    at,
                    viewer: { _tag: "owner" },
                    includeHandled: true,
                    factKeys,
                    limit: 200,
                  }),
                ).pipe(Effect.map((read) => read.facts)),
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              // The reply stands; a fact left reserved is only offered a check-in late.
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon check-in ledger failed", { cause }),
              ),
            ),
          ),
        );
      // A failed or stopped run is retried or was the owner's choice; only a finished one is owed.
      const deferDelivery = input.rescue && wake.lane.voice === "send";
      const first = yield* finish(!deferDelivery);
      if (
        !stopped &&
        input.rescue &&
        wake.withheld === null &&
        !first.finalText &&
        !first.nudged &&
        wake.sentThrough === undefined &&
        skipped === undefined &&
        !wake.answered &&
        !(yield* showed(wake)) &&
        (yield* reacted(wake))
      ) {
        yield* markReplied(wake, Math.min(Infinity, ...wake.steers.keys()));
        if (deferDelivery) yield* wake.lock.withPermits(1)(settleDelivery);
        yield* settled(false);
        return "reacted" as const;
      }
      const endingFor = (followUp: "rescue" | "nudge" | null): Ending => {
        if (followUp === "nudge")
          return wake.sentThrough !== undefined
            ? "nudged_sent"
            : skipped !== undefined
              ? "nudged_skipped"
              : "nudged_neither";
        if (wake.sentThrough !== undefined) return followUp === "rescue" ? "rescued_sent" : "sent";
        if (wake.lane.voice === "send" && followUp === "rescue") return "notice";
        if ([...wake.segments.values()].some((segment) => segment.outcome === "posted"))
          return followUp === "rescue" ? "rescued_text" : "text";
        if (followUp === "rescue") return "rescued_none";
        return skipped !== undefined ? "skipped" : "none";
      };
      if (stopped || !input.rescue) {
        yield* settled(stopped);
        if (!stopped && skipped === -1)
          yield* sql`UPDATE avalon_events SET state = 'expired'
            WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'
              AND tag = 'pulse' AND json_extract(json, '$.checkIn') IS NOT NULL`;
        return endingFor(null);
      }
      const followUp = followUpFor({
        ...first,
        finalText: first.finalText && wake.lane.quiet !== true,
        owed: wake.lane.owed,
        voice: wake.lane.voice,
        withheld: wake.withheld !== null,
        sent: wake.sentThrough !== undefined,
        skipped: skipped !== undefined,
        heldBack: wake.heldBack === "send" && !(yield* showed(wake)),
      });
      if (first.nudged) {
        if (deferDelivery && !stopped) yield* wake.lock.withPermits(1)(settleDelivery);
        yield* settled(stopped);
        return endingFor("nudge");
      }
      if (followUp === "nudge") {
        const rows = yield* sql<{ json: string }>`SELECT json FROM avalon_events
          WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} ORDER BY event_id`;
        const started = yield* Effect.forEach(rows, (row) =>
          decodeStoredEvent(row.json).pipe(Effect.option),
        );
        const prompt = replyNudgePrompt(started.flatMap((event) => Option.toArray(event)));
        yield* rescue(wake, input.projectId, prompt, input.waitForFollowUp, "nudge");
        yield* finish(true);
        yield* settled(stopped);
        return endingFor(followUp);
      }
      if (deferDelivery && followUp !== "rescue") yield* wake.lock.withPermits(1)(settleDelivery);
      if (stopped || (first.answered && wake.withheld?.ownMessageId === undefined)) {
        yield* settled(stopped);
        return endingFor(null);
      }
      const shown = yield* showed(wake).pipe(Effect.orElseSucceed(() => false));
      if (followUp === "rescue") {
        const [asker] =
          wake.lane.voice !== "send"
            ? []
            : yield* sql<{ name: string }>`SELECT p.display_name AS name
          FROM avalon_chats c JOIN avalon_people p ON p.org_id = c.org_id
            AND c.direct_key = p.person_id || ':' || ${wake.agentId}
          WHERE c.org_id = ${wake.orgId} AND c.chat_id = ${wake.lane.chatId} LIMIT 1`;
        yield* rescue(
          wake,
          input.projectId,
          wake.lane.voice === "send"
            ? sendRescuePrompt(asker?.name ?? "The person who asked")
            : shown
              ? CAPTION_PROMPT
              : wake.updates.length > 0
                ? UPDATES_RESCUE_PROMPT
                : RESCUE_PROMPT,
          input.waitForFollowUp,
        );
        const after = yield* finish(true);
        if (
          stopped ||
          (wake.lane.voice === "send" ? wake.sentThrough !== undefined : after.answered)
        ) {
          yield* settled(stopped);
          return endingFor(stopped ? null : followUp);
        }
      }
      yield* settled(stopped);
      const ending = endingFor(followUp);
      if (wake.movedNoticed || (shown && wake.withheld === null)) return ending;
      yield* sql.withTransaction(failureNotice(wake, first.answered, ending === "notice"));
      return ending;
    },
    (effect, input) =>
      effect.pipe(
        Effect.tap((ending) => (ending === undefined ? Effect.void : recordEnding(input, ending))),
        Effect.asVoid,
      ),
    Effect.catchCause((cause) => Effect.logWarning("Avalon reply completion failed", { cause })),
  );

  const steered = Effect.fn("AvalonReplyBridge.steered")(function* (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
    steer?: { readonly n: number; readonly eventIds: ReadonlyArray<string> },
  ) {
    const wake = byWakeup.get(wakeupId);
    if (wake === undefined || wake.orgId !== orgId || wake.done || wake.sentThrough !== undefined)
      return false;
    if ((yield* skipCutoff(wake).pipe(Effect.orElseSucceed(() => -1))) !== undefined) return false;
    if (steer !== undefined) wake.steerEvents.set(steer.n, steer.eventIds);
    return true;
  });

  // Once per burst: a line this lead already left in the chat, with nobody writing since, stands.
  const standing = Effect.fnUntraced(function* (
    input: { readonly orgId: AvalonOrgId; readonly lane: Lane },
    agentId: AvalonAgentId,
    prefixes: ReadonlyArray<string>,
  ) {
    const rows = yield* sql`SELECT 1 FROM avalon_messages n
      JOIN avalon_wakeups w ON w.org_id = n.org_id
        AND substr(n.message_id, instr(n.message_id, ':') + 1) = w.wakeup_id
        AND substr(n.message_id, 1, instr(n.message_id, ':') - 1) IN ${sql.in(prefixes)}
      WHERE n.org_id = ${input.orgId} AND n.chat_id = ${input.lane.chatId} AND w.agent_id = ${agentId}
        AND n.edited_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM avalon_messages h WHERE h.org_id = n.org_id
          AND h.chat_id = n.chat_id AND h.author_kind = 'human' AND h.seq > n.seq)
      LIMIT 1`;
    return rows.length > 0;
  });
  const agentOf = Effect.fnUntraced(function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
    const [wakeup] = yield* sql<{ agentId: AvalonAgentId }>`SELECT agent_id AS "agentId"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} ORDER BY wakeup_id`;
    return wakeup?.agentId;
  });

  const noticeSubject = Effect.fn("AvalonReplyBridge.noticeSubject")(function* (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
    chatId: AvalonChatId,
  ) {
    const subjects = yield* sql<{
      agentId: AvalonAgentId;
      messageId: AvalonMessageId;
    }>`SELECT DISTINCT e.agent_id AS "agentId",
      json_extract(e.json, '$.messageId') AS "messageId"
      FROM avalon_wakeups w, json_each(w.event_ids) ids
      JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id
        AND e.event_id = ids.value
      WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId} AND e.tag = 'chat.message'
        AND json_extract(e.json, '$.chatId') = ${chatId}
        AND json_type(e.json, '$.messageId') = 'text'
      LIMIT 2`;
    const [one] = subjects;
    return subjects.length === 1 && one !== undefined
      ? ([one.agentId, one.messageId] as const)
      : undefined;
  });

  const failed = Effect.fn("AvalonReplyBridge.failed")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly lane: Lane;
      readonly outcome: FailedOutcome;
      readonly cause?: AvalonTroubleCause;
      readonly told?: boolean;
      readonly ownerHears?: boolean;
    }) {
      if (input.lane.bills === true) return;
      if (
        input.outcome === "signin" ||
        input.outcome === "access" ||
        input.outcome === "model" ||
        input.outcome === "program"
      )
        return yield* setupFailed({ ...input, cause: input.outcome });
      if (input.outcome === "held")
        return yield* setupFailed({ ...input, cause: input.cause ?? "unknown" });
      if (
        input.outcome === "gave_up" ||
        input.outcome === "partway" ||
        input.outcome === "replied" ||
        input.outcome === "stopped"
      ) {
        const checkIn = yield* tellMissedCheckIns(input);
        if (checkIn && !input.lane.owed && input.outcome !== "replied") return;
      }
      if (input.outcome === "replied") return yield* failedAfterReply(input);
      const notice = failedNotices[input.outcome];
      const {
        orgId,
        wakeupId,
        lane: { chatId, leadName },
      } = input;
      const retrying = input.outcome === "retrying" || input.outcome === "retrying_later";
      const subject = yield* noticeSubject(orgId, wakeupId, chatId);
      if (
        input.outcome === "gave_up" &&
        (input.cause === undefined || input.cause === "unknown") &&
        subject === undefined
      ) {
        return;
      }
      if (retrying) {
        const agentId = yield* agentOf(orgId, wakeupId);
        if (agentId === undefined) return;
        const shown =
          input.outcome === "retrying" && subject === undefined
            ? [STORED_ID.retryingNotice, STORED_ID.setupNotice]
            : [STORED_ID.setupNotice];
        if (yield* standing(input, agentId, shown)) return;
      }
      // Avalon is still trying, or the owner's notice for this cause already rang: shown, not pushed.
      const quiet =
        retrying ||
        input.ownerHears === true ||
        (input.cause !== undefined && (yield* troubleOpen(orgId, input.cause)));
      const messageId =
        subject === undefined || input.outcome === "stopped"
          ? AvalonMessageId.make(`${notice.prefix}:${wakeupId}`)
          : systemNoticeId(chatId, notice.prefix, subject);
      const body = notice.body(leadName, input.cause);
      const post = (sourceWakeupId?: AvalonWakeupId) =>
        chat.notice({
          ...(sourceWakeupId === undefined ? {} : { sourceWakeupId }),
          messageId,
          orgId,
          chatId,
          audience: "chat",
          body,
          ...(quiet ? { silent: true as const } : {}),
        });
      if (subject === undefined) {
        yield* post();
        return;
      }
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const retryId = systemNoticeId(chatId, STORED_ID.retryingNotice, subject);
          const [prior] = yield* sql<{ body: string; status: string }>`SELECT body, status
            FROM avalon_messages WHERE org_id = ${orgId} AND message_id = ${retryId}`;
          if (retrying && prior !== undefined) {
            if (
              prior.status === "posted" &&
              prior.body.endsWith(RETRY_SOON) &&
              input.outcome === "retrying_later"
            )
              yield* chat.replaceSystemNotice({
                orgId,
                messageId,
                before: prior.body,
                body,
                at: iso(yield* Clock.currentTimeMillis),
              });
            return;
          }
          if (!retrying && prior?.status === "posted")
            yield* chat.replaceSystemNotice({
              orgId,
              messageId: retryId,
              before: prior.body,
              body: prior.body,
              at: iso(yield* Clock.currentTimeMillis),
              dismiss: true,
            });
          const request =
            input.outcome === "gave_up"
              ? yield* failedReplyRequest({ orgId, chatId, wakeupId }).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                )
              : undefined;
          const retryFrom = request?.noticeId === messageId ? wakeupId : undefined;
          const [exists] = yield* sql<{ body: string; status: string }>`SELECT body, status
            FROM avalon_messages WHERE org_id = ${orgId} AND message_id = ${messageId}`;
          if (exists === undefined) yield* post(retryFrom);
          else if (exists.status === "dismissed" && retryFrom !== undefined)
            yield* chat.replaceSystemNotice({
              orgId,
              messageId,
              before: exists.body,
              body,
              at: iso(yield* Clock.currentTimeMillis),
              retryFrom,
            });
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.ensuring(recordEnding(input, "failed"))),
    Effect.catchCause((cause) => Effect.logWarning("Avalon failure notice failed", { cause })),
  );

  const tellMissedCheckIns = Effect.fn("AvalonReplyBridge.tellMissedCheckIns")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly wakeupId: AvalonWakeupId;
    readonly lane: Lane;
    readonly outcome: FailedOutcome;
    readonly cause?: AvalonTroubleCause;
    readonly ownerHears?: boolean;
  }) {
    const { orgId, wakeupId, cause } = input;
    const rows = yield* sql<{
      eventId: string;
      personId: AvalonPersonId | null;
      chatId: AvalonChatId | null;
      agentId: AvalonAgentId;
      title: string;
      state: string;
      outside: number;
      startedAt: number;
      status: string;
    }>`SELECT e.event_id AS "eventId", json_extract(e.json, '$.checkIn.title') AS title,
        COALESCE(s.private_to, CASE WHEN ${teammateScheduleSql(sql)} THEN s.said_by END) AS "personId",
        s.chat_id AS "chatId", e.agent_id AS "agentId",
        e.state, w.status, COALESCE(json_array_length(e.json, '$.outside'), 0)
          + COALESCE(json_extract(e.json, '$.outsideNotListed'), 0) AS outside,
        (SELECT MIN(f.started_at) FROM avalon_wakeups f, json_each(f.event_ids) k
          WHERE f.org_id = w.org_id AND f.agent_id = w.agent_id AND k.value = e.event_id) AS "startedAt"
      FROM avalon_wakeups w, json_each(w.event_ids) j
      JOIN avalon_events e ON e.org_id = w.org_id AND e.event_id = j.value
      LEFT JOIN avalon_schedules s ON s.org_id = e.org_id
        AND s.schedule_id = json_extract(e.json, '$.checkIn.scheduleId')
      WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId} AND e.tag = 'pulse'
        AND json_extract(e.json, '$.checkIn.title') IS NOT NULL
      ORDER BY e.event_id`;
    const failed = rows.filter((row) => row.state === "failed");
    if (failed.length === 0) return rows.length > 0;
    const [owner] = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
      FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
        AND ${sql.literal(accessSql("p"))} = 'owner'
      ORDER BY p.created_at, p.person_id LIMIT 1`;
    const companyChat =
      owner !== undefined && failed.some((row) => row.personId === null)
        ? yield* ownerPrivateChat(sql, orgId, owner.personId)
        : undefined;
    const provide = Effect.provideService(SqlClient.SqlClient, sql);
    const locale = yield* textLocale(orgId).pipe(provide);
    const silent =
      input.ownerHears === true || (cause !== undefined && (yield* troubleOpen(orgId, cause)));
    for (const row of failed) {
      const messageId = AvalonMessageId.make(`${STORED_ID.missedCheckin}${row.eventId}`);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const [unsent] = yield* sql`SELECT 1 FROM avalon_events e
            WHERE e.org_id = ${orgId} AND e.event_id = ${row.eventId} AND e.state = 'failed'
              AND NOT EXISTS (SELECT 1 FROM avalon_messages m
                WHERE m.org_id = e.org_id AND m.message_id = ${messageId})
              AND NOT EXISTS (SELECT 1 FROM avalon_held_posts h
                WHERE h.org_id = e.org_id AND h.kind = ${messageId})`;
          if (unsent === undefined) return;
          const { personId, agentId } = row;
          const chatId = personId === null ? companyChat : row.chatId;
          if (chatId == null) return;
          if (
            personId !== null &&
            !(yield* privateDirectChat(sql, orgId, chatId, personId, agentId))
          )
            return;
          const zone =
            personId === null
              ? yield* ownerZone(orgId).pipe(provide)
              : (yield* personQuiet(orgId, personId, yield* Clock.currentTimeMillis).pipe(provide))
                  .zone;
          const part = (style: "time" | "day") =>
            formatAvalonWhen(row.startedAt, style, { zone, locale }).replace(/,/g, "");
          const at = `${part("time")} (${part("day")})`;
          const reserved = yield* reservedByFailures(orgId, row.eventId).pipe(provide);
          const left = [
            ...(row.outside > 0 ? ["the new items from connections it would have listed"] : []),
            ...(reserved > 0
              ? [
                  `${reserved} open ${reserved === 1 ? "item" : "items"} it has now missed three times`,
                ]
              : []),
          ];
          // The table's "its" is the lead's; here the sentence is about the check-in.
          const why = AVALON_TROUBLE_WHY[cause ?? "unknown"].replace(
            /^its /,
            `${input.lane.leadName}'s `,
          );
          const what =
            row.status === "timed_out"
              ? `${row.title} from ${at} took too long and was stopped`
              : input.outcome === "gave_up"
                ? `${row.title} didn't run at ${at} because ${why}`
                : `${row.title} from ${at} stopped partway because ${why}`;
          const body = `${what}. ${
            left.length === 0
              ? "Nothing was lost: the next check-in covers it."
              : `The next check-in covers it, except ${left.join(" and ")}.`
          }`;
          yield* chat.notice({
            orgId,
            chatId,
            messageId,
            body,
            audience: personId === null ? "owner" : "chat",
            ...(personId === null && silent ? { silent: true } : {}),
            when: { at: DateTime.formatIso(DateTime.makeUnsafe(row.startedAt)), zone, text: at },
          });
        }),
      );
    }
    return true;
  });

  // A reply already answered: a second line comes only when what it promised did not happen.
  const failedAfterReply = Effect.fn("AvalonReplyBridge.failedAfterReply")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly wakeupId: AvalonWakeupId;
    readonly lane: Lane;
  }) {
    const provide = Effect.provideService(SqlClient.SqlClient, sql);
    if (yield* missingCard(input).pipe(provide))
      return yield* chat.notice({
        messageId: AvalonMessageId.make(`${STORED_ID.noCard}${input.wakeupId}`),
        orgId: input.orgId,
        chatId: input.lane.chatId,
        audience: "chat",
        body: `${input.lane.leadName} stopped before posting the card it mentioned. Ask again for it.`,
      });
  });

  // Held or unable to start for a cause the owner fixes: one line per chat while nobody writes,
  // shown without a push, since the owner's notice for the cause is the one that rings.
  const setupFailed = Effect.fn("AvalonReplyBridge.setupFailed")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly wakeupId: AvalonWakeupId;
    readonly lane: Lane;
    readonly cause: AvalonTroubleCause;
    readonly told?: boolean;
  }) {
    const { orgId, wakeupId, lane } = input;
    const agentId = yield* agentOf(orgId, wakeupId);
    if (agentId === undefined) return;
    if (yield* standing(input, agentId, [STORED_ID.setupNotice])) return;
    const ownerOnly = yield* ownerOnlyChat({ orgId, agentId }, lane.chatId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const setup = (ownerOnly: boolean) =>
      chat.notice({
        messageId: AvalonMessageId.make(`${STORED_ID.setup}${wakeupId}`),
        orgId,
        chatId: lane.chatId,
        audience: ownerOnly ? "owner" : "chat",
        body: heldNotice(lane.leadName, input.cause, ownerOnly, input.told === true),
        silent: true,
      });
    // Someone may join after `ownerOnly` was read: then they get the line anyone may read.
    yield* setup(ownerOnly).pipe(Effect.catchIf(isPrivateWriteRefused, () => setup(false)));
  });

  const settleRetries = Effect.fn("AvalonReplyBridge.settleRetries")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
    }) {
      const { orgId, agentId, wakeupId } = input;
      const events = yield* sql<{ messageId: AvalonMessageId | null; chatId: AvalonChatId | null }>`
        SELECT json_extract(e.json, '$.messageId') AS "messageId",
          CASE WHEN e.tag = 'chat.message' AND w.aborted_at IS NULL
              AND (w.status = 'completed' OR e.replied_at IS NOT NULL)
            THEN json_extract(e.json, '$.chatId') END AS "chatId"
        FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id
          AND w.wakeup_id = e.wakeup_id AND w.agent_id = e.agent_id
        WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND e.state = 'done'
          AND (e.attempts > 0 OR json_extract(e.json, '$._heldFrom') IS NOT NULL
            OR json_extract(e.json, '$._retryAlone') IS 1)`;
      if (events.length === 0) return;
      const keyed = events.flatMap(({ messageId, chatId }) =>
        chatId === null || messageId === null
          ? []
          : [
              systemNoticeId(chatId, failedNotices.retrying.prefix, [agentId, messageId]),
              systemNoticeId(chatId, failedNotices.gave_up.prefix, [agentId, messageId]),
            ],
      );
      const legacyRows = yield* sql<{ messageId: AvalonMessageId; body: string }>`
      SELECT n.message_id AS "messageId", n.body FROM avalon_wakeups ran
      JOIN avalon_wakeups earlier ON earlier.org_id = ran.org_id AND earlier.agent_id = ran.agent_id
      JOIN avalon_messages n ON n.org_id = earlier.org_id
        AND n.message_id = ${STORED_ID.retrying} || earlier.wakeup_id
      WHERE ran.org_id = ${orgId} AND ran.agent_id = ${agentId} AND ran.wakeup_id = ${wakeupId}
        AND ran.aborted_at IS NULL AND earlier.started_at <= ran.started_at
        AND earlier.wakeup_id <> ran.wakeup_id AND n.edited_at IS NULL
        AND EXISTS (SELECT 1 FROM json_each(earlier.event_ids) j
          JOIN avalon_events e ON e.org_id = earlier.org_id AND e.event_id = j.value
          WHERE json_extract(e.json, '$.chatId') = n.chat_id
            AND e.wakeup_id = ran.wakeup_id AND e.state = 'done'
            AND (ran.status = 'completed' OR e.replied_at IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM json_each(earlier.event_ids) j
          JOIN avalon_events e ON e.org_id = earlier.org_id AND e.event_id = j.value
          WHERE json_extract(e.json, '$.chatId') = n.chat_id AND NOT (
            e.state = 'done' AND (e.replied_at IS NOT NULL OR EXISTS (
              SELECT 1 FROM avalon_wakeups w WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
                AND w.status = 'completed' AND w.aborted_at IS NULL))))`;
      const rows =
        keyed.length === 0
          ? legacyRows
          : [
              ...legacyRows,
              ...(yield* sql<{ messageId: AvalonMessageId; body: string }>`
          SELECT message_id AS "messageId", body FROM avalon_messages
          WHERE org_id = ${orgId} AND message_id IN ${sql.in(keyed)} AND status = 'posted'
        `),
            ];
      if (rows.length === 0) return;
      const at = iso(yield* Clock.currentTimeMillis);
      for (const { messageId, body } of rows) {
        if (body.endsWith(GAVE_UP) || messageId.startsWith(`${AVALON_REPLY_FAILURE_KIND}:`)) {
          yield* chat.replaceSystemNotice({
            orgId,
            messageId,
            before: body,
            at,
            body,
            dismiss: true,
          });
          continue;
        }
        const suffix = [RETRY_SOON, RETRY_LATER].find((text) => body.endsWith(text));
        if (suffix === undefined) continue;
        yield* chat.replaceSystemNotice({
          orgId,
          messageId,
          before: body,
          at,
          body: body.slice(0, -suffix.length) + "Tried again and it worked.",
        });
      }
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't settle retry notices", { cause }),
    ),
  );

  const end = Effect.fn("AvalonReplyBridge.end")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  }) {
    const { orgId, agentId, wakeupId } = input;
    const held = prepared.get(wakeupId);
    if (held !== undefined && held.orgId === orgId) {
      prepared.delete(wakeupId);
      if (byWakeup.get(wakeupId) === undefined)
        yield* presence.clear(orgId, held.chatId, held.agentId);
    }
    const wake = byWakeup.get(wakeupId);
    if (wake !== undefined && wake.orgId === orgId) {
      byWakeup.delete(wakeupId);
      if (wakes.get(wake.threadId) === wake) wakes.delete(wake.threadId);
      yield* settleLine(wake);
    }
    yield* settleRetries(input);
    yield* chat
      .discardFigures(input)
      .pipe(
        Effect.catchCause(() => Effect.logWarning("Avalon could not discard unplaced figures")),
      );
    yield* syncQueued(presence, orgId, agentId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  });

  const abort = Effect.fn("AvalonReplyBridge.abort")(function* (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
  ) {
    const held = prepared.get(wakeupId);
    if (held !== undefined && held.orgId === orgId && byWakeup.get(wakeupId) === undefined)
      yield* presence.clear(orgId, held.chatId, held.agentId);
    const wake = byWakeup.get(wakeupId);
    // Presence refuses the drafts' tails itself: the mark is already committed.
    if (wake !== undefined && wake.orgId === orgId) yield* settleLine(wake);
  });

  const preparing = Effect.fn("AvalonReplyBridge.preparing")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly lane: Lane;
      readonly startedAt: number;
    }) {
      if (byWakeup.has(input.wakeupId) || prepared.has(input.wakeupId)) return;
      const { orgId, agentId, wakeupId, lane, startedAt } = input;
      prepared.set(wakeupId, { orgId, agentId, chatId: lane.chatId });
      yield* presence.set(orgId, lane.chatId, {
        agentId,
        wakeupId,
        state: "starting",
        label: PHASE_LABELS.preparing,
        startedAt: iso(startedAt),
        since: iso(startedAt),
      });
      // Messages in other chats now wait behind this wake-up.
      yield* syncQueued(presence, orgId, agentId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    },
    Effect.catchCause((cause) => Effect.logWarning("Avalon preparing line failed", { cause })),
  );

  const begin = Effect.fn("AvalonReplyBridge.begin")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly threadId: ThreadId;
      readonly startedAt: number;
      readonly attachments?: boolean;
      readonly bills?: boolean;
    }) {
      if (byWakeup.has(input.wakeupId)) return;
      const found = yield* lane(input);
      if (Option.isNone(found)) return;
      const now = yield* Clock.currentTimeMillis;
      const own = yield* sql<{ eventId: string; n: number | null }>`SELECT event_id AS "eventId",
        json_extract(json, '$._reply.steer') AS n FROM avalon_events
        WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'`;
      const ids = (rows: typeof own) => rows.map((row) => row.eventId);
      const groups = Map.groupBy(own, (row) => row.n);
      const sent = yield* storedSend(input, found.value.chatId);
      const wake: Wake = {
        ...input,
        lane: found.value,
        startingVoice: found.value.voice,
        sentThrough: sent?.through,
        startedByPerson: found.value.mode === "reply",
        lock: yield* Semaphore.make(1),
        segments: new Map(),
        relayAttempts: new Map(),
        tools: new Map(),
        notes: [],
        updates: [],
        replied: sent?.posted !== undefined,
        answered: sent !== undefined,
        withheld: null,
        steers: new Map(),
        heard: [{ ordinal: -1, eventIds: ids(groups.get(null) ?? []) }],
        steerEvents: new Map(),
        movedNoticed: false,
        lastOutputAt: now,
        workedAt: now,
        state: "starting",
        label: PHASE_LABELS.preparing,
        live: { state: "starting", label: PHASE_LABELS.preparing },
        latest: -1,
        since: input.startedAt,
        stall: undefined,
        opening:
          input.bills === true
            ? PHASE_LABELS.bills
            : input.attachments === true
              ? PHASE_LABELS.attachments
              : PHASE_LABELS.thinking,
        done: false,
        stamped: new Set(),
        secrets: new Map(),
        secretItems: new Map(),
      };
      const previous = wakes.get(input.threadId);
      if (previous !== undefined) yield* end(previous);
      wakes.set(input.threadId, wake);
      for (const [n, rows] of groups) if (n !== null) wake.steerEvents.set(n, ids(rows));
      byWakeup.set(input.wakeupId, wake);
      prepared.delete(input.wakeupId);
      yield* show(wake, "starting", PHASE_LABELS.preparing, input.startedAt);
      wake.stall = yield* watchStall(wake).pipe(Effect.forkIn(scope));
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon reply bridge could not start", { cause }),
    ),
  );

  if (Option.isSome(toolStarts)) yield* toolStarts.value.listen(onToolStart);

  yield* threads.streamDomainEvents.pipe(
    Stream.runForEach(onEvent),
    reconnect("reply bridge"),
    Effect.forkIn(scope),
  );

  // No reply outlives the process, so at start every company card's file goes, even when its
  // turn still reads as running.
  yield* sweepSecretFiles(sql, secretRequests);

  return AvalonReplyBridge.of({
    lane,
    preparing,
    waiting: Effect.fn("AvalonReplyBridge.waiting")((orgId, agentId) =>
      syncQueued(presence, orgId, agentId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    ),
    begin,
    complete,
    helperProgress: Effect.fn("AvalonReplyBridge.helperProgress")(function* (input) {
      const wake = byWakeup.get(input.wakeupId);
      if (wake === undefined || wake.orgId !== input.orgId) return;
      yield* wake.lock.withPermits(1)(
        Effect.gen(function* () {
          if (wake.done) return;
          clearHelpers(wake);
          if (input.children.length > 0) {
            const threads = input.children.filter((id) => id !== null);
            wake.helpers = { threads, label: input.label };
            for (const id of threads) helperParents.set(id, wake);
          }
          wake.lastOutputAt = wake.workedAt = yield* Clock.currentTimeMillis;
          yield* show(wake, "working", input.label);
        }),
      );
    }),
    recordRelayAttempt,
    send,
    holdAsk,
    pageFailed: Effect.fn("AvalonReplyBridge.pageFailed")((threadId: ThreadId) =>
      Effect.sync(() => {
        const wake = wakes.get(threadId);
        if (wake !== undefined) wake.pageFailed = true;
      }),
    ),
    pageMade: Effect.fn("AvalonReplyBridge.pageMade")(
      (threadId: ThreadId, sentences: ReadonlySet<string>) =>
        Effect.sync(() => {
          const wake = wakes.get(threadId);
          if (wake !== undefined)
            wake.pageSentences = new Set([...(wake.pageSentences ?? []), ...sentences]);
        }),
    ),
    update,
    skip,
    steered,
    failed,
    abort,
    end,
  });
});

export const layer = Layer.effect(AvalonReplyBridge, make).pipe(Layer.provide(NodeCrypto.layer));
