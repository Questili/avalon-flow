import {
  AVALON_CHOICE_CARD_ACTION,
  AvalonChatError,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts/avalonChat";
import { avalonDeferralItemIdFromWidgetId } from "@t3tools/contracts/avalonLead";
import {
  AVALON_PUSH_KEPT_MS,
  AvalonPushCategory,
  AvalonPushData,
  AvalonPushLanding,
  type AvalonPushTopic,
  type AvalonPushReconcileResult,
  type AvalonPushWithdrawn,
} from "@t3tools/contracts/avalonPush";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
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
  /** Opened in order: the chat or bell, then what the push is about over it, so Back lands there. */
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

type LinkTarget = {
  readonly environmentId: string;
  readonly path: string;
} & (
  | { readonly kind: "chat"; readonly chatId: string }
  | { readonly kind: "engine"; readonly space: string }
  | { readonly kind: "engineRecord"; readonly space: string; readonly record: string }
  | { readonly kind: "engineDraft"; readonly draft: string }
  | { readonly kind: "bell" | "waiting" | "spaces" }
);

/** The host an Avalon link names, whatever page it is for; null when it isn't this push's company. */
function linkHost(data: AvalonPushData): string | null {
  const [root, app, environmentId, orgId, kind] = data.deepLink.split("/");
  if (root !== "" || app !== "kin" || !kind) return null;
  if (decodeSegment(orgId ?? "") !== data.orgId) return null;
  return decodeSegment(environmentId ?? "");
}

/** The host and company always come from a checked, supported deep link. */
function linkTarget(data: AvalonPushData): LinkTarget | null {
  const environmentId = linkHost(data);
  if (environmentId === null) return null;
  const { orgId } = data;
  const parts = data.deepLink.split("/");
  const [kind, id] = parts.slice(4).map(decodeSegment);
  const path = (...rest: string[]) => avalonPath(environmentId, orgId, ...rest);
  if (parts.length === 5 && (kind === "waiting" || kind === "bell"))
    return { environmentId, path: path(kind), kind };
  // A push shown before its page moved to Spaces.
  if (kind === "work" || kind === "projects") {
    if (parts.length === 5) return { environmentId, path: path("spaces"), kind: "spaces" };
    return parts.length === 6 && id
      ? { environmentId, path: path("records", id), kind: "spaces" }
      : null;
  }
  if (!id) return null;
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
  return null;
}

/** Where what the bell told of is opened. App settings aren't a company's page, so the bell stays. */
function bellPage(
  root: (...rest: string[]) => string,
  to: NonNullable<Extract<AvalonPushLanding, { readonly _tag: "bell" }>["to"]>,
): string | null {
  const page = (...rest: string[]) => (rest.every(validSegment) ? root(...rest) : null);
  switch (to._tag) {
    case "chat":
      return page("chats", to.chatId);
    case "person":
      return page("people", to.personId);
    case "device":
      return page("people", to.personId, "devices");
    case "space":
      return page("engine", to.space);
    case "record":
      return to.space !== undefined
        ? page("engine", to.space, "records", to.key)
        : page(to.kind === "doc" ? "docs" : "records", to.key);
    case "file":
      return to.folder === true ? null : page("files", to.id);
    case "settings":
      return null;
  }
}

/** A recap can retain its newest subject even though it opens at the first unread message. */
function landing(read: NonNullable<ReturnType<typeof pushData>>, target: LinkTarget) {
  const { data, subject } = read;
  const { environmentId, path } = target;
  const route = (paths: string[], canAct = false) => ({ paths, canAct });
  const root = (...rest: string[]) => avalonPath(environmentId, data.orgId, ...rest);
  const fallback =
    target.kind === "engineRecord"
      ? data.chatId !== undefined && validSegment(data.chatId)
        ? [root("chats", data.chatId), path]
        : [root("engine", target.space), path]
      : [path];
  const chatId = target.kind === "chat" ? target.chatId : data.chatId;
  const anchor = (chat: string, message?: string | null) => {
    if ((chatId !== undefined && chatId !== chat) || !validSegment(chat)) return null;
    if (message != null && !validSegment(message)) return null;
    return root("chats", chat) + (message ? `?message=${encodeURIComponent(message)}` : "");
  };
  const to = read.landing === undefined ? null : Option.getOrNull(decodeLanding(read.landing));
  if (target.kind === "bell") {
    const page = to?._tag === "bell" && to.to !== undefined ? bellPage(root, to.to) : null;
    return route(page === null ? [path] : [path, page]);
  }
  const legacy =
    target.kind === "chat" && data.chatId !== undefined
      ? avalonNotificationDestination({ chatId: data.chatId, subject })
      : null;
  // A recap or a future destination can still open but must not answer a different card.
  const card =
    legacy?._tag === "chat" &&
    (subject === undefined ||
      (legacy.messageId !== null && (to?._tag !== "chat" || to.messageId === legacy.messageId)));
  if (to?._tag === "chat") {
    const source = anchor(to.chatId, to.messageId);
    return source === null ? route(fallback) : route([source], card);
  }

  if (legacy?._tag !== "chat") return route(fallback);
  const source = anchor(legacy.chatId, legacy.messageId);
  return route([source ?? path], source !== null && read.landing === undefined && card);
}

/** The host of a delivered Avalon Flow notification, including non-chat and topical alerts. */
export function avalonNotificationEnvironmentId(notification: unknown): string | undefined {
  const content = field(field(notification, "request"), "content");
  const data = pushData(field(content, "data"))?.data;
  return data === undefined ? undefined : (linkHost(data) ?? undefined);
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
export function avalonNotificationRoute(
  response: unknown,
  stale = false,
): AvalonNotificationRoute | null {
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
  const date = field(field(response, "notification"), "date");
  // A topic's version survives redelivery under a different native id. Older hosts have only
  // the OS collapse id and date; keep their action ids stable across an app upgrade.
  const versioned = data.topic !== undefined && data.version !== undefined;
  const delivery = versioned
    ? JSON.stringify([target.environmentId, data.orgId, data.topic, data.version])
    : typeof date === "number"
      ? `${notificationId}:${date}`
      : notificationId;
  const pressed = typeof actionIdentifier === "string" ? actionIdentifier : "";
  const category = field(content, "categoryIdentifier");
  const actions: ReadonlyArray<AvalonNotificationAction> = isCategory(category)
    ? AVALON_NOTIFICATION_CATEGORIES[category]
    : [];
  const action =
    pressed === AVALON_DEFAULT_ACTION_IDENTIFIER
      ? undefined
      : actions.find((candidate) => candidate.identifier === pressed);
  const identity = {
    // A pruned topic can start again at version one. Scope local taps to the delivery,
    // but keep the server action id stable for retries and redelivery.
    responseKey:
      versioned && typeof date === "number"
        ? JSON.stringify([delivery, date, pressed])
        : `${delivery}\u0000${pressed}`,
    environmentId: EnvironmentId.make(target.environmentId),
  };
  if (stale) {
    const chatId = target.kind === "chat" ? target.chatId : data.chatId;
    const fallback =
      target.kind !== "bell" && chatId && validSegment(chatId)
        ? avalonPath(target.environmentId, data.orgId, "chats", chatId)
        : avalonPath(target.environmentId, data.orgId, "bell");
    return {
      ...identity,
      paths: [fallback],
      act: null,
      chatId: null,
    };
  }
  const { paths, canAct } = landing(read, target);
  const act = canAct && action !== undefined ? buttonAct(data, action, delivery) : null;
  return {
    ...identity,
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
  settled: (chatId: AvalonChatId, orgId: AvalonOrgId) => boolean,
): ReadonlyArray<string> {
  return presented.flatMap((notification) => {
    const request = field(notification, "request");
    const identifier = field(request, "identifier");
    const data = pushData(field(field(request, "content"), "data"))?.data;
    if (typeof identifier !== "string" || data?.chatId === undefined) return [];
    if (data.topic !== undefined) return [];
    const target = linkTarget(data);
    return target?.environmentId === environmentId && settled(data.chatId, data.orgId)
      ? [identifier]
      : [];
  });
}

// expo-notifications gives iOS's delivery date in seconds and Android's in milliseconds.
const deliveredMs = (date: number) => (date < 1e11 ? date * 1000 : date);

/** iOS can apply an alert's badge without starting JS. Its version is still in the tray. */
export function avalonTrayBadgeVersion(
  presented: ReadonlyArray<unknown>,
  scope: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
) {
  let latest = -1;
  for (const notification of presented) {
    const content = field(field(notification, "request"), "content");
    const data = pushData(field(content, "data"))?.data;
    if (
      data?.badgeVersion !== undefined &&
      data.orgId === scope.orgId &&
      linkHost(data) === scope.environmentId
    )
      latest = Math.max(latest, data.badgeVersion);
  }
  return latest;
}

/** This host's delivered notifications that name what they are about, by org. */
export function avalonDeliveredTopics(
  presented: ReadonlyArray<unknown>,
  environmentId: EnvironmentId,
): ReadonlyArray<{
  readonly identifier: string;
  readonly orgId: AvalonOrgId;
  readonly topic: AvalonPushTopic;
  readonly version: number | undefined;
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
            version: data.version,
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
  if (settled.length === 0) return [];
  return avalonReconcileRemovals(presented, where, { remove: settled, unknown: [] }, 0);
}

type TopicAnswer = Pick<AvalonPushReconcileResult, "remove" | "unknown" | "current">;

/** A withdrawal covers its own version; a replacement only covers strictly older versions.
 * Unversioned legacy deliveries can be withdrawn, but a live topic alone cannot date them. */
export function avalonReconcileRemovals(
  presented: ReadonlyArray<unknown>,
  where: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
  answer: TopicAnswer,
  now: number,
): ReadonlyArray<string> {
  const upTo = new Map<string, number>();
  for (const one of answer.remove)
    upTo.set(one.topic, Math.max(one.version, upTo.get(one.topic) ?? 0));
  const live = new Map(answer.current?.map(({ topic, version }) => [topic, version]));
  const forgotten = new Set(answer.unknown);
  return avalonDeliveredTopics(presented, where.environmentId).flatMap((one) => {
    if (one.orgId !== where.orgId) return [];
    const { topic, version, date } = one;
    const withdrawn = (version ?? 0) <= (upTo.get(topic) ?? -1);
    const superseded = version !== undefined && version < (live.get(topic) ?? 0);
    const expired = forgotten.has(topic) && date !== undefined && now - date > AVALON_PUSH_KEPT_MS;
    return withdrawn || superseded || expired ? [one.identifier] : [];
  });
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
  }) => Promise<TopicAnswer | null>,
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
  readonly badgeVersion: number | undefined;
} | null {
  const data = pushData(field(field(payload, "data"), "dataString"))?.data;
  if (data === undefined) return null;
  const withdraw = data.withdraw ?? [];
  if (withdraw.length === 0 && data.badge === undefined) return null;
  const environmentId = linkHost(data);
  return environmentId === null
    ? null
    : {
        environmentId: EnvironmentId.make(environmentId),
        orgId: data.orgId,
        withdraw,
        badge: data.badge,
        badgeVersion: data.badgeVersion,
      };
}

let focusedChat: string | null = null;

/** Installed only while the chat is focused in the foreground. */
export function watchAvalonChat(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const path = [environmentId, orgId, chatId].every(validSegment)
    ? avalonPath(environmentId, orgId, "chats", chatId)
    : null;
  focusedChat = path;
  return () => {
    if (focusedChat === path) focusedChat = null;
  };
}

export function avalonSuppressLocally(notification: unknown, path: string | null = null) {
  if (avalonIsSilentPush(notification)) return true;
  const visible = focusedChat ?? path;
  if (!visible?.startsWith("/kin/")) return false;
  const data = pushData(field(field(field(notification, "request"), "content"), "data"))?.data;
  const target = data && linkTarget(data);
  return target?.kind === "chat" && target.path === visible.split("?")[0];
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
export function avalonClearedChat(payload: unknown): {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
} | null {
  const data = pushData(field(field(payload, "data"), "dataString"))?.data;
  if (data?.cleared !== true || data.chatId === undefined) return null;
  const target = linkTarget(data);
  return target === null
    ? null
    : {
        environmentId: EnvironmentId.make(target.environmentId),
        orgId: data.orgId,
        chatId: data.chatId,
      };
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
