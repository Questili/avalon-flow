import {
  EnvironmentId,
  AVALON_CHOICE_CARD_ACTION,
  AvalonChatError,
  AVALON_PUSH_KEPT_MS,
  AvalonPushCategory,
  AvalonPushData,
  AvalonPushLanding,
  avalonDeferralItemIdFromWidgetId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPushTopic,
  type AvalonPushReconcileResult,
  type AvalonPushWithdrawn,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts";
import {
  avalonChoiceActInput,
  avalonChoiceFailureNotice,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { avalonActionFailureNotice } from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import { avalonNotificationDestination } from "@t3tools/client-runtime/avalon/avalonNotificationDestination";
import { mSource, msg, type M } from "gt-react-native";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  AVALON_CHOICE_ANSWERS,
  AVALON_NOTIFICATION_CATEGORIES,
  type AvalonNotificationAction,
} from "./avalonCategories";

/** expo-notifications' `DEFAULT_ACTION_IDENTIFIER`: the banner itself was tapped. */
export const AVALON_DEFAULT_ACTION_IDENTIFIER = "expo.modules.notifications.actions.DEFAULT";

export interface AvalonNotificationRoute {
  /** One per delivery and button, so the live listener and the cold-start read act once. */
  readonly responseKey: string;
  readonly environmentId: EnvironmentId;
  /** Opened in order: the chat, then what the push is about over it, so Back lands in the chat. */
  readonly paths: ReadonlyArray<string>;
  readonly act: AvalonWidgetsActInput | null;
  /** The chat `act` answers in; null without one. */
  readonly chatId: AvalonChatId | null;
}

const decodePushData = Schema.decodeUnknownOption(AvalonPushData);
const decodeLanding = Schema.decodeUnknownOption(AvalonPushLanding);
const isCategory = Schema.is(AvalonPushCategory);

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** Decode destinations separately: one a later build adds must not lose the checked link. */
function pushData(raw: unknown) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof data !== "object" || data === null) return null;
  const { subject, landing, ...rest } = data as Record<string, unknown>;
  return Option.match(decodePushData(rest), {
    onNone: () => null,
    onSome: (decoded) => ({ data: decoded, subject, landing }),
  });
}

const validSegment = (id: string) =>
  id.length > 0 && id.trim() === id && id !== "." && id !== ".." && !/[\uD800-\uDFFF]/u.test(id);

const decodeSegment = (segment: string): string | null => {
  try {
    const decoded = decodeURIComponent(segment);
    return validSegment(decoded) ? decoded : null;
  } catch {
    return null;
  }
};

const avalonPath = (environmentId: string, orgId: string, ...rest: ReadonlyArray<string>) =>
  `/kin/${[environmentId, orgId, ...rest].map(encodeURIComponent).join("/")}`;
type RecordKind = Extract<AvalonPushLanding, { readonly _tag: "record" }>["recordKind"];
/** A doc opens its page; any other record its own screen, with its Space under it when it has one. */
const recordPath = (environmentId: string, orgId: string, kind: RecordKind, key: string) =>
  kind === "doc"
    ? avalonPath(environmentId, orgId, "docs", key)
    : avalonPath(environmentId, orgId, "records", kind, key);

type LinkTarget = {
  readonly environmentId: string;
  readonly path: string;
} & (
  | { readonly kind: "chat"; readonly chatId: string }
  | { readonly kind: "engine"; readonly space: string }
  | { readonly kind: "engineRecord"; readonly space: string; readonly record: string }
  | { readonly kind: "engineDraft"; readonly draft: string }
  | { readonly kind: "waiting" | "work" | "project" | "devices" | "retired" }
);

