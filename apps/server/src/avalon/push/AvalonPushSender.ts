import { backgroundLoopsEnabled } from "../backgroundLoops.ts";
import { relayBurst } from "../lead/relayBurst.ts";
import type {
  EnvironmentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonPushCategory,
  AvalonPushChannel,
  AvalonPushData,
  AvalonPushLanding,
  AvalonPushPlatform,
  AvalonPushSendingStatus,
  AvalonPushSubject,
  AvalonPushToken,
  AvalonPushTopic,
  AvalonPushWithdrawn,
  AvalonRecordKey,
  AvalonWidgetId,
} from "@t3tools/contracts";
import type { AvalonWhyCode, AvalonWhyPushOutcome } from "../agentReasons/schema.ts";
import {
  AuthSessionId,
  AVALON_DEVICE_LINKED_NOTICE,
  AVALON_PUSH_TOPICS_MAX,
  AvalonPushError,
  AvalonPushLanding as PushLandingSchema,
  AvalonChoiceCardState,
  AvalonMessageId,
  AvalonMessageRelay,
  avalonDeviceNoticeSession,
  avalonGreeting,
  avalonIsBrief,
  avalonIsPeopleChat,
  avalonMessageSubject,
  avalonPageGist,
  avalonPageShape,
  avalonNoticeWords,
  avalonPlainBody,
  AVALON_CODE_SPAN,
  avalonThreadLinksAsWords,
  avalonWhenParts,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { personCanReadChat } from "../chat/memberAccess.ts";
import { withLinks } from "../chat/messageLinks.ts";
import { canPersonReadChoiceWidget } from "../chat/privateCards.ts";
import { visibleToPeople } from "../chat/sharing.ts";
import { MemoryCache } from "../memory/MemoryCache.ts";
import { isHolderNotice } from "../pulse/holderNotice.ts";
import { DM_NEWS, HELD_ID } from "../triggers/heldDelivery.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { canHearRecord } from "../work/recordSight.ts";
import { aboutOf } from "./pushAbout.ts";
import { taskMoveNews, taskNewsBanner } from "../work/assignNotices.ts";
import { AvalonApnsTransport } from "./Apns.ts";
import { AvalonFcmTransport } from "./Fcm.ts";
import {
  AvalonPushDevices,
  avalonPushDeviceId,
  type AvalonPushDevice,
} from "./AvalonPushDevices.ts";
import { AvalonDesktopNotices } from "./AvalonDesktopNotices.ts";
import { AvalonPushPresence } from "./AvalonPushPresence.ts";
import {
  bundleTopic,
  cardTopic,
  chatTopic,
  avalonTopicCollapseId,
  makeAvalonPushTopics,
  noticeTopic,
  questionTopic,
  taskTopic,
  troubleTopic,
  uniqueTopic,
  type AvalonPushSentRow,
  type AvalonPushSettled,
} from "./AvalonPushTopics.ts";
import { isPersonPush, personPushMode } from "./personPost.ts";
import { noSlot, obsoletePush, type PushSlot } from "./retryPush.ts";
import { lastAsk, turnAsks } from "./turnAsks.ts";

/**
 * What server code asks to announce. Only ids: the sender reads everything else, including
 * who receives it, from the database, so nothing an agent wrote picks recipients or text.
 */
export type AvalonPushNotification =
  | { readonly _tag: "message"; readonly orgId: AvalonOrgId; readonly messageId: AvalonMessageId }
  | {
      readonly _tag: "widget";
      readonly orgId: AvalonOrgId;
      readonly widgetId: AvalonWidgetId;
      /** The turn's own messages that posted the card: whoever they rang already heard of it. */
      readonly covered?: ReadonlyArray<AvalonMessageId>;
    }
  /** A person linked one more device themself: their other phones hear of it, every time. */
  | { readonly _tag: "device"; readonly orgId: AvalonOrgId; readonly sessionId: string }
  /** Task news held for one person from one mover (`deliverHeld`): one banner, opening Tasks. */
  | { readonly _tag: "tasks"; readonly orgId: AvalonOrgId; readonly holdIds: ReadonlyArray<string> }
  /** A teammate's messages held from one reader's quiet hours (`deliverHeld`): one banner. */
  | { readonly _tag: "dm"; readonly orgId: AvalonOrgId; readonly holdIds: ReadonlyArray<string> }
  /**
   * A message an agent took back or put right: the chat banner that shows it now shows, quietly,
   * the newest words still unread there, or goes (`restate`).
   */
  | {
      readonly _tag: "restate";
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly messageId: AvalonMessageId;
    }
  /** A member's read mark moved: their other devices get the new badge, with no banner. */
  | {
      readonly _tag: "read";
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly memberId: AvalonMemberId;
    };

export type AvalonPushOutcome = {
  readonly status: AvalonPushSendingStatus;
  readonly sent: number;
  /** Devices showing that chat right now. */
  readonly suppressed: number;
  readonly failed: number;
};

/**
 * How a push reaches someone's phones: `ring` with sound and a banner; `quiet` listed in their
 * notifications with no sound, banner or lit screen (their quiet hours); `badge` only the badge
 * (a chat they muted).
 */
export type AvalonPushDelivery = "ring" | "quiet" | "badge";

type Recipient = {
  readonly reason?: AvalonWhyCode | undefined;
  readonly personId: AvalonPersonId;
  readonly delivery: AvalonPushDelivery;
  /** False when a ring is exempt from quiet hours (urgent, direct owner timed, heads-up, device). */
  readonly quietReCheck?: boolean | undefined;
  /** What a tap opens for them, from what they may open. */
  readonly subject?: AvalonPushSubject;
  readonly landing?: AvalonPushLanding | undefined;
};

type Push = {
  readonly category: AvalonPushCategory;
  /** Where an Android phone shows it, so each kind can be silenced on its own. */
  readonly channel: AvalonPushChannel;
  readonly title: string;
  readonly body: string;
  readonly chatId: AvalonChatId | undefined;
  /** The message, or card's anchor, it tells of: each send checks the recipient still reads it. */
  readonly source: AvalonMessageId | undefined;
  /** One per message: a resend replaces its own banner. The chat groups them (`thread-id`). */
  readonly collapseId?: string;
  /** What it is about: to a build that matches by topic, a newer push about it replaces it. */
  readonly topic: AvalonPushTopic;
  /** A chat's name, titled "<name> · 3 new" when the reader has more than one unread there. */
  readonly countTitle?: string;
  /** A chat's topic: the newest message position the banner covers, which settles it once read. */
  readonly seq?: number;
  /** What a bundle is about (`task:<record key>`): it stands while any of them does. */
  readonly about?: ReadonlyArray<string>;
  readonly data: AvalonPushData;
  readonly setOverflowNotice?: Extract<AvalonPushLanding, { _tag: "notice" }>;
  readonly recipients: ReadonlyArray<Recipient>;
  /** A device the push is about, which needs no word of itself. */
  readonly exceptSession?: string;
  readonly desktop?: false;
};

/** APNs refuses a regular push whose JSON payload is longer than this many bytes. */
const AVALON_APNS_PAYLOAD_MAX = 4096;
/** FCM refuses a message whose data keys and values come to more than this many bytes. */
const AVALON_FCM_DATA_MAX = 4096;
/** A withdrawal's data, leaving room for `aps` on iOS and the `body` key's JSON on Android. */
const WITHDRAW_PAYLOAD_MAX = 3_600;

const utf8 = new TextEncoder();
const PUSH_ELLIPSIS_BYTES = utf8.encode("…").length;
const jsonBytes = (value: unknown) => utf8.encode(JSON.stringify(value)).length;
const dataBytes = (data: Readonly<Record<string, string>>) =>
  Object.entries(data).reduce(
    (total, [key, value]) => total + utf8.encode(key).length + utf8.encode(value).length,
    0,
  );
const wordSegments = new Intl.Segmenter(undefined, { granularity: "word" });
const sentenceSegments = new Intl.Segmenter(undefined, { granularity: "sentence" });
// A sentence end within the last fifth before the word cut is where the cut goes instead.
const SENTENCE_NEAR = 0.8;

/**
 * `text` whole when its JSON string fits `room` bytes, else cut to fit and marked "…": at a
 * sentence end when one is near, else at a word boundary, in any script.
 */
export function avalonPushFit(text: string, room: number): string {
  const clip = (end: number) => `${text.slice(0, end).trimEnd()}…`;
  const fits = (cut: string) => jsonBytes(cut) - 2 <= room;
  if (fits(text)) return text;
  const longest = (ends: ReadonlyArray<number>) => {
    let [low, high, best] = [0, ends.length - 1, -1];
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (fits(clip(ends[mid]!))) [best, low] = [mid, mid + 1];
      else high = mid - 1;
    }
    return best < 0 ? undefined : ends[best];
  };
  const endsOf = (segmenter: Intl.Segmenter) =>
    Array.from(segmenter.segment(text), (part) => part.index + part.segment.length);
  const word = longest(endsOf(wordSegments));
  // One word longer than the room: cut it at a character, the only cut left.
  if (word === undefined) {
    let at = 0;
    for (const char of text) {
      if (!fits(clip(at + char.length))) break;
      at += char.length;
    }
    return clip(at);
  }
  const sentence = longest(endsOf(sentenceSegments));
  return clip(sentence !== undefined && sentence >= word * SENTENCE_NEAR ? sentence : word);
}

const avalonRelayWords = (text: string) =>
  /^[^\n]+ asked [^\n]+:\n"([\s\S]*)"$/.exec(text)?.[1] ?? text;

/** Markup taken off a message for a banner; `fromLineStart` is false for a slice mid-line. */
const avalonPushPlain = (text: string, fromLineStart = true) => {
  const lead = fromLineStart ? "" : "x";
  return `${lead}${avalonThreadLinksAsWords(text)}`
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/```[^\s`]*/g, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .slice(lead.length);
};
/**
 * A message as plain text for a banner, its line breaks kept; `sendTo` cuts it to fit. On a line
 * Avalon wrote (`quotedSpans`), words it quoted in a code span (`avalonCodeSpan`) come back as written.
 */
const avalonPushBody = (text: string, options: { readonly quotedSpans?: boolean } = {}) => {
  if (options.quotedSpans !== true) return avalonPushPlain(text).trim();
  let out = "";
  let at = 0;
  for (const span of text.matchAll(AVALON_CODE_SPAN)) {
    out += avalonPushPlain(text.slice(at, span.index), at === 0 || text[at - 1] === "\n");
    out += span[2];
    at = span.index + span[0].length;
  }
  return (out + avalonPushPlain(text.slice(at), at === 0 || text[at - 1] === "\n")).trim();
};

/** What a card asks, in its own words: its message, else its question or title. */
const avalonCardWords = (body: string, state: unknown) => {
  const said = avalonPushBody(
    avalonPageShape(body) === "page" ? avalonPageGist(body) : avalonPlainBody(body),
  );
  if (said !== "") return said;
  const field = (key: string) =>
    typeof state === "object" && state !== null && key in state
      ? (state as Record<string, unknown>)[key]
      : undefined;
  for (const key of ["question", "title"]) {
    const value = field(key);
    if (typeof value === "string" && value.trim() !== "") return avalonPushBody(value);
  }
  return undefined;
};

/**
 * A banner's title: who wrote it, and in a group the group's name before them. In a direct chat
 * the kind of notice follows, as in "Finance · Question".
 */
const avalonBannerTitle = (
  chat: { readonly direct: boolean; readonly name: string },
  author: string | null,
  kind?: string,
) =>
  chat.direct
    ? `${author ?? chat.name}${kind === undefined ? "" : ` · ${kind}`}`
    : author === null
      ? chat.name
      : `${chat.name} · ${author}`;

/**
 * A direct chat's banner names its kind in the title ("Chief of staff · Reminder"), so the body
 * doesn't open with it again ("Reminder: call Sam." reads "call Sam.").
 */
