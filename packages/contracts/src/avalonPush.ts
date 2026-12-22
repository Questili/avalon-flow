import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthAvalonChatScope,
  EnvironmentAuthorizationError,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { AuthSessionId, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonActionId } from "./avalonApprovals.ts";
import {
  AvalonChatId,
  AvalonChoiceOption,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonTrimmedText,
  AvalonWidgetId,
  type AvalonMessageLink,
} from "./avalonChat.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

/**
 * A native APNs device token in lowercase hex (Apple says not to fix the length; today it is 32
 * bytes), or an FCM registration token, which is case-sensitive and unspecified in length.
 */
export const AvalonPushToken = Schema.String.check(
  Schema.makeFilter(
    (value: string) => /^[0-9a-f]{64,400}$/.test(value) || /^[A-Za-z0-9_:-]{32,4096}$/.test(value),
    { expected: "a lowercase hex APNs device token or an FCM registration token" },
  ),
);
export type AvalonPushToken = typeof AvalonPushToken.Type;

/** `ios` goes through APNs, `android` through FCM. */
export const AvalonPushPlatform = Schema.Literals(["ios", "android"]);
export type AvalonPushPlatform = typeof AvalonPushPlatform.Type;
/** APNs' environment; an Android phone sends `production`, since FCM has only the one. */
export const AvalonApsEnvironment = Schema.Literals(["development", "production"]);
export type AvalonApsEnvironment = typeof AvalonApsEnvironment.Type;

/**
 * The Android notification channel a push shows in, so a person can silence one kind in the
 * phone's settings. The phone creates each with its name; the server picks one per push.
 */
export const AvalonPushChannel = Schema.Literals([
  "avalon.messages",
  "avalon.questions",
  "avalon.briefs",
  "avalon.account",
  // Low importance: what arrives in quiet hours waits in the list, with no sound or banner.
  "avalon.quiet",
]);
export type AvalonPushChannel = typeof AvalonPushChannel.Type;

/**
 * `aps.category`; the phone registers the matching buttons (mobile spec, notifications). A build
 * that doesn't know one shows a plain banner whose tap opens it.
 */
export const AvalonPushCategory = Schema.Literals([
  "avalon.approval",
  // An open question with two plain answers: "answer_1" and "answer_2" pick `choices`' options.
  "avalon.choice",
  "avalon.deferral.confirmed",
  "avalon.deferral.heads_up",
  "avalon.message",
]);
export type AvalonPushCategory = typeof AvalonPushCategory.Type;

/**
 * The one thing a push is about, when it is about one: a card's message in the push's chat, an
 * entry by its key, or the reader's own Tasks when it names several of theirs. A tap opens it; a
 * build that doesn't know it opens `deepLink`.
 */
export const AvalonPushSubject = Schema.Union([
  Schema.TaggedStruct("message", { messageId: AvalonMessageId }),
  Schema.TaggedStruct("record", {
    key: AvalonRecordKey,
    kind: Schema.Literals(["task", "client", "project", "doc", "entry"]),
  }),
  Schema.TaggedStruct("tasks", {}),
]);
export type AvalonPushSubject = typeof AvalonPushSubject.Type;

const landingRecord = {
  recordKind: Schema.Literals(["task", "client", "project", "doc", "deal", "entry"]),
  key: AvalonRecordKey,
};

const noticeAnchor = { chatId: AvalonChatId, messageId: AvalonMessageId };

/** The destination a tap opens. If it is absent, clients use the existing
 * subject and deep link behavior.
 */
export const AvalonPushLanding = Schema.Union([
  Schema.TaggedStruct("chat", {
    chatId: AvalonChatId,
    messageId: Schema.optional(AvalonMessageId),
  }),
  Schema.TaggedStruct("record", {
    ...landingRecord,
    // The source a client can open if the record or comment is no longer readable.
    fallback: Schema.optional(Schema.Struct(noticeAnchor)),
  }),
  Schema.TaggedStruct("set", {
    records: Schema.Array(Schema.Struct(landingRecord)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(50),
    ),
    title: AvalonTrimmedText,
  }),
  Schema.TaggedStruct("device", { personId: AvalonPersonId, deviceId: AuthSessionId }),
  Schema.TaggedStruct("notice", noticeAnchor),
]);
export type AvalonPushLanding = typeof AvalonPushLanding.Type;

/** The linked session named by Avalon's own device warning, in its original chat. */
export function avalonDeviceNoticeSession(messageId: AvalonMessageId, chatId: AvalonChatId) {
  const prefix = "device-linked:";
  const suffix = `:${chatId}`;
  if (!messageId.startsWith(prefix) || !messageId.endsWith(suffix)) return undefined;
  const sessionId = messageId.slice(prefix.length, -suffix.length);
  return isSessionId(sessionId) ? sessionId : undefined;
}

const isSessionId = Schema.is(AuthSessionId);

/**
 * What a message is about for the reader its `links` were worked out for: its card, else the one
 * entry it names. Null when it names none or several. The push and the web's notice both use it.
 */