/** The host and company always come from a checked, supported deep link. */
function linkTarget(data: AvalonPushData): LinkTarget | null {
  const parts = data.deepLink.split("/");
  if (parts[0] !== "" || parts[1] !== "kin") return null;
  const [environmentId, orgId, kind, id] = parts.slice(2).map(decodeSegment);
  if (!environmentId || orgId !== data.orgId) return null;
  const path = (...rest: string[]) => avalonPath(environmentId, orgId, ...rest);
  if (parts.length === 5 && kind === "work")
    return { environmentId, path: path("work"), kind: "work" };
  if (parts.length === 5 && kind === "waiting")
    return { environmentId, path: path("waiting"), kind: "waiting" };
  if (parts.length === 5 && kind === "approvals")
    return { environmentId, path: path("chats"), kind: "retired" };
  if (!id) return null;
  if (parts.length === 7 && kind === "people" && parts[6] === "devices")
    return { environmentId, path: path("people", id, "devices"), kind: "devices" };
  if (kind === "engine" || kind === "app") {
    if (parts.length === 6)
      return { environmentId, path: path("engine", id), kind: "engine", space: id };
    if (parts.length === 7 && parts[6] === "draft")
      return { environmentId, path: path("engine", id, "draft"), kind: "engineDraft", draft: id };
    if (parts.length === 8 && parts[6] === "records") {
      const record = decodeSegment(parts[7] ?? "");
      if (!record) return null;
      return {
        environmentId,
        path: path("engine", id, "records", record),
        kind: "engineRecord",
        space: id,
        record,
      };
    }
    return null;
  }
  if (parts.length !== 6) return null;
  if (kind === "chats") {
    if (data.chatId !== undefined && data.chatId !== id) return null;
    return { environmentId, path: path(kind, id), kind: "chat", chatId: id };
  }
  if (kind === "work" || kind === "projects")
    return kind === "work"
      ? { environmentId, path: recordPath(environmentId, orgId, "task", id), kind: "work" }
      : { environmentId, path: recordPath(environmentId, orgId, "project", id), kind: "project" };
  if (kind === "actions") {
    if (data.pendingActionId !== undefined && data.pendingActionId !== id) return null;
    return { environmentId, path: path("chats"), kind: "retired" };
  }
  return null;
}

/** Dynamic Space landing sent by newer Space notifications without breaking older builds. */
function decodeEngineLanding(raw: unknown): {
  readonly space: string;
  readonly record?: string;
  readonly fallback?: { readonly chatId: string; readonly messageId?: string };
} | null {
  if (typeof raw !== "object" || raw === null) return null;
  const tag = field(raw, "_tag");
  if (tag !== "engineRecord" && tag !== "space") return null;
  const space = field(raw, "space");
  if (typeof space !== "string" || !validSegment(space)) return null;
  const recordRaw = field(raw, "record");
  if (tag === "engineRecord" && (typeof recordRaw !== "string" || !validSegment(recordRaw)))
    return null;
  if (recordRaw !== undefined && (typeof recordRaw !== "string" || !validSegment(recordRaw)))
    return null;
  const fb = field(raw, "fallback");
  let fallback: { readonly chatId: string; readonly messageId?: string } | undefined;
  if (typeof fb === "object" && fb !== null) {
    const chatId = field(fb, "chatId");
    const messageId = field(fb, "messageId");
    if (typeof chatId === "string" && validSegment(chatId)) {
      fallback = {
        chatId,
        ...(typeof messageId === "string" && validSegment(messageId) ? { messageId } : {}),
      };
    }
  }
  return {
    space,
    ...(typeof recordRaw === "string" ? { record: recordRaw } : {}),
    ...(fallback === undefined ? {} : { fallback }),
  };
}