export const avalonBodyAfterKind = (
  chat: { readonly direct: boolean },
  body: string,
  kind: string | undefined,
) => {
  if (!chat.direct || kind === undefined) return body;
  const prefix = `${kind}:`;
  const rest = body.slice(prefix.length).trimStart();
  return body.toLowerCase().startsWith(prefix.toLowerCase()) && rest !== "" ? rest : body;
};

/**
 * The check-in of the turn that wrote message `m`, by the turn it records, so a banner sent after
 * that turn ended still names it and Avalon's own card beside it never does.
 */
const CHECK_IN_OF_MESSAGE = `(SELECT json_extract(e.json, '$.checkIn.scheduleId') FROM avalon_events e
  WHERE e.org_id = m.org_id AND e.tag = 'pulse'
    AND json_extract(e.json, '$.checkIn.scheduleId') IS NOT NULL
    AND e.wakeup_id = COALESCE(m.posting_wakeup_id, m.source_wakeup_id)
  ORDER BY e.event_id LIMIT 1)`;

/** What a brief is called on its banner: its check-in's name, else its hour's. */
const avalonBriefKind = (checkIn: string | null, greeting: string) =>
  checkIn === "checkin-weekly"
    ? "Weekly brief"
    : checkIn === "checkin-morning"
      ? "Morning brief"
      : checkIn === "checkin-evening"
        ? "Evening summary"
        : checkIn !== null
          ? "Check-in"
          : greeting === "Good morning"
            ? "Morning brief"
            : greeting === "Good afternoon"
              ? "Check-in"
              : "Evening summary";

/** What a card is called on its banner: what it asks of the reader. */
const avalonCardKind = (
  card: { readonly type: string; readonly client_message_id: string | null },
  state: unknown,
) =>
  card.client_message_id?.startsWith(TAKEN_CARD) === true
    ? "Decided for you"
    : typeof state === "object" && state !== null && "send" in state
      ? "Ready to send"
      : card.type === "deferral"
        ? "Deferred task"
        : card.type === "task"
          ? "Task"
          : card.type === "reminder"
            ? "Reminder"
            : card.type === "scheduled_task"
              ? "Scheduled task"
              : "Question";

/** A card's Android channel: what waits on the reader's answer, else their messages. */
const avalonCardChannel = (kind: string): AvalonPushChannel =>
  kind === "Task" || kind === "Reminder" || kind === "Scheduled task"
    ? "avalon.messages"
    : "avalon.questions";

const decodeChoiceCard = Schema.decodeUnknownOption(AvalonChoiceCardState);

const avalonOpenQuestionWords = (state: unknown, asked: boolean) => {
  if (!asked) return undefined;
  const card = Option.getOrUndefined(decodeChoiceCard(state));
  if (
    card === undefined ||
    card.answer !== null ||
    card.replaced === true ||
    card.send !== undefined ||
    card.question.trim() === ""
  )
    return undefined;
  return avalonPushBody(card.question);
};

/**
 * The two answers a notice shows as buttons, or none. Only an agent's open question (`asked`,
 * in `avalon_questions`, carrying no sent-up draft) with exactly two plain options: Avalon's own Confirm
 * cards (money, mail, a company change) are no open question, an option that runs an action or
 * sends needs the card, and a draft is approved where it is read (R12).
 */
const avalonNoticeChoices = (state: unknown, asked: boolean) => {
  if (!asked) return undefined;
  const card = Option.getOrUndefined(decodeChoiceCard(state));
  if (card === undefined || card.answer !== null || card.replaced === true) return undefined;
  if (card.askId !== undefined || card.send !== undefined || card.options.length !== 2)
    return undefined;
  const [first, second] = card.options;
  if (first === undefined || second === undefined) return undefined;
  if (first.action !== undefined || second.action !== undefined) return undefined;
  return { question: card.question, options: [first, second] as const };
};

const HOLDER_ID = STORED_ID.holderDash;
const ASSIGN_ID = STORED_ID.assignDash;
const TAKEN_ID = STORED_ID.defaultTaken;
/** A default-taken note posted as a card (`tellTaken`), as its stored client id reads. */
const TAKEN_CARD = `send:${TAKEN_ID}`;

// APNs docs, "Handling notification responses". A 410 is handled by its timestamp instead.
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken"]);
// The token is fine; our `AVALON_APNS_TOPIC` doesn't match the app that registered it.
const CONFIG_REASONS = new Set(["DeviceTokenNotForTopic", "TopicDisallowed"]);
// FCM's "Error codes for FCM": the app was removed or the token replaced.
const FCM_DEAD_REASONS = new Set(["UNREGISTERED"]);
// The token is from another Firebase project than the service account's.
const FCM_CONFIG_REASONS = new Set(["SENDER_ID_MISMATCH"]);
const SEND_CONCURRENCY = 4;

const segment = encodeURIComponent;
/** Every Avalon host shares org id `kin-default`, so links name the host too (mobile spec, routes). */

/**
 * The turn that posted message `m` or that a system note names, else, for Avalon's own card, the
 * agent's running turn answering its chat: never a turn answering someone else, whose thread the
 * card may have borrowed.
 */
const postingTurn = (sql: SqlClient.SqlClient) =>
  sql`COALESCE(m.posting_wakeup_id, m.source_wakeup_id,
    (SELECT pk.wakeup_id FROM avalon_wakeups pk WHERE pk.org_id = m.org_id
      AND pk.agent_id = m.author_agent_id AND pk.status = 'running' AND pk.reply_chat_id = m.chat_id
      ORDER BY pk.started_at DESC, pk.wakeup_id LIMIT 1))`;

export const avalonPushChatLink = (
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) => `/avalon/${segment(environmentId)}/${segment(orgId)}/chats/${segment(chatId)}`;
/** A notice about the reader's tasks opens the one it names, or their Tasks when it names more. */
export const avalonTasksSubject = (
  keys: ReadonlyArray<AvalonRecordKey>,
): AvalonPushSubject | undefined => {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return undefined;
  return unique.length === 1
    ? { _tag: "record", key: unique[0]!, kind: "task" }
    : { _tag: "tasks" };
};
type PushSet = Extract<AvalonPushLanding, { _tag: "set" }>;
const isLanding = Schema.is(PushLandingSchema);
const setLanding = (records: PushSet["records"], title: string) => {
  if (records.length < 2) return undefined;
  const landing = { _tag: "set", records, title } satisfies PushSet;
  return isLanding(landing) ? landing : undefined;
};
// One per message, not per chat: iOS and Android make it the notification's identifier, and a
// phone acts once per identifier, so a shared id left every later tap from that chat dead.
/** Fits `apns-collapse-id`'s 64 bytes whatever the ids' length. */
const avalonPushCollapseId = (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
) => `${STORED_ID.prefix}${avalonPushDeviceId(`${orgId}\u0000${chatId}\u0000${messageId}`)}`;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeIds = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
/** Withdrawals for one person wait this long, so many settling at once make one silent push. */
export const AVALON_WITHDRAW_BATCH = Duration.seconds(3);
/** The recovery pass runs at start and this often, over at most `RECOVER_ROWS` live rows. */
const AVALON_PUSH_RECOVER_EVERY = Duration.minutes(10);
const RECOVER_ROWS = 200;
const decodeRelay = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMessageRelay));
const decodeTurnCards = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ messageId: AvalonMessageId, awaiting: Schema.Array(Schema.String) }),
    ),
  ),
);

/**
 * Whether a message concerns someone enough to ring their phone. A direct chat is theirs; in a
 * group only a mention of them, a reply to their message, or a lead's answer to what they asked
 * does (cards push on their own).
 */
const avalonPushConcerns = (input: {
  readonly direct: boolean;
  readonly mentioned: boolean;
  readonly repliesToThem: boolean;
}) => input.direct || input.mentioned || input.repliesToThem;

import { AvalonPushSender } from "./AvalonPushSenderService.ts";
import { makePushDecisions } from "../agentReasons/pushDecisions.ts";

export { AvalonPushSender };