export function avalonMessageSubject(message: {
  readonly messageId: AvalonMessageId;
  readonly widgetId: AvalonWidgetId | null;
  readonly links?: ReadonlyArray<AvalonMessageLink> | undefined;
}): AvalonPushSubject | null {
  if (message.widgetId !== null) return { _tag: "message", messageId: message.messageId };
  const records = new Map<string, AvalonPushSubject>();
  for (const { to } of message.links ?? [])
    if (to._tag === "record") records.set(to.key, { _tag: "record", key: to.key, kind: to.kind });
  const [only, ...more] = records.values();
  return only !== undefined && more.length === 0 ? only : null;
}

/**
 * The one stable thing a push is about, which a newer push about it replaces and which is
 * withdrawn once it no longer needs the person: `c:` a chat's messages, `w:` a card, `q:` an open
 * question, `a:` an approval, `r:` a task, `f:` Avalon's notice of several, `b:` task news held
 * through quiet hours, `t:` a trouble on Avalon's computer, `u:` nothing else (never replaced). Ids only.
 */
export const AvalonPushTopic = Schema.String.check(
  Schema.makeFilter((value: string) => /^[a-z]:\S{1,200}$/.test(value), {
    expected: "an Avalon Flow push topic",
  }),
);
export type AvalonPushTopic = typeof AvalonPushTopic.Type;

/**
 * How long a host remembers a push it sent (`avalon_push_sent`), and so how long a push may wait for
 * a phone: one delivered later could never be withdrawn. Seven days.
 */
export const AVALON_PUSH_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** At most this many topics in one withdrawal or one reconcile. */
export const AVALON_PUSH_TOPICS_MAX = 200;

/**
 * A topic as far as `version`: each push about a topic is its person's next version of it, so a
 * withdrawal or a reconcile answer removes what shows that version or older, never a newer push
 * that overtook it on the way.
 */
export const AvalonPushWithdrawn = Schema.Struct({
  topic: AvalonPushTopic,
  version: NonNegativeInt,
});
export type AvalonPushWithdrawn = typeof AvalonPushWithdrawn.Type;

/**
 * What an Avalon push carries besides `aps`, under the payload's `body` key, which is what
 * expo-notifications exposes as `content.data` for a remote push.
 */
export const AvalonPushData = Schema.Struct({
  avalon: Schema.Literal(1),
  orgId: AvalonOrgId,
  // Approvals that no chat asked for, such as adding a key, have none.
  chatId: Schema.optional(AvalonChatId),
  widgetId: Schema.optional(AvalonWidgetId),
  revision: Schema.optional(NonNegativeInt),
  /** On an `avalon.choice` push: the card's two option ids, in the order its buttons show them. */
  choices: Schema.optional(
    Schema.Tuple([AvalonChoiceOption.fields.optionId, AvalonChoiceOption.fields.optionId]),
  ),
  pendingActionId: Schema.optional(AvalonActionId),
  /** On a read's badge push: nothing in `chatId` is unread for this person any more. */
  cleared: Schema.optional(Schema.Literal(true)),
  /** Worked out for the person it is sent to, from what they may open. */
  subject: Schema.optional(AvalonPushSubject),
  landing: Schema.optional(AvalonPushLanding),
  /** What it is about, to a build that registered `withdraws`. */
  topic: Schema.optional(AvalonPushTopic),
  /** With `topic`: which push about it this is, for this person (`AvalonPushWithdrawn`). */
  version: Schema.optional(NonNegativeInt),
  /** On iOS's silent push: the badge the host counts for them, which the woken app sets. */
  badge: Schema.optional(NonNegativeInt),
  /** On a silent push: these topics' notifications are settled, so the phone removes them. */
  withdraw: Schema.optional(
    Schema.Array(AvalonPushWithdrawn).check(Schema.isMaxLength(AVALON_PUSH_TOPICS_MAX)),
  ),
  deepLink: Schema.String.check(
    Schema.makeFilter((value: string) => /^\/avalon\/[A-Za-z0-9._~%/-]+$/.test(value), {
      expected: "a /avalon/ app path",
    }),
  ),
});
export type AvalonPushData = typeof AvalonPushData.Type;

export const AvalonDesktopNotice = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  ring: Schema.Boolean,
  data: AvalonPushData,
});
export type AvalonDesktopNotice = typeof AvalonDesktopNotice.Type;

export const AvalonDesktopNoticesInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonDesktopNoticesInput = typeof AvalonDesktopNoticesInput.Type;

/** `sending` is `unconfigured` until the Avalon host has an APNs key: tokens are kept, nothing is sent. */
export const AvalonPushSendingStatus = Schema.Literals(["ready", "unconfigured"]);
export type AvalonPushSendingStatus = typeof AvalonPushSendingStatus.Type;

export const AvalonPushRegisterDeviceInput = Schema.Struct({
  orgId: AvalonOrgId,
  token: AvalonPushToken,
  platform: AvalonPushPlatform,
  apsEnvironment: AvalonApsEnvironment,
  deviceLabel: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(80))),
  /** An Android build that made the `avalon.quiet` channel; without it, quiet pushes set no banner. */
  quietChannel: Schema.optional(Schema.Boolean),
  /**
   * A build that matches its notifications by `topic`: its pushes replace one another by topic,
   * and it removes the topics a silent push withdraws.
   */
  withdraws: Schema.optional(Schema.Boolean),
});
export type AvalonPushRegisterDeviceInput = typeof AvalonPushRegisterDeviceInput.Type;