/** A recap can retain its newest subject even though it opens at the first unread message. */
function landing(read: NonNullable<ReturnType<typeof pushData>>, target: LinkTarget) {
  const { data, subject } = read;
  const { environmentId, path } = target;
  const route = (paths: string[], canAct = false) => ({ paths, canAct });
  // A direct device link already fixes the person. Never redirect it or a retired approval.
  if (target.kind === "devices" || target.kind === "retired") return route([path]);

  const root = (...rest: string[]) => avalonPath(environmentId, data.orgId, ...rest);
  const work = root("work");
  const fallback =
    target.kind === "engineRecord"
      ? data.chatId !== undefined && validSegment(data.chatId)
        ? [root("chats", data.chatId), path]
        : [root("engine", target.space), path]
      : target.kind === "work" && path !== work
        ? [work, path]
        : [path];
  const chatId = target.kind === "chat" ? target.chatId : data.chatId;
  const overChat = (page: string) => route(target.kind === "chat" ? [path, page] : [page]);
  const anchor = (chat: string, message?: string | null) => {
    if ((chatId !== undefined && chatId !== chat) || !validSegment(chat)) return null;
    if (message != null && !validSegment(message)) return null;
    return root("chats", chat) + (message ? `?message=${encodeURIComponent(message)}` : "");
  };
  const engine = decodeEngineLanding(read.landing);
  if (engine !== null) {
    const page =
      engine.record === undefined
        ? root("engine", engine.space)
        : root("engine", engine.space, "records", engine.record);
    if (engine.fallback !== undefined) {
      const source = anchor(engine.fallback.chatId, engine.fallback.messageId);
      return route(source === null ? fallback : [source, page]);
    }
    if (target.kind === "chat") return route([path, page]);
    if (engine.record !== undefined) return route([root("engine", engine.space), page]);
    return route([page]);
  }
  const to = read.landing === undefined ? null : Option.getOrNull(decodeLanding(read.landing));
  const legacy =
    target.kind === "chat" && data.chatId !== undefined
      ? avalonNotificationDestination({ chatId: data.chatId, subject })
      : null;
  // A recap or a future destination can still open but must not answer a different card.
  const card =
    legacy?._tag === "chat" &&
    (subject === undefined ||
      (legacy.messageId !== null && (to?._tag !== "chat" || to.messageId === legacy.messageId)));
  switch (to?._tag) {
    case "notice":
    case "chat": {
      const source = anchor(to.chatId, to.messageId);
      if (source === null) return route(fallback);
      return route([source], to._tag === "chat" && card);
    }
    case "device":
      return target.kind === "chat" && validSegment(to.personId)
        ? overChat(root("people", to.personId, "devices"))
        : route(fallback);
    case "set":
      // The phone has no set screen. Never pick one member from the older subject.
      return overChat(work);
    case "record": {
      const page = recordPath(environmentId, data.orgId, to.recordKind, to.key);
      if (to.fallback !== undefined) {
        const source = anchor(to.fallback.chatId, to.fallback.messageId);
        return route(source === null ? fallback : [source, page]);
      }
      if (target.kind === "work" && (to.recordKind === "task" || to.recordKind === "entry"))
        return route([work, page]);
      return overChat(page);
    }
  }

  if (legacy === null) return route(fallback);
  if (legacy._tag === "record")
    return overChat(recordPath(environmentId, data.orgId, legacy.kind, legacy.key));
  if (legacy._tag === "tasks") return overChat(work);
  const source = anchor(legacy.chatId, legacy.messageId);
  return route([source ?? path], source !== null && read.landing === undefined && card);
}

/** The host of a delivered Avalon Flow notification, including non-chat and topical alerts. */
export function avalonNotificationEnvironmentId(notification: unknown): string | undefined {
  const content = field(field(notification, "request"), "content");
  const data = pushData(field(content, "data"))?.data;
  return data === undefined ? undefined : linkTarget(data)?.environmentId;
}

/** A button's widget action: a question's answer exactly as a tap on its card posts it. */
function buttonAct(
  data: AvalonPushData,
  action: AvalonNotificationAction,
  delivery: string,
): AvalonWidgetsActInput | null {
  if (action.identifier === "review") return null;
  if (data.widgetId === undefined || data.revision === undefined || data.revision < 1) return null;
  // The host dedupes on this, so a replayed response can't act twice.
  const clientActionId = `push:${delivery}:${action.identifier}`;
  const answer = AVALON_CHOICE_ANSWERS.findIndex((one) => one === action.identifier);
  if (answer >= 0) {
    const optionId = data.choices?.[answer];
    return optionId === undefined
      ? null
      : avalonChoiceActInput(
          { widgetId: data.widgetId, revision: data.revision },
          optionId,
          clientActionId,
        );
  }
  const itemId = avalonDeferralItemIdFromWidgetId(data.orgId, data.widgetId);
  if (itemId === null) return null;
  return {
    widgetId: data.widgetId,
    revision: data.revision,
    actionId: action.identifier,
    value: itemId,
    clientActionId,
  };
}

/** What a tap on an Avalon notification, or on one of its buttons, should do. Null for non-Avalon pushes. */
export function avalonNotificationRoute(response: unknown): AvalonNotificationRoute | null {
  const request = field(field(response, "notification"), "request");
  const content = field(request, "content");
  const read = pushData(field(content, "data"));
  if (read === null) return null;
  const { data } = read;
  if (data.cleared || data.withdraw !== undefined || data.badge !== undefined) return null;
  const target = linkTarget(data);
  if (target === null) return null;
  const notificationId = field(request, "identifier");
  const actionIdentifier = field(response, "actionIdentifier");
  if (typeof notificationId !== "string" || notificationId.length === 0) return null;
  // A chat's pushes share one collapse id, which iOS and Android make the identifier: each
  // delivery is told apart by its date.
  const date = field(field(response, "notification"), "date");
  const delivery = typeof date === "number" ? `${notificationId}:${date}` : notificationId;
  const pressed = typeof actionIdentifier === "string" ? actionIdentifier : "";
  const category = field(content, "categoryIdentifier");
  const actions: ReadonlyArray<AvalonNotificationAction> = isCategory(category)
    ? AVALON_NOTIFICATION_CATEGORIES[category]
    : [];
  const action =
    pressed === AVALON_DEFAULT_ACTION_IDENTIFIER
      ? undefined
      : actions.find((candidate) => candidate.identifier === pressed);
  const { paths, canAct } = landing(read, target);
  const act = canAct && action !== undefined ? buttonAct(data, action, delivery) : null;
  return {
    responseKey: `${delivery}\u0000${pressed}`,
    environmentId: EnvironmentId.make(target.environmentId),
    paths,
    act,
    chatId: act === null ? null : (data.chatId ?? null),
  };
}

