import {
  AuthSessionId,
  KinChatId,
  KinMessageId,
  KinPersonId,
  KinPushLanding,
  KinRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  kinNotificationDestination,
  type KinNotificationDestination,
} from "./kinNotificationDestination.ts";

type LandingRecord = Extract<KinPushLanding, { readonly _tag: "record" }>;
export type KinPushRecordKind = LandingRecord["recordKind"];

/** A message to open at: the notice a push came from, or the one a vanished record falls back to. */
export interface KinPushNotice {
  readonly chatId: KinChatId;
  readonly messageId: KinMessageId;
}

export interface KinPushSetRecord {
  readonly kind: KinPushRecordKind;
  readonly key: KinRecordKey;
  readonly commentIds: ReadonlyArray<string>;
}

/**
 * Where a tap on a notification lands, on the phone and the web alike. A record may name the
 * comments it is about and the notice to show instead if it is gone; a set is "these N", in the
 * server's order, titled as the notice was.
 */
export type KinPushPlace =
  | Exclude<KinNotificationDestination, { readonly _tag: "record" }>
  | {
      readonly _tag: "record";
      readonly chatId: KinChatId | null;
      readonly key: KinRecordKey | string;
      readonly kind: KinPushRecordKind;
      readonly commentIds?: ReadonlyArray<string>;
      readonly fallback?: KinPushNotice | null;
    }
  | {
      readonly _tag: "set";
      readonly title: string;
      readonly records: ReadonlyArray<KinPushSetRecord>;
    }
  | { readonly _tag: "device"; readonly personId: KinPersonId; readonly deviceId: AuthSessionId };

const decodeLanding = Schema.decodeUnknownOption(KinPushLanding);
const decodeNotice = Schema.decodeUnknownOption(
  Schema.Struct({ chatId: KinChatId, messageId: KinMessageId }),
);

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const fromLanding = (landing: KinPushLanding, chatId: KinChatId | null): KinPushPlace => {
  switch (landing._tag) {
    case "chat":
      return { _tag: "chat", chatId: landing.chatId, messageId: landing.messageId ?? null };
    case "notice":
      return { _tag: "chat", chatId: landing.chatId, messageId: landing.messageId };
    case "record":
      return {
        _tag: "record",
        chatId,
        key: landing.key,
        kind: landing.recordKind,
        commentIds: landing.commentIds ?? [],
        fallback: landing.fallback ?? null,
      };
    case "set":
      return {
        _tag: "set",
        title: landing.title,
        records: landing.records.map((one) => ({
          kind: one.recordKind,
          key: one.key,
          commentIds: one.commentIds ?? [],
        })),
      };
    case "device":
      return { _tag: "device", personId: landing.personId, deviceId: landing.deviceId };
  }
};

/**
 * A landing this build can't read whole, read as far as it can: a set keeps the records it knows,
 * and a record of an unknown kind opens its fallback notice. Anything else is nothing, so the
 * caller keeps the subject and link it had before landings.
 */
function partialLanding(raw: unknown): KinPushPlace | null {
  const tag = field(raw, "_tag");
  if (tag === "set") {
    const records = field(raw, "records");
    const title = field(raw, "title");
    if (!Array.isArray(records) || typeof title !== "string") return null;
    // Each record read alone, as a set of one, so one of a later kind drops only itself.
    const known = records.flatMap((one) =>
      Option.toArray(decodeLanding({ _tag: "set", title, records: [one] })).flatMap((alone) =>
        alone._tag === "set" ? alone.records : [],
      ),
    );
    return known.length === 0 ? null : fromLanding({ _tag: "set", title, records: known }, null);
  }
  if (tag === "record") {
    const fallback = Option.getOrNull(decodeNotice(field(raw, "fallback")));
    return fallback === null ? null : { _tag: "chat", ...fallback };
  }
  return null;
}

/**
 * Where a notification opens: its `landing` when this build can read it, else what its chat and
 * `subject` say, as before landings. A landing from a later build never makes it unreadable.
 */
export function kinPushPlace(input: {
  readonly chatId: KinChatId | undefined;
  readonly subject: unknown;
  readonly landing: unknown;
}): KinPushPlace | null {
  if (input.landing !== undefined) {
    const chatId = input.chatId ?? null;
    const place = Option.match(decodeLanding(input.landing), {
      onNone: () => partialLanding(input.landing),
      onSome: (landing) => fromLanding(landing, chatId),
    });
    if (place !== null) return place;
  }
  return kinNotificationDestination(input);
}

/** A set as it rides in a link: its keys and named comments, comma-joined, and its title. */
export type KinTaskSetParams = {
  readonly keys?: string | undefined;
  readonly comments?: string | undefined;
  readonly title?: string | undefined;
};

export interface KinTaskSet {
  readonly title: string;
  readonly keys: ReadonlyArray<KinRecordKey>;
  /** The comments the notice was about, on any of the set's records. */
  readonly commentIds: ReadonlySet<string>;
}

const decodeKey = Schema.decodeUnknownOption(KinRecordKey);

/** The link parameters that open "these N" on the Tasks place; the keys in the notice's order. */
export const kinTaskSetParams = (set: Extract<KinPushPlace, { _tag: "set" }>) => ({
  keys: set.records.map((one) => one.key).join(","),
  comments: set.records.flatMap((one) => one.commentIds).join(","),
  title: set.title,
});

/** "These N" from a link, or null when it names none this build can read. At most 50 keys. */
export function kinTaskSetFromParams(params: KinTaskSetParams): KinTaskSet | null {
  const keys = [
    ...new Set(
      (params.keys ?? "")
        .split(",")
        .flatMap((one) => Option.toArray(decodeKey(one.trim())))
        .slice(0, 50),
    ),
  ];
  if (keys.length === 0) return null;
  const title = params.title?.trim() ?? "";
  return {
    title: title === "" ? KIN_TASK_SET.fallbackTitle(keys.length) : title,
    keys,
    commentIds: new Set(
      (params.comments ?? "")
        .split(",")
        .map((one) => one.trim())
        .filter((one) => one !== ""),
    ),
  };
}

/** The comments to show under one of the set's records: those the notice named, oldest first. */
export const kinTaskSetComments = <C extends { readonly commentId: string }>(
  set: KinTaskSet,
  comments: ReadonlyArray<C> | undefined,
): ReadonlyArray<C> => (comments ?? []).filter((one) => set.commentIds.has(one.commentId));

export const KIN_TASK_SET = {
  fallbackTitle: (count: number) => (count === 1 ? "1 task" : `${count} tasks`),
  showAll: "Show all tasks",
  showAllHint: "Clears this list and shows every task",
  gone: (key: string) => `${key} isn't shared with you any more`,
  failed: (key: string) => `Couldn't load ${key}`,
  loading: (key: string) => `Loading ${key}`,
  /** A comment of files only: the task shows them. */
  moreComments: "Open it to see the files",
};