export const AvalonPushRegisterDeviceResult = Schema.Struct({
  /** A short hash of the token, safe to show and log. */
  deviceId: TrimmedNonEmptyString,
  sending: AvalonPushSendingStatus,
});
export type AvalonPushRegisterDeviceResult = typeof AvalonPushRegisterDeviceResult.Type;

export const AvalonPushUnregisterDeviceInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** Absent from a phone that can't read its own token: what its session registered goes. */
  token: Schema.optional(AvalonPushToken),
});
export type AvalonPushUnregisterDeviceInput = typeof AvalonPushUnregisterDeviceInput.Type;

export const AvalonPushUnregisterDeviceResult = Schema.Struct({ removed: Schema.Boolean });
export type AvalonPushUnregisterDeviceResult = typeof AvalonPushUnregisterDeviceResult.Type;

/** The topics of this host's notifications the phone still shows. */
export const AvalonPushReconcileInput = Schema.Struct({
  orgId: AvalonOrgId,
  topics: Schema.Array(AvalonPushTopic).check(Schema.isMaxLength(AVALON_PUSH_TOPICS_MAX)),
});
export type AvalonPushReconcileInput = typeof AvalonPushReconcileInput.Type;

/**
 * Of those, the ones sent to the caller that are settled, the ones the host keeps no record of
 * (never sent to them, or forgotten after `AVALON_PUSH_KEPT_MS`), and the caller's badge now.
 */
export const AvalonPushReconcileResult = Schema.Struct({
  remove: Schema.Array(AvalonPushWithdrawn),
  unknown: Schema.Array(AvalonPushTopic),
  badge: NonNegativeInt,
});
export type AvalonPushReconcileResult = typeof AvalonPushReconcileResult.Type;

export const AvalonPushWatchInput = Schema.Struct({ chatId: AvalonChatId });
export type AvalonPushWatchInput = typeof AvalonPushWatchInput.Type;

/** One per beat interval; the server counts a beat as presence only once the client acks it. */
export const AvalonPushWatchBeat = Schema.Literal("beat");
export type AvalonPushWatchBeat = typeof AvalonPushWatchBeat.Type;

export class AvalonPushError extends Schema.TaggedError<AvalonPushError>()("AvalonPushError", {
  reason: Schema.Literals(["not_member", "registered_to_someone_else", "unavailable", "disabled"]),
  message: Schema.String,
}) {}

export const AVALON_PUSH_WS_METHODS = {
  registerDevice: "avalon.push.registerDevice",
  unregisterDevice: "avalon.push.unregisterDevice",
  watch: "avalon.push.watch",
  desktopNotices: "avalon.push.desktopNotices",
  reconcile: "avalon.push.reconcile",
} as const;

const error = Schema.Union([AvalonPushError, EnvironmentAuthorizationError]);

export const AvalonPushRpcs = [
  Rpc.make(AVALON_PUSH_WS_METHODS.registerDevice, {
    payload: AvalonPushRegisterDeviceInput,
    success: AvalonPushRegisterDeviceResult,
    error,
  }),
  Rpc.make(AVALON_PUSH_WS_METHODS.unregisterDevice, {
    payload: AvalonPushUnregisterDeviceInput,
    success: AvalonPushUnregisterDeviceResult,
    error,
  }),
  // Open while a chat is on screen: that session's device gets no pushes for the chat.
  Rpc.make(AVALON_PUSH_WS_METHODS.watch, {
    payload: AvalonPushWatchInput,
    success: AvalonPushWatchBeat,
    error,
    stream: true,
  }),
  Rpc.make(AVALON_PUSH_WS_METHODS.desktopNotices, {
    payload: AvalonDesktopNoticesInput,
    success: AvalonDesktopNotice,
    error,
    stream: true,
  }),
  // The phone in front, or a push arrived: what it still shows that is settled.
  Rpc.make(AVALON_PUSH_WS_METHODS.reconcile, {
    payload: AvalonPushReconcileInput,
    success: AvalonPushReconcileResult,
    error,
  }),
] as const;

// Chat access is the gate: a device is bound to its caller's person and session, and gets
// pushes only for chats that person is in, from when they joined.
export const AVALON_PUSH_RPC_SCOPES = {
  [AVALON_PUSH_WS_METHODS.registerDevice]: AuthAvalonChatScope,
  [AVALON_PUSH_WS_METHODS.unregisterDevice]: AuthAvalonChatScope,
  [AVALON_PUSH_WS_METHODS.watch]: AuthAvalonChatScope,
  [AVALON_PUSH_WS_METHODS.desktopNotices]: AuthAvalonChatScope,
  [AVALON_PUSH_WS_METHODS.reconcile]: AuthAvalonChatScope,
} as const satisfies Record<
  (typeof AVALON_PUSH_WS_METHODS)[keyof typeof AVALON_PUSH_WS_METHODS],
  AuthEnvironmentScope
>;