const isAvalonChatError = Schema.is(AvalonChatError);

/**
 * Why a notification button's tap didn't go through, in its card's own words; `failure` is null
 * when it came from a computer this phone doesn't use.
 */
export function avalonRefusedActionAlert(
  actionId: string,
  failure: { readonly message: string } | null,
  resolve: M = mSource,
): { readonly title: string; readonly message: string } {
  const answered = actionId === AVALON_CHOICE_CARD_ACTION;
  if (failure === null)
    return {
      title: answered ? resolve(msg("Your answer wasn't sent")) : resolve(msg("That wasn't done")),
      message: resolve(
        msg(
          "It came from a computer this phone isn't using now. Switch to that computer, then answer in the chat.",
        ),
      ),
    };
  const notice = answered ? avalonChoiceFailureNotice : avalonActionFailureNotice;
  return {
    title: answered
      ? resolve(msg("Your answer wasn't recorded"))
      : resolve(msg("That wasn't done")),
    message: resolve(isAvalonChatError(failure) ? notice(failure).text : failure.message),
  };
}

/**
 * Delivered notifications from this host's chats that `settled` says are done, by id: only those
 * from a host or build before topics. One that names its topic (a question still waiting in a read
 * chat) goes only by its own withdrawal or reconcile answer.
 */
export function avalonSettledNotificationIds(
  presented: ReadonlyArray<unknown>,
  environmentId: EnvironmentId,
  settled: (chatId: AvalonChatId) => boolean,
): ReadonlyArray<string> {
  return presented.flatMap((notification) => {
    const request = field(notification, "request");
    const identifier = field(request, "identifier");
    const data = pushData(field(field(request, "content"), "data"))?.data;
    if (typeof identifier !== "string" || data?.chatId === undefined) return [];
    if (data.topic !== undefined) return [];
    const target = linkTarget(data);
    return target?.environmentId === environmentId && settled(data.chatId) ? [identifier] : [];
  });
}

// expo-notifications gives iOS's delivery date in seconds and Android's in milliseconds.
const deliveredMs = (date: number) => (date < 1e11 ? date * 1000 : date);

/** This host's delivered notifications that name what they are about, by org. */
export function avalonDeliveredTopics(
  presented: ReadonlyArray<unknown>,
  environmentId: EnvironmentId,
): ReadonlyArray<{
  readonly identifier: string;
  readonly orgId: AvalonOrgId;
  readonly topic: AvalonPushTopic;
  /** 0 when the push named none: any withdrawal of its topic covers it. */
  readonly version: number;
  /** When it was delivered, if the OS says. */
  readonly date: number | undefined;
}> {
  return presented.flatMap((notification) => {
    const request = field(notification, "request");
    const identifier = field(request, "identifier");
    const data = pushData(field(field(request, "content"), "data"))?.data;
    if (typeof identifier !== "string" || data?.topic === undefined) return [];
    const date = field(notification, "date");
    return linkTarget(data)?.environmentId === environmentId
      ? [
          {
            identifier,
            orgId: data.orgId,
            topic: data.topic,
            version: data.version ?? 0,
            date: typeof date === "number" ? deliveredMs(date) : undefined,
          },
        ]
      : [];
  });
}

/**
 * Of this host's delivered notifications for `where.orgId`, the ids of those the host settled: its
 * topic at the version shown or a later one. A newer push that overtook the withdrawal stays, and
 * a topic is one company's on one host, so another's is never touched.
 */
export function avalonWithdrawnIds(
  presented: ReadonlyArray<unknown>,
  where: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
  settled: ReadonlyArray<AvalonPushWithdrawn>,
): ReadonlyArray<string> {
  const upTo = new Map<string, number>();
  for (const one of settled) upTo.set(one.topic, Math.max(one.version, upTo.get(one.topic) ?? 0));
  return avalonDeliveredTopics(presented, where.environmentId).flatMap((one) =>
    one.orgId === where.orgId && one.version <= (upTo.get(one.topic) ?? -1) ? [one.identifier] : [],
  );
}