const make = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  const sql = yield* SqlClient.SqlClient;
  const apns = yield* AvalonApnsTransport;
  const fcm = yield* AvalonFcmTransport;
  const decisions = yield* makePushDecisions();
  const statusFor = (platform: AvalonPushPlatform) =>
    platform === "android" ? fcm.status : apns.status;
  const status: AvalonPushSendingStatus =
    apns.status === "ready" || fcm.status === "ready" ? "ready" : "unconfigured";
  const devices = yield* AvalonPushDevices;
  const presence = yield* AvalonPushPresence;
  const desktop = yield* AvalonDesktopNotices;
  const cache = yield* MemoryCache;
  const chats = yield* AvalonChatRepository;
  const topics = yield* makeAvalonPushTopics;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const host = segment(environmentId);
  const chatLink = (orgId: AvalonOrgId, chatId: AvalonChatId) =>
    avalonPushChatLink(environmentId, orgId, chatId);

  /** People in the chat now, each with whether they muted it. */
  const chatPeople = Effect.fn("AvalonPushSender.chatPeople")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{
      person_id: AvalonPersonId;
      member_id: string;
      muted_until: string | null;
      joined_seq: number;
    }>`
      SELECT person_id, member_id, muted_until, joined_seq FROM avalon_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND principal_kind = 'person'
        AND left_at IS NULL
      ORDER BY person_id`;
    const readable: Array<{
      personId: AvalonPersonId;
      memberId: string;
      muted: boolean;
      joinedSeq: number;
    }> = [];
    for (const row of rows) {
      if (
        !(yield* personCanReadChat(orgId, row.person_id, chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        continue;
      readable.push({
        personId: row.person_id,
        memberId: row.member_id,
        muted: row.muted_until !== null && Date.parse(row.muted_until) > now,
        joinedSeq: row.joined_seq,
      });
    }
    return readable;
  });

  /** What a chat is called on a banner: its title, or the lead a direct chat is with. */
  const chatName = Effect.fn("AvalonPushSender.chatName")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
  ) {
    const [row] = yield* sql<{
      kind: string;
      team_id: string | null;
      title: string | null;
      task_record_id: string | null;
      person_count: number;
      agent: string | null;
    }>`
      SELECT c.kind, c.team_id, c.title, c.task_record_id,
        (
          SELECT COUNT(*) FROM avalon_chat_members pm
          WHERE pm.org_id = c.org_id AND pm.chat_id = c.chat_id
            AND pm.principal_kind = 'person' AND pm.left_at IS NULL
        ) AS person_count,
        (
          SELECT a.display_name FROM avalon_chat_members m
          JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'agent'
            AND m.left_at IS NULL
          ORDER BY m.joined_at, m.member_id LIMIT 1
        ) AS agent
      FROM avalon_chats c WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId}`;
    const people = row !== undefined && avalonIsPeopleChat({ kind: row.kind, teamId: row.team_id });
    const taskRecordId = row?.task_record_id ?? null;
    const taskChat = taskRecordId !== null;
    const twoPersonTask = taskChat && (row?.person_count ?? 0) <= 2;
    const direct = row?.kind === "direct" || people || twoPersonTask;
    return {
      direct,
      people,
      taskChat,
      taskRecordId,
      twoPersonTask,
      name: row?.title ?? (direct ? (row?.agent ?? "Avalon Flow") : "Group"),
    };
  });

  /** Whether `personId` is currently in their quiet hours (alerts muted), on their own clock. */
  const holdNow = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
    personHoldNow(orgId, personId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  /** Whose asks a turn carries out (`turnAsks`). */
  const turnOf = (orgId: AvalonOrgId, wakeupId: string) =>
    turnAsks(orgId, wakeupId).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  /** The hour of the owner's day, for a brief's greeting: check-ins are his. */
  const ownerHour = Effect.fn("AvalonPushSender.ownerHour")(function* (orgId: AvalonOrgId) {
    const zone = yield* cache.ownerTimeZone(orgId);
    return avalonWhenParts(yield* Clock.currentTimeMillis, zone).hour;
  });

  const linkedDevicePerson = Effect.fn("AvalonPushSender.linkedDevicePerson")(function* (
    orgId: AvalonOrgId,
    sessionId: string,
  ) {
    const now = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const [row] = yield* sql<{ personId: AvalonPersonId }>`SELECT b.person_id AS "personId"
      FROM avalon_session_bindings b
      JOIN auth_sessions a ON a.session_id = b.session_id
      WHERE b.org_id = ${orgId} AND b.session_id = ${sessionId} AND b.revoked_at IS NULL
        AND a.revoked_at IS NULL AND a.expires_at > ${now}`;
    return row?.personId;
  });

  const holderTaskKeys = Effect.fn("AvalonPushSender.holderTaskKeys")(function* (
    orgId: AvalonOrgId,
    messageId: AvalonMessageId,
    personId: AvalonPersonId,
  ) {
    const facts = yield* aboutOf(orgId, messageId, "fact:").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (facts.length === 0) return [];
    const rows = yield* sql<{ key: AvalonRecordKey; recordId: string }>`SELECT DISTINCT
      r.key, r.record_id AS "recordId" FROM avalon_pulse_facts f
      JOIN avalon_records r ON r.org_id = f.org_id AND r.record_id = f.subject_record_id
      WHERE f.org_id = ${orgId} AND f.fact_key IN ${sql.in(facts)}
        AND f.cleared_at IS NULL AND r.register_id = 'work'
      ORDER BY r.key`;
    const visible = [];
    for (const row of rows) {
      if (
        yield* canHearRecord(orgId, personId, row.recordId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )
      )
        visible.push(row.key);
    }
    return visible;
  });

  /**
   * What Avalon's own notice `messageId` is about for `personId`, from the names in it they may open.
   * None for anyone else's line, or when it can't be read: the push opens the chat at the message.
   */
  const subjectFor = Effect.fn("AvalonPushSender.subjectFor")(
    function* (orgId: AvalonOrgId, messageId: AvalonMessageId, personId: AvalonPersonId) {
      const message = yield* chats.getMessage({ orgId, messageId });
      if (Option.isNone(message)) return undefined;
      const reader = { _tag: "person", personId } as const;
      const fallback = { chatId: message.value.chatId, messageId };
      const notice = { _tag: "notice", ...fallback } as const;
      const moves =
        message.value.author._tag === "system"
          ? yield* taskMoveNews(orgId, personId, messageId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )
          : [];
      const [move] = moves;
      if (message.value.author._tag === "system") {
        const deviceId = avalonDeviceNoticeSession(messageId, message.value.chatId);
        if (deviceId !== undefined && (yield* linkedDevicePerson(orgId, deviceId)) === personId)
          return { subject: undefined, landing: { _tag: "device", personId, deviceId } as const };
        if (moves.length === 1 && move?.kind === "taken")
          return { subject: undefined, landing: notice };
      }
      // Avalon's notice of someone's late or due work names only their tasks: it opens them.
      if (
        message.value.author._tag === "system" &&
        (yield* isHolderNotice(orgId, messageId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      ) {
        const [listed] = yield* withLinks(orgId, reader, [{ ...message.value, kind: "text" }]).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const listedKeys = (listed?.links ?? []).flatMap(({ to }) =>
          to._tag === "record" && to.kind === "task" ? [to.key] : [],
        );
        const factKeys = yield* holderTaskKeys(orgId, messageId, personId);
        const keys = [...new Set([...listedKeys, ...factKeys])];
        return {
          subject: avalonTasksSubject(listedKeys),
          landing: setLanding(
            keys.map((key) => ({ recordKind: "task", key })),
            "Your tasks",
          ),
        };
      }
      // A person's or agent's line may want an answer, so it opens at itself, never at a record
      // it names (an invoice would open Money). Only Avalon's notice of work opens that work.
      if (message.value.author._tag !== "system") return undefined;
      const [linked] = yield* withLinks(orgId, reader, [message.value]).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      const subject =
        linked === undefined ? undefined : (avalonMessageSubject(linked) ?? undefined);
      if (subject?._tag !== "record") return { subject, landing: undefined };
      if (subject.kind !== "task" && subject.kind !== "project") return undefined;
      return {
        subject,
        landing: { _tag: "record", recordKind: subject.kind, key: subject.key, fallback } as const,
      };
    },
    Effect.catch((error) =>
      Effect.logWarning("Avalon push couldn't read its subject.", { error: error._tag }).pipe(
        Effect.as(undefined),
      ),
    ),
  );

  /**
   * Avalon's own notice about the reader's work ("work": given to them, due, late) or a default it
   * took for them ("decided"), posted now or after a hold (`deliverHeld`); else undefined.
   */
  const ownNotice = Effect.fn("AvalonPushSender.ownNotice")(function* (
    orgId: AvalonOrgId,
    messageId: AvalonMessageId,
  ) {
    const [held] = messageId.startsWith(HELD_ID)
      ? yield* sql<{ kind: string }>`SELECT kind FROM avalon_held_posts
          WHERE org_id = ${orgId} AND hold_id = ${messageId.slice(HELD_ID.length)}`
      : [];
    const kind = held?.kind ?? messageId;
    if (kind.startsWith(TAKEN_ID)) return "decided" as const;
    return kind.startsWith(HOLDER_ID) || kind.startsWith(ASSIGN_ID) ? ("work" as const) : undefined;
  });

  /** The Chats list's unread total, from the same read, so the icon and the list agree. */
  const badgeFor = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
    chats.unreadTotal({ orgId, personId });

  // Run the final check inside the permit on every attempt, not during the backoff.
  const guardedSlot = <E>(
    current: Effect.Effect<boolean, E>,
    withPermit: PushSlot = noSlot,
  ): PushSlot => {
    const eligible = sql
      .withTransaction(current)
      .pipe(
        Effect.catch(() =>
          Effect.logWarning("Avalon couldn't recheck a push.").pipe(Effect.as(false)),
        ),
      );
    return (attempt) =>
      withPermit(
        Effect.gen(function* () {
          if (!(yield* eligible)) return obsoletePush;
          return yield* attempt;
        }),
      );
  };

  const badgeCurrent = (device: AvalonPushDevice, badge: number) =>
    Effect.map(badgeFor(device.orgId, device.personId), (count) => count === badge);

  const silentSlot = (device: AvalonPushDevice, badge?: number) =>
    guardedSlot(
      Effect.gen(function* () {
        if (!(yield* devices.stillUsable(device))) return false;
        return badge === undefined || (yield* badgeCurrent(device, badge));
      }),
    );

  const messagePush = Effect.fn("AvalonPushSender.messagePush")(function* (
    orgId: AvalonOrgId,
    messageId: AvalonMessageId,
    releasedFor?: AvalonPersonId,
  ) {
    const [row] = yield* sql<{
      chat_id: AvalonChatId;
      author_kind: string;
      author_person_id: AvalonPersonId | null;
      author_member_id: string | null;
      author_name: string | null;
      body: string;
      form: string | null;
      mentions_json: string;
      reply_author: AvalonPersonId | null;
      reply_at: string | null;
      reply_seq: number | null;
      turn_id: string | null;
      awaits_card: number;
      is_card: number;
      card_type: string | null;
      timed: string | null;
      check_in: string | null;
      turn_cards: string;
      seq: number;
      relay_json: string | null;
      client_message_id: string | null;
    }>`
      SELECT m.chat_id, m.seq, m.author_kind, m.author_person_id, m.author_member_id, m.body,
        m.form, m.mentions_json, m.relay_json, m.client_message_id,
        COALESCE(
          (SELECT display_name FROM avalon_agents a
            WHERE a.org_id = m.org_id AND a.agent_id = m.author_agent_id),
          (SELECT display_name FROM avalon_people p
            WHERE p.org_id = m.org_id AND p.person_id = m.author_person_id)
        ) AS author_name,
        (SELECT r.author_person_id FROM avalon_messages r
          WHERE r.org_id = m.org_id AND r.message_id = m.reply_to) AS reply_author,
        (SELECT r.created_at FROM avalon_messages r
          WHERE r.org_id = m.org_id AND r.message_id = m.reply_to) AS reply_at,
        (SELECT r.seq FROM avalon_messages r
          WHERE r.org_id = m.org_id AND r.message_id = m.reply_to) AS reply_seq,
        -- The turn that posted it: what it answers (\`turnAsks\`).
        ${postingTurn(sql)} AS turn_id,
        EXISTS (SELECT 1 FROM avalon_widgets w WHERE w.org_id = m.org_id
          AND w.message_id = m.message_id AND w.closed_at IS NULL
          AND w.awaiting_json != '[]') AS awaits_card,
        EXISTS (SELECT 1 FROM avalon_widgets w WHERE w.org_id = m.org_id
          AND w.message_id = m.message_id) AS is_card,
        (SELECT w.type FROM avalon_widgets w WHERE w.org_id = m.org_id
          AND w.message_id = m.message_id ORDER BY w.widget_id LIMIT 1) AS card_type,
        COALESCE((SELECT w.type FROM avalon_widgets w WHERE w.org_id = m.org_id
            AND w.message_id = m.message_id AND w.type IN ('reminder', 'scheduled_task')
            ORDER BY w.widget_id LIMIT 1),
          (SELECT d.kind FROM avalon_lead_deliveries d
            JOIN avalon_events e ON e.org_id = d.org_id AND e.event_id = d.event_id
            JOIN avalon_wakeups k ON k.org_id = e.org_id AND k.wakeup_id = e.wakeup_id
            WHERE d.org_id = m.org_id AND d.chat_id = m.chat_id
              AND d.agent_id = m.author_agent_id AND d.kind IN ('reminder', 'scheduled_task')
              AND k.status = 'running' AND k.wakeup_id = ${postingTurn(sql)}
            ORDER BY d.event_id LIMIT 1)) AS timed,
        ${sql.literal(CHECK_IN_OF_MESSAGE)} AS check_in,
        -- Open cards the same running wake-up posted in this chat, oldest first.
        (SELECT COALESCE(json_group_array(json_object('messageId', t.message_id,
            'awaiting', json(t.awaiting_json))), '[]') FROM (
          SELECT c.message_id, w.awaiting_json FROM avalon_wakeups k
          JOIN avalon_messages c ON c.org_id = k.org_id AND c.source_wakeup_id = k.wakeup_id
            AND c.chat_id = m.chat_id AND c.message_id != m.message_id AND c.status = 'posted'
          JOIN avalon_widgets w ON w.org_id = c.org_id AND w.message_id = c.message_id
            AND w.closed_at IS NULL AND w.awaiting_json != '[]'
          WHERE k.org_id = m.org_id AND k.agent_id = m.author_agent_id AND k.status = 'running'
            AND k.wakeup_id = ${postingTurn(sql)}
          ORDER BY c.seq) t) AS turn_cards
      FROM avalon_messages m
      WHERE m.org_id = ${orgId} AND m.message_id = ${messageId} AND m.status = 'posted'
        AND m.kind != 'widget_action' AND m.silent = 0 AND ${visibleToPeople(sql, "m")}
        AND NOT (m.widget_id IS NOT NULL AND m.source_wakeup_id IS NOT NULL AND m.body != '')
        -- An ask's line in the chat that asked is read there; its card tells its own person.
        AND m.ask_ref_json IS NULL`;
    // A card that waits on someone announces itself through its widget push; one with no words of
    // its own (a chart, a doc) is seen in the chat and rings nobody.
    if (row === undefined || row.awaits_card === 1) return undefined;
    const relay = Option.getOrUndefined(decodeRelay(row.relay_json ?? undefined));
    const brief = relay?.personId === undefined && avalonIsBrief(row.body, row.form);
    const greeting = brief ? avalonGreeting(yield* ownerHour(orgId)) : undefined;
    const body = avalonPushBody(
      relay?.personId !== undefined
        ? avalonRelayWords(row.body)
        : greeting !== undefined
          ? `${greeting} · ${avalonPageGist(row.body)}`
          : avalonPageShape(row.body) === "page"
            ? avalonPageGist(row.body)
            : avalonPlainBody(avalonNoticeWords(messageId, row.body)),
      { quotedSpans: row.author_kind === "system" },
    );
    const own =
      row.client_message_id?.startsWith(TAKEN_CARD) === true
        ? ("decided" as const)
        : yield* ownNotice(orgId, messageId);
    const ownerTimed = row.timed !== null;
    const turnCards = yield* decodeTurnCards(row.turn_cards);
    if (row.is_card === 1 && body === "") return undefined;
    const chat = yield* chatName(orgId, row.chat_id);
    const mentions = new Set<string>(yield* decodeIds(row.mentions_json));
    const turn = row.turn_id === null ? undefined : yield* turnOf(orgId, row.turn_id);
    // When each person asked what this answers: their message it replies to (if above their floor),
    // one its turn carries out here, or one in an earlier turn whose work this one carries on.
    const askedAt = (personId: AvalonPersonId, joinedSeq: number) => {
      const asked = lastAsk(turn?.asks ?? [], personId, row.chat_id);
      const replied =
        row.reply_author === personId &&
        row.reply_at !== null &&
        row.reply_seq !== null &&
        joinedSeq <= row.reply_seq
          ? Date.parse(row.reply_at)
          : undefined;
      return asked === undefined || replied === undefined
        ? (asked ?? replied)
        : Math.max(asked, replied);
    };
    const rawPeople = yield* chatPeople(orgId, row.chat_id);
    const people =
      chat.taskRecordId === null
        ? rawPeople
        : yield* Effect.filter(rawPeople, (person) =>
            canHearRecord(orgId, person.personId, chat.taskRecordId!).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          );
    const twoPersonTask = chat.taskChat && people.length <= 2;
    const [sender] =
      relay?.personId === undefined
        ? []
        : yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
            WHERE org_id = ${orgId} AND person_id = ${relay.personId}`;
    // Asked by several people at once, the host names them all and no one person.
    const askedBy =
      sender !== undefined
        ? (sender.name.split(" ")[0] ?? sender.name)
        : relay?.kind === "sent_by"
          ? relay.personName
          : undefined;
    const author =
      askedBy === undefined
        ? row.author_name
        : `${askedBy}, via ${row.author_name ?? "Avalon Flow"}`;
    const fromPerson = row.author_kind === "human" || askedBy !== undefined;
    const kind = (answers: boolean) =>
      fromPerson
        ? undefined
        : greeting !== undefined
          ? avalonBriefKind(row.check_in, greeting)
          : own === "decided"
            ? "Decided for you"
            : own === "work"
              ? "Your tasks"
              : row.timed === "reminder" || row.card_type === "reminder"
                ? "Reminder"
                : row.timed === "scheduled_task" || row.card_type === "scheduled_task"
                  ? "Scheduled task"
                  : answers
                    ? "Reply"
                    : "Update";
    const [trouble] =
      row.author_kind === "system"
        ? yield* sql<{ cause: string }>`SELECT cause FROM avalon_troubles
            WHERE org_id = ${orgId} AND trouble_id = ${messageId}`
        : [];
    const candidates = people
      .filter(
        (person) =>
          person.joinedSeq <= row.seq &&
          person.personId !== row.author_person_id &&
          person.memberId !== row.author_member_id &&
          avalonPushConcerns({
            // A timed line in a chat with other people is for everyone there (a shared chat's own).
            // A two-person task chat rings on every message like a DM.
            direct: chat.direct || twoPersonTask || ownerTimed,
            mentioned: mentions.has(person.memberId),
            repliesToThem: askedAt(person.personId, person.joinedSeq) !== undefined,
          }),
      )
      .map((person) => ({
        personId: person.personId,
        muted: person.muted,
        joinedSeq: person.joinedSeq,
      }));
    // Per-chat mute sets only the badge; quiet hours delivers silently; otherwise it rings.
    const recipients: Array<Recipient> = [];
    let answersAnyone = false;
    for (const recipient of candidates) {
      if (releasedFor !== undefined && releasedFor !== recipient.personId) continue;
      const mode =
        releasedFor === undefined
          ? yield* personPushMode(orgId, recipient.personId, messageId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )
          : "urgent";
      if (mode === "later") continue;
      const burst =
        mode !== "urgent" &&
        relay?.kind === "sent_by" &&
        relay.personId !== undefined &&
        (yield* relayBurst({
          orgId,
          chatId: row.chat_id,
          personId: recipient.personId,
          agentId: relay.agentId,
          asker: relay.personId,
          messageId,
          beforeSeq: row.seq,
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql)));
      const asked = askedAt(recipient.personId, recipient.joinedSeq);
      const answers = asked !== undefined;
      answersAnyone ||= answers;
      const hold =
        mode === "urgent" || (ownerTimed && chat.direct)
          ? undefined
          : yield* holdNow(orgId, recipient.personId);
      // Quiet hours silence all non-urgent alerts; outside working hours and away silence
      // unprompted agent lines while a person's own message or a requested reply rings as normal.
      const quietReason =
        hold === "quiet"
          ? ("quiet_hours" as const)
          : (hold === "off" || hold === "away") && row.author_kind !== "human" && !answers
            ? hold === "off"
              ? ("off_hours" as const)
              : ("away" as const)
            : undefined;
      // A brief opens at itself; a reply whose turn left a card waiting on them, at the card.
      // Task chat messages always land in the task chat at the message itself.
      const card = turnCards.find((one) => one.awaiting.includes(recipient.personId));
      const target:
        | {
            readonly subject?: AvalonPushSubject | undefined;
            readonly landing?: AvalonPushLanding | undefined;
          }
        | undefined = chat.taskChat
        ? undefined
        : row.is_card === 1 || brief
          ? { subject: { _tag: "message", messageId } as const }
          : card !== undefined
            ? { subject: { _tag: "message", messageId: card.messageId } as const }
            : yield* subjectFor(orgId, messageId, recipient.personId);
      const told = {
        personId: recipient.personId,
        ...(target?.subject === undefined ? {} : { subject: target.subject }),
        landing:
          target?.landing ??
          (target?.subject?._tag === "record" || target?.subject?._tag === "tasks"
            ? undefined
            : {
                _tag: "chat" as const,
                chatId: row.chat_id,
                messageId: target?.subject?.messageId ?? messageId,
              }),
      };
      recipients.push(
        recipient.muted
          ? { ...told, delivery: "badge", reason: "muted" }
          : burst
            ? { ...told, delivery: "badge" }
            : quietReason !== undefined
              ? { ...told, delivery: "quiet", reason: quietReason }
              : {
                  ...told,
                  delivery: "ring",
                  quietReCheck: !(mode === "urgent" || (ownerTimed && chat.direct)),
                },
      );
    }
    const told = recipients.find((recipient) => recipient.subject !== undefined)?.subject;
    const topic =
      trouble !== undefined
        ? troubleTopic(trouble.cause)
        : own === "work" && told?._tag === "record"
          ? taskTopic(told.key)
          : own === "work" && told?._tag === "tasks"
            ? noticeTopic(messageId)
            : chatTopic(row.chat_id);
    const push: Push = {
      category: "avalon.message",
      channel: brief ? "avalon.briefs" : "avalon.messages",
      title: avalonBannerTitle(chat, author, kind(answersAnyone)),
      body: avalonBodyAfterKind(chat, body, kind(answersAnyone)) || "New message",
      chatId: row.chat_id,
      source: messageId,
      collapseId: avalonPushCollapseId(orgId, row.chat_id, messageId),
      topic,
      ...(topic === chatTopic(row.chat_id)
        ? { countTitle: chat.direct ? (author ?? chat.name) : chat.name, seq: row.seq }
        : {}),
      data: {
        avalon: 1,
        orgId,
        chatId: row.chat_id,
        deepLink: chatLink(orgId, row.chat_id),
      },
      recipients,
    };
    return push;
  });

  const widgetPush = Effect.fn("AvalonPushSender.widgetPush")(function* (
    orgId: AvalonOrgId,
    widgetId: AvalonWidgetId,
    covered: ReadonlyArray<AvalonMessageId>,
    releasedFor?: AvalonPersonId,
  ) {
    const [row] = yield* sql<{
      chat_id: AvalonChatId;
      type: string;
      revision: number;
      phase: unknown;
      state_json: string;
      awaiting_json: string;
      seq: number;
      message_id: AvalonMessageId;
      body: string;
      form: string | null;
      client_message_id: string | null;
      silent: number;
      author_name: string | null;
      asked: number;
      turn_id: string | null;
      check_in: string | null;
    }>`SELECT w.chat_id, w.type, w.revision, json_extract(w.state_json, '$.phase') AS phase,
        w.state_json, w.awaiting_json, m.seq, m.message_id, m.body, m.form, m.client_message_id,
        m.silent, ${sql.literal(CHECK_IN_OF_MESSAGE)} AS check_in,
        ${postingTurn(sql)} AS turn_id,
        (EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = w.org_id AND q.state = 'open'
          AND (q.widget_id = w.widget_id OR q.raise_widget_id = w.widget_id)
          AND q.draft_json IS NULL) OR EXISTS (
          SELECT 1 FROM avalon_asks a WHERE a.org_id = w.org_id AND a.widget_id = w.widget_id
            AND a.ending IS NULL)) AS asked,
        COALESCE(
          (SELECT display_name FROM avalon_agents a
            WHERE a.org_id = m.org_id AND a.agent_id = m.author_agent_id),
          (SELECT display_name FROM avalon_people p
            WHERE p.org_id = m.org_id AND p.person_id = m.author_person_id)
        ) AS author_name
      FROM avalon_widgets w JOIN avalon_messages m ON m.message_id = w.message_id
      WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId} AND w.closed_at IS NULL
        AND m.status = 'posted'`;
    if (row === undefined) return undefined;
    if (row.type === "approval") return undefined;
    const state = Option.getOrNull(decodeState(row.state_json));
    // A brief that carries a card opens as the brief does on its own: under its greeting.
    const greeting = avalonIsBrief(row.body, row.form)
      ? avalonGreeting(yield* ownerHour(orgId))
      : undefined;
    const words =
      avalonOpenQuestionWords(state, row.type === "choice" && row.asked === 1) ??
      avalonCardWords(row.body, state);
    const choices = row.type === "choice" ? avalonNoticeChoices(state, row.asked === 1) : undefined;
    const kind =
      choices !== undefined
        ? ({
            category: "avalon.choice",
            body: [
              `${greeting === undefined ? "" : `${greeting} · `}${avalonPushBody(choices.question)}`,
              ...choices.options.map(
                (option, index) => `${index + 1} · ${option.label.replace(/\s+/g, " ")}`,
              ),
            ].join("\n"),
          } as const)
        : row.type !== "deferral"
          ? ({
              category: "avalon.message",
              body:
                greeting !== undefined && words !== undefined
                  ? `${greeting} · ${words}`
                  : (words ?? "A card is waiting on you"),
            } as const)
          : row.phase === "confirmed" || row.phase === null
            ? ({ category: "avalon.deferral.confirmed", body: "A deferral needs a look" } as const)
            : row.phase === "heads_up"
              ? ({
                  category: "avalon.deferral.heads_up",
                  body: "A deferred task is due soon.",
                } as const)
              : undefined;
    if (kind === undefined) return undefined;
    const awaiting = new Set<string>(yield* decodeIds(row.awaiting_json));
    // Whoever the turn's own words reached, rung or listed quietly, heard of the card with them:
    // one event, one notification. A word that only set their badge (muted) told nothing.
    for (const messageId of covered) {
      const said = yield* messagePush(orgId, messageId);
      for (const recipient of said?.recipients ?? [])
        if (recipient.delivery === "quiet" || recipient.delivery === "ring") {
          awaiting.delete(recipient.personId);
          yield* decisions.record({
            orgId,
            personId: recipient.personId,
            chatId: row.chat_id,
            messageId: row.message_id,
            outcome: "suppressed",
            reason: "covered_by_message",
          });
        }
    }
    const chat = yield* chatName(orgId, row.chat_id);
    const rawPeople = yield* chatPeople(orgId, row.chat_id);
    const people =
      chat.taskRecordId === null
        ? rawPeople
        : yield* Effect.filter(rawPeople, (person) =>
            canHearRecord(orgId, person.personId, chat.taskRecordId!).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          );
    const turn = row.turn_id === null ? undefined : yield* turnOf(orgId, row.turn_id);
    const recipients: Array<Recipient> = [];
    for (const person of people) {
      if (person.joinedSeq > row.seq || !awaiting.has(person.personId)) continue;
      if (releasedFor !== undefined && releasedFor !== person.personId) continue;
      if (
        row.type === "choice" &&
        !(yield* canPersonReadChoiceWidget(orgId, person.personId, widgetId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orElseSucceed(() => false),
        ))
      )
        continue;
      const mode =
        releasedFor === undefined
          ? yield* personPushMode(orgId, person.personId, row.message_id).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )
          : "urgent";
      if (mode === "later") continue;
      // A heads-up comes at the time the owner deferred the task to.
      const held =
        mode === "urgent" || row.phase === "heads_up"
          ? undefined
          : yield* holdNow(orgId, person.personId);
      // A card its turn posted for what they asked answers them, as that turn's words do.
      const asked = lastAsk(turn?.asks ?? [], person.personId, row.chat_id);
      const quietReason =
        held === "quiet"
          ? ("quiet_hours" as const)
          : asked !== undefined
            ? undefined
            : held === "off"
              ? ("off_hours" as const)
              : held === "away"
                ? ("away" as const)
                : undefined;
      const subject = { _tag: "message", messageId: row.message_id } as const;
      recipients.push(
        person.muted || (row.silent === 1 && mode !== "urgent")
          ? {
              personId: person.personId,
              delivery: "badge",
              subject,
              reason: person.muted ? "muted" : "card_silent",
            }
          : quietReason !== undefined
            ? { personId: person.personId, delivery: "quiet", subject, reason: quietReason }
            : {
                personId: person.personId,
                delivery: "ring",
                subject,
                quietReCheck: !(mode === "urgent" || row.phase === "heads_up"),
              },
      );
    }
    const cardKind =
      greeting !== undefined ? avalonBriefKind(row.check_in, greeting) : avalonCardKind(row, state);
    // A question asked again on a new card replaces the old card's notification.
    const [question] = yield* sql<{ questionId: string }>`SELECT question_id AS "questionId"
      FROM avalon_questions WHERE org_id = ${orgId} AND state = 'open'
        AND (widget_id = ${widgetId} OR raise_widget_id = ${widgetId})
      ORDER BY asked_at DESC, question_id LIMIT 1`;
    return {
      ...kind,
      channel: greeting !== undefined ? "avalon.briefs" : avalonCardChannel(cardKind),
      title: avalonBannerTitle(chat, row.author_name, cardKind),
      body: avalonBodyAfterKind(chat, kind.body, cardKind),
      chatId: row.chat_id,
      source: row.message_id,
      // A notice with buttons keeps its own banner.
      ...(kind.category === "avalon.message"
        ? { collapseId: avalonPushCollapseId(orgId, row.chat_id, row.message_id) }
        : {}),
      topic: question === undefined ? cardTopic(widgetId) : questionTopic(question.questionId),
      data: {
        avalon: 1,
        orgId,
        chatId: row.chat_id,
        widgetId,
        revision: row.revision,
        ...(choices === undefined
          ? {}
          : { choices: [choices.options[0].optionId, choices.options[1].optionId] as const }),
        deepLink: chatLink(orgId, row.chat_id),
      },
      recipients,
    } satisfies Push;
  });

  const sourceCurrent = (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    push: Push,
    visible: boolean,
  ) =>
    push.chatId === undefined
      ? Effect.succeed(true)
      : push.source === undefined
        ? Effect.succeed(false)
        : topics.sourceVisible(
            orgId,
            personId,
            push.chatId,
            push.source,
            visible && push.topic === chatTopic(push.chatId),
          );

  // The badge each device was last sent, so a read that leaves it unchanged sends nothing.
  const shownBadge = new Map<AvalonPushToken, number>();

  /** What FCM's answer means for the device: sent, or failed and logged, a dead token retired. */
  const fcmOutcome = Effect.fn("AvalonPushSender.fcmOutcome")(function* (
    orgId: AvalonOrgId,
    device: AvalonPushDevice,
    result: { readonly status: number; readonly reason: string | undefined },
    badge: number,
  ) {
    if (result.status === 200) {
      shownBadge.set(device.token, badge);
      return "sent" as const;
    }
    const deviceId = avalonPushDeviceId(device.token);
    if (FCM_DEAD_REASONS.has(result.reason ?? "")) {
      yield* devices.forget(orgId, device.token);
      yield* Effect.logInfo("Avalon push device token is gone.", {
        deviceId,
        reason: result.reason,
      });
    } else if (result.status === 429) {
      yield* Effect.logWarning("FCM is throttling Avalon pushes; this one was dropped.", {
        deviceId,
      });
    } else if (FCM_CONFIG_REASONS.has(result.reason ?? "")) {
      yield* Effect.logError(
        "FCM refused an Avalon push: the phone's Firebase project isn't AVALON_FCM_SERVICE_ACCOUNT_FILE's.",
        { deviceId, reason: result.reason },
      );
    } else {
      yield* Effect.logWarning("FCM refused an Avalon push.", {
        deviceId,
        status: result.status,
        reason: result.reason,
      });
    }
    return "failed" as const;
  });

  const gatewayReason = (
    device: AvalonPushDevice,
    status: number,
    reason: string | undefined,
  ): AvalonWhyCode =>
    (
      device.platform === "android"
        ? FCM_DEAD_REASONS.has(reason ?? "")
        : status === 410 || DEAD_TOKEN_REASONS.has(reason ?? "")
    )
      ? "token_dead"
      : status === 429
        ? "gateway_rate_limited"
        : "gateway_error";

  const sendTo = Effect.fn("AvalonPushSender.sendTo")(function* (
    orgId: AvalonOrgId,
    push: Push,
    device: AvalonPushDevice,
    recipient: {
      readonly delivery: AvalonPushDelivery;
      readonly quietReCheck: boolean | undefined;
      readonly reason: AvalonWhyCode | undefined;
      readonly badge: number;
      readonly subject: AvalonPushSubject | undefined;
      readonly landing: AvalonPushLanding | undefined;
      /** Their unread in the push's chat, for a chat topic's count. */
      readonly unread: number;
      readonly firstUnread: AvalonMessageId | undefined;
      /** Their next version of the push's topic, taken once, by the first phone that shows it. */
      readonly version: Effect.Effect<number | undefined> | undefined;
    },
    withPermit: PushSlot,
  ) {
    const note = (outcome: AvalonWhyPushOutcome, reason: AvalonWhyCode, httpStatus?: number) =>
      decisions.record({
        orgId,
        personId: device.personId,
        platform: device.platform,
        chatId: push.chatId,
        messageId: push.source,
        outcome,
        reason,
        httpStatus,
      });
    let delivery = recipient.delivery;
    let reason = recipient.reason;
    const reportGateway = (result: {
      readonly status: number;
      readonly reason: string | undefined;
    }) =>
      result.status === 200
        ? note(
            delivery === "ring" ? "sent" : delivery,
            reason ?? (delivery === "badge" ? "badge_update" : "push_sent"),
          )
        : note(
            result.status === 429 ? "dropped" : "failed",
            gatewayReason(device, result.status, result.reason),
            result.status,
          );
    if (push.chatId !== undefined && (yield* presence.isWatching(device.sessionId, push.chatId)))
      return yield* note("suppressed", "watching_chat").pipe(Effect.as("suppressed" as const));
    // A send waits behind others; who may hear of it is decided now. One already sent stays sent.
    const source = sourceCurrent(orgId, device.personId, push, recipient.delivery !== "badge");
    if (!(yield* sql.withTransaction(source)))
      return yield* note("dropped", "no_longer_reads").pipe(Effect.as("dropped" as const));
    if (statusFor(device.platform) === "unconfigured")
      return yield* note("skipped", "not_configured").pipe(Effect.as("skipped" as const));
    // A build that matches by topic: the push replaces the last about the same thing, and says
    // how many are unread in a chat it stands for.
    const topical = device.withdraws;
    const version =
      topical && recipient.delivery !== "badge" && recipient.version !== undefined
        ? yield* recipient.version
        : undefined;
    // A queued attempt, credential refresh or retry may outlive the alert it would replace.
    let quietNow = false;
    const current = Effect.gen(function* () {
      if (!(yield* devices.stillUsable(device))) return false;
      if (push.chatId !== undefined && (yield* presence.isWatching(device.sessionId, push.chatId)))
        return false;
      if (!(yield* source)) return false;
      // Recheck quiet hours at dispatch time so a ring queued right before the boundary downgrades to quiet.
      if (
        delivery === "ring" &&
        recipient.quietReCheck !== false &&
        (yield* holdNow(orgId, device.personId)) === "quiet"
      ) {
        quietNow = true;
        return false;
      }
      if (delivery === "badge") return yield* badgeCurrent(device, recipient.badge);
      if (version === undefined) return !topical || recipient.version === undefined;
      const [row] = yield* topics.live(orgId, { personId: device.personId, topics: [push.topic] });
      if (row === undefined || row.version !== version) return false;
      return (
        (push.chatId !== undefined && push.topic === chatTopic(push.chatId)) ||
        (yield* topics.stands(orgId, row))
      );
    });
    const slot = guardedSlot(current, withPermit);
    const { landing: defaultLanding, ...baseData } = push.data;
    const ownLanding = recipient.landing ?? defaultLanding;
    const recap =
      topical &&
      recipient.unread > 1 &&
      recipient.firstUnread !== undefined &&
      push.countTitle !== undefined &&
      push.chatId !== undefined &&
      ownLanding?._tag !== "device" &&
      ownLanding?._tag !== "notice" &&
      ownLanding?._tag !== "set"
        ? {
            title: `${push.countTitle} · ${recipient.unread} new`,
            landing: {
              _tag: "chat" as const,
              chatId: push.chatId,
              messageId: recipient.firstUnread,
            },
          }
        : undefined;
    const landing = delivery === "badge" ? undefined : (recap?.landing ?? ownLanding);
    const data = {
      ...baseData,
      ...(recipient.subject === undefined ? {} : { subject: recipient.subject }),
      ...(topical ? { topic: push.topic } : {}),
      ...(version === undefined ? {} : { version }),
    };
    const overflowNotice =
      landing?._tag === "set"
        ? push.setOverflowNotice
        : landing?._tag === "record" && landing.fallback !== undefined
          ? { _tag: "notice" as const, ...landing.fallback }
          : undefined;
    const overflowData = overflowNotice === undefined ? data : { ...data, landing: overflowNotice };
    const collapseId = topical
      ? avalonTopicCollapseId(environmentId, orgId, push.topic)
      : push.collapseId;
    const title = recap?.title ?? push.title;
    for (let pass = 0; pass < 2; pass += 1) {
      quietNow = false;
      if (device.platform === "android") {
        // An Android launcher counts the banners shown, so a badge-only push would show nothing. A
        // build without the quiet channel would draw a quiet one in Expo's loud fallback channel.
        if (delivery === "badge" || (delivery === "quiet" && !device.quietChannel))
          return yield* note(
            "skipped",
            delivery === "badge" ? "badge_unsupported" : "quiet_unsupported",
          ).pipe(Effect.as("skipped" as const));
        let encoded = yield* encodeJson(landing === undefined ? data : { ...data, landing });
        // Data only: the app draws the banner, with its category's buttons, even when killed.
        const message = (body: string) => ({
          title,
          message: body,
          // expo-notifications reads a remote push's `content.data` from `body`, as on iOS.
          body: encoded,
          categoryId: push.category,
          channelId: delivery === "quiet" ? "avalon.quiet" : push.channel,
          badge: String(recipient.badge),
          ...(push.chatId === undefined
            ? {}
            : { threadIdentifier: `${STORED_ID.prefix}${orgId}:${push.chatId}` }),
          // The shown banner with this tag is replaced, as `apns-collapse-id` replaces on iOS.
          ...(collapseId === undefined ? {} : { tag: collapseId }),
        });
        if (
          landing !== undefined &&
          dataBytes(message("")) > AVALON_FCM_DATA_MAX - PUSH_ELLIPSIS_BYTES
        )
          encoded = yield* encodeJson(overflowData);
        const result = yield* fcm.send(
          {
            token: device.token,
            priority: "HIGH",
            data: message(avalonPushFit(push.body, AVALON_FCM_DATA_MAX - dataBytes(message("")))),
          },
          slot,
        );
        if (result === obsoletePush) {
          if (quietNow) {
            delivery = "quiet";
            reason = "quiet_hours";
            continue;
          }
          return "dropped" as const;
        }
        yield* reportGateway(result);
        return yield* fcmOutcome(orgId, device, result, recipient.badge);
      }
      let apnsData: AvalonPushData = landing === undefined ? data : { ...data, landing };
      const payload = (body: string) => ({
        aps:
          delivery === "badge"
            ? { badge: recipient.badge }
            : {
                alert: { title, body },
                badge: recipient.badge,
                category: push.category,
                // Passive: listed in Notification Center with no sound, banner or lit screen.
                ...(delivery === "ring"
                  ? { sound: "default" }
                  : { "interruption-level": "passive" }),
                ...(push.chatId === undefined
                  ? {}
                  : { "thread-id": `${STORED_ID.prefix}${orgId}:${push.chatId}` }),
              },
        // expo-notifications reads a remote push's `content.data` from `body`.
        body: apnsData,
      });
      if (
        landing !== undefined &&
        jsonBytes(payload("")) > AVALON_APNS_PAYLOAD_MAX - PUSH_ELLIPSIS_BYTES
      )
        apnsData = overflowData;
      const result = yield* apns.send(
        {
          token: device.token,
          environment: device.apsEnvironment,
          // A badge-only push must not replace the banner a loud one left under the same id.
          ...(collapseId === undefined || delivery === "badge" ? {} : { collapseId }),
          payload: payload(
            avalonPushFit(push.body, AVALON_APNS_PAYLOAD_MAX - jsonBytes(payload(""))),
          ),
        },
        slot,
      );
      if (result === obsoletePush) {
        if (quietNow) {
          delivery = "quiet";
          reason = "quiet_hours";
          continue;
        }
        return "dropped" as const;
      }
      yield* reportGateway(result);
      if (result.status === 200) {
        shownBadge.set(device.token, recipient.badge);
        return "sent" as const;
      }
      const deviceId = avalonPushDeviceId(device.token);
      if (result.status === 410) {
        yield* devices.forget(orgId, device.token, result.timestamp);
        yield* Effect.logInfo("Avalon push device token is gone.", {
          deviceId,
          reason: result.reason,
        });
      } else if (DEAD_TOKEN_REASONS.has(result.reason ?? "")) {
        yield* devices.forget(orgId, device.token);
        // Often a token sent to the wrong APNs environment, so say which one it went to.
        yield* Effect.logWarning("APNs called an Avalon push device token bad; it was removed.", {
          deviceId,
          reason: result.reason,
          environment: device.apsEnvironment,
        });
      } else if (result.status === 429) {
        yield* Effect.logWarning("APNs is throttling Avalon pushes; this one was dropped.", {
          deviceId,
          reason: result.reason,
        });
      } else if (CONFIG_REASONS.has(result.reason ?? "")) {
        yield* Effect.logError("APNs refused an Avalon push: check AVALON_APNS_TOPIC.", {
          deviceId,
          reason: result.reason,
        });
      } else {
        yield* Effect.logWarning("APNs refused an Avalon push.", {
          deviceId,
          status: result.status,
          reason: result.reason,
        });
      }
      return "failed" as const;
    }
    return "dropped" as const;
  });

  const deliver = Effect.fn("AvalonPushSender.deliver")(function* (
    orgId: AvalonOrgId,
    given: Push,
    off = false,
  ) {
    // A push with no id of its own gets one for this send alone, so a gateway retry of a push
    // that did arrive replaces its banner instead of showing a second.
    const push: Push =
      given.collapseId === undefined
        ? {
            ...given,
            collapseId: `${STORED_ID.prefix}d:${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`,
          }
        : given;
    const devicesForPush = (yield* devices.forPeople(
      orgId,
      push.recipients.map((recipient) => recipient.personId),
    )).filter((device) => device.sessionId !== push.exceptSession);
    const withDevice = new Set(devicesForPush.map((device) => device.personId));
    for (const recipient of push.recipients)
      if (!withDevice.has(recipient.personId))
        yield* decisions.record({
          orgId,
          personId: recipient.personId,
          chatId: push.chatId,
          messageId: push.source,
          outcome: "skipped",
          reason: off ? "not_configured" : "no_device",
        });
    for (const device of devicesForPush)
      if (statusFor(device.platform) === "unconfigured")
        yield* decisions.record({
          orgId,
          personId: device.personId,
          chatId: push.chatId,
          messageId: push.source,
          platform: device.platform,
          outcome: "skipped",
          reason: "not_configured",
        });
    if (off) return { sent: 0, suppressed: 0, failed: 0 };
    const targets = devicesForPush.filter(
      // A phone whose platform has no sender gets nothing, and so spends no ring.
      (device) => statusFor(device.platform) === "ready",
    );
    // Who a version was taken for: checked once more after the sends (`recheck`).
    const reserved = new Set<AvalonPersonId>();
    const recipients = new Map<
      AvalonPersonId,
      {
        delivery: AvalonPushDelivery;
        quietReCheck: boolean | undefined;
        reason: AvalonWhyCode | undefined;
        badge: number;
        subject: AvalonPushSubject | undefined;
        landing: AvalonPushLanding | undefined;
        unread: number;
        firstUnread: AvalonMessageId | undefined;
        version: Effect.Effect<number | undefined> | undefined;
      }
    >();
    // A chat's own topic says how many are unread there, to a build that replaces by topic.
    const counted =
      push.chatId !== undefined &&
      push.topic === chatTopic(push.chatId) &&
      targets.some((device) => device.withdraws)
        ? push.chatId
        : undefined;
    for (const recipient of push.recipients) {
      const unread =
        counted === undefined ? 0 : yield* topics.unreadIn(orgId, recipient.personId, counted);
      recipients.set(recipient.personId, {
        delivery: recipient.delivery,
        quietReCheck: recipient.quietReCheck,
        reason: recipient.reason,
        badge: yield* badgeFor(orgId, recipient.personId),
        subject: recipient.subject,
        landing: recipient.landing,
        unread,
        firstUnread:
          counted === undefined || unread < 2
            ? undefined
            : yield* topics.firstUnreadIn(orgId, recipient.personId, counted),
        // Taken only when a phone that matches by topic shows it. A unique topic has none.
        version: push.topic.startsWith("u:")
          ? undefined
          : yield* Effect.cached(
              topics
                .reserve({
                  orgId,
                  personId: recipient.personId,
                  topic: push.topic,
                  chatId: push.chatId,
                  messageId: push.source,
                  seq: push.seq,
                  about: push.about,
                })
                .pipe(
                  Effect.tap(() => Effect.sync(() => reserved.add(recipient.personId))),
                  Effect.catch((error) =>
                    Effect.logWarning("Avalon couldn't note a push it sends.", {
                      error: error._tag,
                    }).pipe(Effect.as(undefined)),
                  ),
                ),
            ),
      });
    }
    if (push.desktop !== false && (yield* desktop.listeningIn(orgId))) {
      const notices = [];
      for (const [personId, { delivery, subject, landing }] of recipients) {
        if (delivery === "badge" || !(yield* desktop.listening(orgId, personId))) continue;
        // Check the source again before sending, just as sendTo does for phones.
        if (!(yield* sql.withTransaction(sourceCurrent(orgId, personId, push, true)))) continue;
        notices.push({ personId, delivery, subject, landing });
      }
      yield* desktop.offer(orgId, push, notices);
    }
    // Each phone's send starts at once; only its tries at the gateway take one of the slots, so a
    // big org doesn't flood APNs, and one waiting to retry doesn't hold up a phone not yet tried.
    const slots = yield* Semaphore.make(SEND_CONCURRENCY);
    const slot: PushSlot = (attempt) => slots.withPermits(1)(attempt);
    const results = yield* Effect.forEach(
      targets,
      (device) => {
        const recipient = recipients.get(device.personId);
        return recipient === undefined
          ? Effect.succeed("failed" as const)
          : sendTo(orgId, push, device, recipient, slot);
      },
      { concurrency: "unbounded" },
    );
    // What settled while this was with the gateway, before its row stood to be found: withdrawn now.
    if (reserved.size > 0)
      yield* topics.live(orgId, { topics: [push.topic] }).pipe(
        Effect.flatMap((rows) =>
          Effect.forEach(
            rows.filter((row) => reserved.has(row.personId)),
            (row) =>
              topics
                .stands(orgId, row)
                .pipe(Effect.flatMap((stands) => (stands ? Effect.void : enqueue(orgId, [row])))),
            { discard: true },
          ),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Avalon couldn't recheck a push it sent.", { error: error._tag }),
        ),
      );
    const count = (outcome: (typeof results)[number]) =>
      results.filter((result) => result === outcome).length;
    return { sent: count("sent"), suppressed: count("suppressed"), failed: count("failed") };
  });

  const batches = yield* FiberSet.make<void, never>();
  /** Each person's settled rows waiting for their batch to go, by org and person. */
  const waiting = new Map<
    string,
    {
      readonly orgId: AvalonOrgId;
      readonly personId: AvalonPersonId;
      readonly rows: Map<AvalonPushTopic, AvalonPushSentRow>;
    }
  >();

  const withdrawalData = (
    orgId: AvalonOrgId,
    withdraw: ReadonlyArray<AvalonPushWithdrawn>,
  ): AvalonPushData => ({
    avalon: 1,
    orgId,
    deepLink: `/avalon/${host}/${segment(orgId)}/work`,
    ...(withdraw.length === 0 ? {} : { withdraw }),
  });

  /** Topics in lists that each fit one silent push on either platform. */
  const fitted = (orgId: AvalonOrgId, withdraw: ReadonlyArray<AvalonPushWithdrawn>) => {
    const lists: Array<Array<AvalonPushWithdrawn>> = [];
    let list: Array<AvalonPushWithdrawn> = [];
    for (const topic of withdraw) {
      if (
        list.length > 0 &&
        (list.length >= AVALON_PUSH_TOPICS_MAX ||
          jsonBytes(withdrawalData(orgId, [...list, topic])) > WITHDRAW_PAYLOAD_MAX)
      ) {
        lists.push(list);
        list = [];
      }
      list.push(topic);
    }
    return list.length === 0 && lists.length > 0 ? lists : [...lists, list];
  };

  /**
   * A silent push to one phone that matches by topic: it removes `withdraw`'s notifications and,
   * on iOS, sets the badge. With nothing to withdraw it goes only to move an iOS badge.
   */
  const sendWithdrawal = Effect.fn("AvalonPushSender.sendWithdrawal")(function* (
    orgId: AvalonOrgId,
    device: AvalonPushDevice,
    withdraw: ReadonlyArray<AvalonPushWithdrawn>,
    badge: number,
  ) {
    // Taken: the gateway accepted it, or the phone is gone and shows nothing any more.
    let taken = true;
    if (device.platform === "android") {
      if (withdraw.length === 0) return taken;
      for (const list of fitted(orgId, withdraw)) {
        const encoded = yield* encodeJson(withdrawalData(orgId, list));
        const result = yield* fcm.send(
          { token: device.token, priority: "NORMAL", data: { body: encoded } },
          silentSlot(device),
        );
        if (result === obsoletePush) return false;
        yield* fcmOutcome(orgId, device, result, badge);
        if (result.status !== 200 && !FCM_DEAD_REASONS.has(result.reason ?? "")) taken = false;
      }
      return taken;
    }
    if (withdraw.length === 0 && shownBadge.get(device.token) === badge) return taken;
    for (const list of fitted(orgId, withdraw)) {
      // Apple's background push carries no badge of its own: the app sets it when woken.
      const send = (count?: number) =>
        apns.send(
          {
            token: device.token,
            environment: device.apsEnvironment,
            background: true,
            payload: {
              aps: { "content-available": 1 },
              body: {
                ...withdrawalData(orgId, list),
                ...(count === undefined ? {} : { badge: count }),
              },
            },
          },
          silentSlot(device, count),
        );
      let result = yield* send(badge);
      if (result === obsoletePush) {
        // A newer count must not cancel removal of an older banner.
        if (list.length === 0) continue;
        result = yield* send();
      } else if (result.status === 200) shownBadge.set(device.token, badge);
      if (result.status === 200) continue;
      if (result.status !== 410 && !DEAD_TOKEN_REASONS.has(result.reason ?? "")) taken = false;
    }
    return taken;
  });

  /** Withdraws what in one person's batch is settled now, once, and tells their phones. */
  const flushWithdrawals = Effect.fn("AvalonPushSender.flushWithdrawals")(function* (key: string) {
    const batch = waiting.get(key);
    waiting.delete(key);
    if (batch === undefined) return;
    const { orgId, personId } = batch;
    // As they are now: a newer version sent since is checked, and withdrawn, as itself.
    const settled: Array<AvalonPushSentRow> = [];
    if (batch.rows.size > 0)
      for (const row of yield* topics.live(orgId, { topics: [...batch.rows.keys()], personId }))
        if (!(yield* topics.stands(orgId, row))) settled.push(row);
    const withdraw = settled.map((row) => ({ topic: row.topic, version: row.version }));
    // Withdrawals are silent, so quiet hours never hold one.
    const targets = (yield* devices.forPeople(orgId, [personId])).filter(
      (device) => device.withdraws && statusFor(device.platform) === "ready",
    );
    const badge = targets.length === 0 ? 0 : yield* badgeFor(orgId, personId);
    const taken = yield* Effect.forEach(
      targets,
      (device) => sendWithdrawal(orgId, device, withdraw, badge),
      { concurrency: SEND_CONCURRENCY },
    );
    // Marked only once every phone's gateway took it; else the recovery pass sends it again.
    const sent = taken.every(Boolean);
    if (sent) for (const row of settled) yield* topics.withdraw(orgId, row);
    if (settled.length > 0)
      yield* Effect.logInfo("Avalon push withdraws settled notifications", {
        orgId,
        personId,
        topics: withdraw.map((one) => `${one.topic}@${one.version}`),
        devices: targets.length,
        sent,
      });
  });

  /** Adds rows to their people's batches; `badgeOf` gets a batch even with none, for its badge. */
  const enqueue = Effect.fn("AvalonPushSender.enqueue")(function* (
    orgId: AvalonOrgId,
    rows: ReadonlyArray<AvalonPushSentRow>,
    badgeOf?: AvalonPersonId,
  ) {
    const people = [
      ...rows.map((row) => row.personId),
      ...(badgeOf === undefined ? [] : [badgeOf]),
    ];
    for (const personId of people) {
      const key = `${orgId}\u0000${personId}`;
      if (waiting.has(key)) continue;
      waiting.set(key, { orgId, personId, rows: new Map() });
      yield* Effect.sleep(AVALON_WITHDRAW_BATCH).pipe(
        Effect.andThen(flushWithdrawals(key)),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon push couldn't withdraw settled notifications.", { cause }),
        ),
        FiberSet.run(batches),
      );
    }
    for (const row of rows) waiting.get(`${orgId}\u0000${row.personId}`)?.rows.set(row.topic, row);
  });

  const settle = Effect.fn("AvalonPushSender.settle")(
    function* (orgId: AvalonOrgId, settled: AvalonPushSettled) {
      yield* enqueue(orgId, yield* topics.live(orgId, settled));
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon push couldn't read what settled.", { cause }),
    ),
  );

  let recovered: { readonly sentAt: number; readonly rowid: number } | undefined;
  const recover = Effect.fn("AvalonPushSender.recover")(
    function* () {
      const rows = yield* topics.due(recovered, RECOVER_ROWS);
      const last = rows.at(-1);
      recovered =
        rows.length < RECOVER_ROWS || last === undefined
          ? undefined
          : { sentAt: last.sentAt, rowid: last.rowid };
      for (const row of rows)
        if (!(yield* topics.stands(row.orgId, row))) yield* enqueue(row.orgId, [row]);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon push couldn't look for settled notifications.", { cause }),
    ),
  );

  const reconcile = Effect.fn("AvalonPushSender.reconcile")(
    function* (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      asked: ReadonlyArray<AvalonPushTopic>,
    ) {
      const { remove, unknown } = yield* topics.settledOf(orgId, personId, asked);
      return { remove, unknown, badge: yield* badgeFor(orgId, personId) };
    },
    Effect.catch((error) =>
      Effect.logWarning("Avalon push reconcile failed.", { error: error._tag }).pipe(
        Effect.andThen(
          Effect.fail(
            new AvalonPushError({
              reason: "unavailable",
              message: "Avalon Flow couldn't check notifications.",
            }),
          ),
        ),
      ),
    ),
  );

  /**
   * A badge-only push to the reader's other devices that don't match by topic; the one reading
   * watches the chat. It wakes the app too, which takes the chat's banners off the pane once
   * nothing in it is unread. Phones that match by topic hear of it in the reader's batch.
   */
  const readBadge = Effect.fn("AvalonPushSender.readBadge")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    memberId: AvalonMemberId,
  ) {
    const [row] = yield* sql<{ person_id: AvalonPersonId }>`
      SELECT person_id FROM avalon_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND member_id = ${memberId}
        AND principal_kind = 'person' AND left_at IS NULL`;
    if (row === undefined) return { sent: 0, suppressed: 0, failed: 0 };
    yield* enqueue(
      orgId,
      yield* topics.live(orgId, { chatId, topics: [chatTopic(chatId)], personId: row.person_id }),
      row.person_id,
    );
    const badge = yield* badgeFor(orgId, row.person_id);
    const cleared = (yield* chats.unreadCount({ orgId, chatId, memberId })) === 0;
    const targets = (yield* devices.forPeople(orgId, [row.person_id])).filter(
      (device) => !device.withdraws,
    );
    const data: AvalonPushData = {
      avalon: 1,
      orgId,
      chatId,
      deepLink: chatLink(orgId, chatId),
      ...(cleared ? { cleared: true } : {}),
    };
    const encoded = yield* encodeJson(data);
    const results = yield* Effect.forEach(
      targets,
      Effect.fnUntraced(function* (device) {
        const note = (outcome: AvalonWhyPushOutcome, reason: AvalonWhyCode, httpStatus?: number) =>
          decisions.record({
            orgId,
            chatId,
            personId: row.person_id,
            platform: device.platform,
            outcome,
            reason,
            httpStatus,
          });
        const reportGateway = (result: {
          readonly status: number;
          readonly reason: string | undefined;
        }) =>
          result.status === 200
            ? note("badge", "badge_update")
            : note(
                result.status === 429 ? "dropped" : "failed",
                gatewayReason(device, result.status, result.reason),
                result.status,
              );
        if (shownBadge.get(device.token) === badge)
          return yield* note("suppressed", "badge_unchanged").pipe(
            Effect.as("suppressed" as const),
          );
        if (yield* presence.isWatching(device.sessionId, chatId))
          return yield* note("suppressed", "watching_chat").pipe(Effect.as("suppressed" as const));
        if (statusFor(device.platform) === "unconfigured")
          return yield* note("skipped", "not_configured").pipe(Effect.as("skipped" as const));
        if (device.platform === "android") {
          // Only to take the chat's banners off: an Android launcher's count follows them.
          if (!cleared)
            return yield* note("skipped", "badge_unsupported").pipe(Effect.as("skipped" as const));
          const result = yield* fcm.send(
            { token: device.token, priority: "NORMAL", data: { body: encoded } },
            silentSlot(device),
          );
          if (result === obsoletePush) return "dropped" as const;
          yield* reportGateway(result);
          return yield* fcmOutcome(orgId, device, result, badge);
        }
        const result = yield* apns.send(
          {
            token: device.token,
            environment: device.apsEnvironment,
            payload: { aps: { badge, "content-available": 1 }, body: data },
          },
          silentSlot(device, badge),
        );
        if (result === obsoletePush) return "dropped" as const;
        yield* reportGateway(result);
        if (result.status !== 200) return "failed" as const;
        shownBadge.set(device.token, badge);
        return "sent" as const;
      }),
      { concurrency: SEND_CONCURRENCY },
    );
    const count = (outcome: (typeof results)[number]) =>
      results.filter((result) => result === outcome).length;
    return { sent: count("sent"), suppressed: count("suppressed"), failed: count("failed") };
  });

  /**
   * What someone did to the recipient's tasks on their own screen, as Avalon's own words: in no chat,
   * so it leaves the badge as it is. Their mute of the chat it once came in leaves only the badge, and
   * like any unprompted post it rings once per half hour.
   */
  const tasksPush = Effect.fn("AvalonPushSender.tasksPush")(function* (
    orgId: AvalonOrgId,
    holdIds: ReadonlyArray<string>,
  ) {
    const news = yield* taskNewsBanner(orgId, holdIds).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (news === undefined) return undefined;
    const muted =
      news.chatId !== undefined &&
      (yield* chatPeople(orgId, news.chatId)).some(
        (person) => person.personId === news.personId && person.muted,
      );
    const subject: AvalonPushSubject =
      news.opens === undefined
        ? { _tag: "tasks" }
        : { _tag: "record", key: news.opens.key, kind: news.opens.project ? "project" : "task" };
    const base = `/avalon/${host}/${segment(orgId)}`;
    const fallback =
      news.notice !== undefined &&
      (yield* sql.withTransaction(
        topics.sourceVisible(
          orgId,
          news.personId,
          news.notice.chatId,
          news.notice.messageId,
          false,
        ),
      ))
        ? news.notice
        : undefined;
    const only = news.count === 1 && !news.taken ? news.records[0] : undefined;
    const landing: AvalonPushLanding | undefined =
      only !== undefined
        ? { _tag: "record", ...only, ...(fallback === undefined ? {} : { fallback }) }
        : ((news.records.length === news.count ? setLanding(news.records, news.body) : undefined) ??
          (fallback === undefined ? undefined : { _tag: "notice", ...fallback }));
    return {
      category: "avalon.message",
      channel: "avalon.messages",
      title: "Tasks",
      body: news.body,
      chatId: undefined,
      source: undefined,
      // Several tasks: tracked by which, so it goes once the last no longer stands for them.
      topic: news.opens === undefined ? bundleTopic(holdIds) : taskTopic(news.opens.key),
      ...(news.opens === undefined ? { about: news.tasks.map((key) => `task:${key}`) } : {}),
      ...(landing?._tag === "set" && fallback !== undefined
        ? { setOverflowNotice: { _tag: "notice", ...fallback } }
        : {}),
      data: {
        avalon: 1,
        orgId,
        ...(landing === undefined ? {} : { landing }),
        deepLink:
          news.opens === undefined
            ? `${base}/work`
            : `${base}/${news.opens.project ? "projects" : "work"}/${segment(news.opens.key)}`,
      },
      recipients: [
        {
          personId: news.personId,
          // Task news is an agent's unprompted line: quiet in quiet hours, off hours and away.
          delivery: muted
            ? "badge"
            : (yield* holdNow(orgId, news.personId)) !== undefined
              ? "quiet"
              : "ring",
          subject,
        },
      ],
    } satisfies Push;
  });

  /**
   * A teammate's direct messages that landed in the reader's quiet hours (`later`), as one banner
   * when those end: the one message, or how many, of those still unread.
   */
  const dmPush = Effect.fn("AvalonPushSender.dmPush")(function* (
    orgId: AvalonOrgId,
    holdIds: ReadonlyArray<string>,
  ) {
    if (holdIds.length === 0) return undefined;
    const held = yield* sql<{ personId: AvalonPersonId; chatId: AvalonChatId; messageId: string }>`
      SELECT person_id AS "personId", chat_id AS "chatId", body AS "messageId"
      FROM avalon_held_posts WHERE org_id = ${orgId} AND hold_id IN ${sql.in(holdIds)}
        AND kind = ${DM_NEWS} || body
      ORDER BY held_at, rowid`;
    const first = held[0];
    if (first === undefined) return undefined;
    const [reader] = (yield* chatPeople(orgId, first.chatId)).filter(
      (person) => person.personId === first.personId,
    );
    if (reader === undefined) return undefined;
    const unread = yield* sql<{
      messageId: AvalonMessageId;
      seq: number;
      body: string;
      name: string | null;
    }>`
      SELECT m.message_id AS "messageId", m.seq, m.body, p.display_name AS name FROM avalon_messages m
      LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      WHERE m.org_id = ${orgId} AND m.chat_id = ${first.chatId} AND m.status = 'posted'
        AND m.message_id IN ${sql.in(held.filter((row) => row.chatId === first.chatId).map((row) => row.messageId))}
        AND m.seq > COALESCE((SELECT r.last_read_seq FROM avalon_read_state r
          WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = ${reader.memberId}), 0)
      ORDER BY m.seq`;
    const [oldest] = unread;
    if (oldest === undefined) return undefined;
    const name = oldest.name ?? "Someone";
    const one = avalonPushBody(avalonPlainBody(oldest.body));
    return {
      category: "avalon.message",
      channel: "avalon.messages",
      title: name,
      body: unread.length === 1 && one !== "" ? one : `${name} sent ${unread.length} messages`,
      chatId: first.chatId,
      source: oldest.messageId,
      collapseId: avalonPushCollapseId(orgId, first.chatId, oldest.messageId),
      topic: chatTopic(first.chatId),
      countTitle: name,
      seq: unread.at(-1)!.seq,
      data: { avalon: 1, orgId, chatId: first.chatId, deepLink: chatLink(orgId, first.chatId) },
      recipients: [
        {
          personId: first.personId,
          delivery: reader.muted
            ? "badge"
            : (yield* holdNow(orgId, first.personId)) === "quiet"
              ? "quiet"
              : "ring",
          subject: { _tag: "message", messageId: oldest.messageId },
        },
      ],
    } satisfies Push;
  });

  const releasedPosts = Effect.fn("AvalonPushSender.releasedPosts")(function* (
    orgId: AvalonOrgId,
    holdIds: ReadonlyArray<string>,
  ) {
    const total = { ...nothing };
    if (holdIds.length === 0) return total;
    const rows = yield* sql<{
      kind: string;
      personId: AvalonPersonId;
      messageId: AvalonMessageId;
      widgetId: AvalonWidgetId | null;
    }>`SELECT h.kind, h.person_id AS "personId", m.message_id AS "messageId",
        w.widget_id AS "widgetId"
      FROM avalon_held_posts h
      JOIN avalon_messages m ON m.org_id = h.org_id AND m.chat_id = h.chat_id
        AND m.message_id = CASE WHEN json_valid(h.body)
          THEN COALESCE(json_extract(h.body, '$.messageId'), json_extract(h.body, '$')) END
        AND m.status = 'posted'
      JOIN avalon_chat_members member ON member.org_id = m.org_id AND member.chat_id = m.chat_id
        AND member.person_id = h.person_id AND member.left_at IS NULL
      LEFT JOIN avalon_widgets w ON w.org_id = m.org_id AND w.message_id = m.message_id
      WHERE h.org_id = ${orgId} AND h.hold_id IN ${sql.in(holdIds)}
        AND CASE json_type(CASE WHEN json_valid(h.body) THEN h.body END, '$.assignmentIds')
          WHEN 'array'
          THEN EXISTS (
            SELECT 1 FROM json_each(h.body, '$.assignmentIds') assignment
            JOIN avalon_records r ON r.org_id = h.org_id AND r.record_id = assignment.value
            WHERE r.owner_kind = 'person' AND r.owner_id = h.person_id
              AND r.state NOT IN ('done', 'dropped')
          ) ELSE 1 END
        AND m.seq > COALESCE((SELECT last_read_seq FROM avalon_read_state
          WHERE org_id = m.org_id AND chat_id = m.chat_id AND member_id = member.member_id), 0)
      ORDER BY h.held_at, h.rowid`;
    const pushes: Array<Push> = [];
    const legacy = yield* dmPush(orgId, holdIds);
    if (legacy !== undefined) pushes.push(legacy);
    for (const row of rows) {
      if (!isPersonPush(row.kind)) continue;
      const push =
        row.widgetId === null
          ? yield* messagePush(orgId, row.messageId, row.personId)
          : yield* widgetPush(orgId, row.widgetId, [], row.personId);
      if (push !== undefined) pushes.push(push);
    }
    for (const push of pushes) {
      if (push.recipients.length === 0) continue;
      const outcome = yield* deliver(orgId, push);
      total.sent += outcome.sent;
      total.suppressed += outcome.suppressed;
      total.failed += outcome.failed;
    }
    return total;
  });

  const devicePush = Effect.fn("AvalonPushSender.devicePush")(function* (
    orgId: AvalonOrgId,
    sessionId: string,
  ) {
    // Told only while it is still signed in: a device removed meanwhile has nothing to warn of.
    const personId = yield* linkedDevicePerson(orgId, sessionId);
    if (personId === undefined) return undefined;
    const push: Push = {
      category: "avalon.message",
      channel: "avalon.account",
      title: "New device linked",
      body: AVALON_DEVICE_LINKED_NOTICE,
      chatId: undefined,
      source: undefined,
      topic: uniqueTopic(`device-${avalonPushDeviceId(sessionId)}`),
      data: {
        avalon: 1,
        orgId,
        landing: { _tag: "device", personId, deviceId: AuthSessionId.make(sessionId) },
        deepLink: `/avalon/${host}/${segment(orgId)}/people/${segment(personId)}/devices`,
      },
      // Someone else signing in as them rings through quiet hours.
      recipients: [{ personId, delivery: "ring", quietReCheck: false }],
      exceptSession: sessionId,
    };
    return push;
  });

  const nothing: AvalonPushOutcome = { status, sent: 0, suppressed: 0, failed: 0 };

  /**
   * Each person's banner for the chat that shows `messageId`: replaced, never rung, by their newest
   * message still unread among those it covers, with that message's own push; with none left, or
   * none they would be told of, it goes in their batch.
   */
  const restate = Effect.fn("AvalonPushSender.restate")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
  ) {
    const topic = chatTopic(chatId);
    const rows = (yield* topics.live(orgId, { topics: [topic] })).filter(
      (row) => row.messageId === messageId,
    );
    const total = { sent: 0, suppressed: 0, failed: 0 };
    for (const row of rows) {
      const [newest] = yield* sql<{ message_id: AvalonMessageId }>`SELECT m.message_id
        FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        JOIN avalon_chat_members p ON p.org_id = m.org_id AND p.chat_id = m.chat_id
          AND p.principal_kind = 'person' AND p.person_id = ${row.personId} AND p.left_at IS NULL
        WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.status = 'posted'
          AND m.silent = 0 AND m.kind = 'text' AND m.seq > c.cleared_seq
          AND m.seq <= ${row.seq ?? Number.MAX_SAFE_INTEGER}
          AND m.seq > COALESCE((SELECT r.last_read_seq FROM avalon_read_state r
            WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = p.member_id), 0)
        ORDER BY m.seq DESC LIMIT 1`;
      const push = newest === undefined ? undefined : yield* messagePush(orgId, newest.message_id);
      const told = push?.recipients.find((one) => one.personId === row.personId);
      if (push === undefined || push.topic !== topic || told === undefined) {
        yield* enqueue(orgId, [row]);
        continue;
      }
      const outcome = yield* deliver(orgId, {
        ...push,
        desktop: false,
        recipients: [{ ...told, delivery: told.delivery === "badge" ? "badge" : "quiet" }],
      });
      total.sent += outcome.sent;
      total.suppressed += outcome.suppressed;
      total.failed += outcome.failed;
    }
    return total;
  });

  const run = Effect.fn("AvalonPushSender.run")(
    function* (notification: AvalonPushNotification) {
      const off = status === "unconfigured" && !(yield* desktop.listeningIn(notification.orgId));
      if (off && notification._tag !== "message" && notification._tag !== "widget") return nothing;
      if (notification._tag === "restate")
        return {
          status,
          ...(yield* restate(notification.orgId, notification.chatId, notification.messageId)),
        };
      if (notification._tag === "read") {
        const outcome: AvalonPushOutcome = {
          status,
          ...(yield* readBadge(notification.orgId, notification.chatId, notification.memberId)),
        };
        return outcome;
      }
      if (notification._tag === "dm")
        return yield* releasedPosts(notification.orgId, notification.holdIds);
      const push =
        notification._tag === "device"
          ? yield* devicePush(notification.orgId, notification.sessionId)
          : notification._tag === "tasks"
            ? yield* tasksPush(notification.orgId, notification.holdIds)
            : notification._tag === "message"
              ? yield* messagePush(notification.orgId, notification.messageId)
              : yield* widgetPush(
                  notification.orgId,
                  notification.widgetId,
                  notification.covered ?? [],
                );
      if (push === undefined || push.recipients.length === 0) return nothing;
      const outcome: AvalonPushOutcome = {
        status,
        ...(yield* deliver(notification.orgId, push, off)),
      };
      return outcome;
    },
    Effect.catch((error) =>
      Effect.logWarning("Avalon push failed.", { error: error._tag }).pipe(
        Effect.as({ ...nothing, failed: 1 }),
      ),
    ),
  );

  const notify = Effect.fn("AvalonPushSender.notify")(function* (
    notification: AvalonPushNotification,
  ) {
    return yield* Effect.forkIn(run(notification), scope);
  });

  return AvalonPushSender.of({
    status,
    statusFor,
    notify,
    settle,
    reconcile,
    drainWithdrawals: FiberSet.awaitEmpty(batches),
    noteDecision: Effect.fn("AvalonPushSender.noteDecision")((decision) =>
      decisions.record(decision),
    ),
    drainDecisions: decisions.drain,
    lostDecisions: decisions.lost,
    recover: recover(),
  });
});

export const layer = Layer.effect(AvalonPushSender, make);

/** The recovery pass, at start and every `AVALON_PUSH_RECOVER_EVERY`, for as long as Avalon runs. */
export const recoverLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    if (!(yield* backgroundLoopsEnabled)) return;
    const sender = yield* AvalonPushSender;
    yield* sender.recover.pipe(
      Effect.repeat(Schedule.spaced(AVALON_PUSH_RECOVER_EVERY)),
      Effect.forkScoped,
    );
  }),
);