/**
 * What the host's reconcile answer takes off the phone: what it settled, by version, and what it
 * keeps no record of once delivered longer ago than it remembers (`AVALON_PUSH_KEPT_MS`). One it
 * doesn't know that is younger may be another host's sending, so it stays.
 */
export function avalonReconcileRemovals(
  presented: ReadonlyArray<unknown>,
  where: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
  answer: Pick<AvalonPushReconcileResult, "remove" | "unknown">,
  now: number,
): ReadonlyArray<string> {
  const settled = new Set(avalonWithdrawnIds(presented, where, answer.remove));
  const forgotten = new Set<string>(answer.unknown);
  for (const one of avalonDeliveredTopics(presented, where.environmentId))
    if (
      one.orgId === where.orgId &&
      forgotten.has(one.topic) &&
      one.date !== undefined &&
      now - one.date > AVALON_PUSH_KEPT_MS
    )
      settled.add(one.identifier);
  return avalonDeliveredTopics(presented, where.environmentId).flatMap((one) =>
    settled.has(one.identifier) ? [one.identifier] : [],
  );
}

/**
 * Whether a push that just arrived is already settled, so it should not be shown: the host is
 * asked about its own topic (`ask`, the reconcile call; null when it didn't answer in time, which
 * shows it). Another host's push, or one with no topic, is never asked about.
 */
export async function avalonIncomingSettled(
  notification: unknown,
  environmentId: EnvironmentId,
  ask: (input: {
    readonly orgId: AvalonOrgId;
    readonly topics: ReadonlyArray<AvalonPushTopic>;
  }) => Promise<Pick<AvalonPushReconcileResult, "remove" | "unknown"> | null>,
): Promise<boolean> {
  const [one] = avalonDeliveredTopics([notification], environmentId);
  if (one === undefined) return false;
  const answer = await ask({ orgId: one.orgId, topics: [one.topic] });
  if (answer === null) return false;
  const where = { environmentId, orgId: one.orgId };
  return avalonReconcileRemovals([notification], where, answer, one.date ?? 0).length > 0;
}

/**
 * What a host's silent push withdraws, from a background push's task payload (`data.dataString`
 * is the push's `body`): its host and company, and the settled topics with their versions. Null
 * for anything else.
 */
export function avalonWithdrawal(payload: unknown): {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly withdraw: ReadonlyArray<AvalonPushWithdrawn>;
  /** iOS: the badge to set, which Apple's background push can't carry in `aps`. */
  readonly badge: number | undefined;
} | null {
  const data = pushData(field(field(payload, "data"), "dataString"))?.data;
  if (data === undefined) return null;
  const withdraw = data.withdraw ?? [];
  if (withdraw.length === 0 && data.badge === undefined) return null;
  const target = linkTarget(data);
  return target === null
    ? null
    : {
        environmentId: EnvironmentId.make(target.environmentId),
        orgId: data.orgId,
        withdraw,
        badge: data.badge,
      };
}

/** An Avalon push with nothing to show: a withdrawal or a read's badge. It is never drawn. */
export function avalonIsSilentPush(notification: unknown): boolean {
  const content = field(field(notification, "request"), "content");
  const said = (key: string) => {
    const value = field(content, key);
    return typeof value === "string" && value.trim() !== "";
  };
  return pushData(field(content, "data")) !== null && !said("title") && !said("body");
}

/**
 * The chat a read on another device left with nothing unread, from a background push's task
 * payload (`data.dataString` is the push's `body`). Null for anything else.
 */
export function avalonClearedChat(
  payload: unknown,
): { readonly environmentId: EnvironmentId; readonly chatId: AvalonChatId } | null {
  const data = pushData(field(field(payload, "data"), "dataString"))?.data;
  if (data?.cleared !== true || data.chatId === undefined) return null;
  const target = linkTarget(data);
  return target === null
    ? null
    : { environmentId: EnvironmentId.make(target.environmentId), chatId: data.chatId };
}

export type AvalonActionDelivery = "drop" | "wait" | "post";

/** What to do with a pending notification button tap, given the current Avalon host. */
export function avalonActionDelivery(input: {
  /** Null until this phone knows its Avalon host. */
  readonly hostEnvironmentId: EnvironmentId | null;
  readonly targetEnvironmentId: EnvironmentId;
  readonly connected: boolean;
  readonly inFlight: boolean;
}): AvalonActionDelivery {
  if (input.hostEnvironmentId === null) return "wait";
  // Any host holding this phone's token can send a push; only the Avalon host's own buttons act.
  if (input.hostEnvironmentId !== input.targetEnvironmentId) return "drop";
  return input.inFlight || !input.connected ? "wait" : "post";
}
