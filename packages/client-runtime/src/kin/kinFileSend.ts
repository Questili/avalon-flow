/**
 * Send to chat: a copy of one file from Files waits in a chat's message box, for the person to add
 * words and send. Nothing changes about who may open the original, and nothing is posted here.
 * The bytes are read with the person's own session, so only a file they can open can go; the host
 * checks the chat when they press Send, as it does for a file they picked.
 */

import { kinNoticesOnlyChat, type KinFileItem, type KinOrgId } from "@t3tools/contracts";
import { mFallback, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import { clampFileAttachmentUploadBytes } from "../state/attachments.ts";
import { KIN_FILES_MAX_BYTES, kinFileSize } from "./kinFiles.ts";
import type { KinInboxView } from "./kinInboxModel.ts";
import { kinPinnableChats } from "./kinPins.ts";
import type { KinDirectory } from "./kinScreenState.ts";
import { kinTaskChatReadOnly } from "./kinTaskDiscuss.ts";

export const KIN_FILE_SEND = {
  action: msg("Send to chat"),
  title: msg("Send to a chat"),
  detail: msg(
    "People in the chat you pick get a copy. It waits in the message box until you press Send.",
  ),
  sendCopy: msg("Send a copy"),
  back: msg({ context: "button, returns to the list of chats" })`Back`,
  noChats: msg("No chats you can send to."),
  loadingChats: msg("Loading chats…"),
  loadFailed: msg("Couldn't load your chats"),
  gone: msg("This file can't be sent to a chat."),
  full: msg(
    "That chat's message already holds as many files as it can. Send or remove some first.",
  ),
};

/** Used only while the host's own limit isn't known yet; the box then can't attach at all. */
const KIN_FILE_SEND_DEFAULT_MAX_BYTES = clampFileAttachmentUploadBytes(KIN_FILES_MAX_BYTES);

/**
 * The most one file may be, from the host's advertised upload limit, exactly as the chat's message
 * box reads it (`fileAttachments.maxUploadBytes`, clamped to what a chat message carries).
 */
export const kinFileSendMaxBytes = (advertised: number | undefined): number =>
  advertised === undefined
    ? KIN_FILE_SEND_DEFAULT_MAX_BYTES
    : clampFileAttachmentUploadBytes(advertised);

/** Offered on a file: never a folder, a doc (its sight is the doc's) or something in Trash. */
export const kinFileSendable = (item: Pick<KinFileItem, "kind" | "doc" | "trashed">): boolean =>
  item.kind === "file" && item.doc === undefined && item.trashed === undefined;

/** Said before leaving Files when a chat can't take the file; null when it can. */
export function kinFileSendTooLarge(
  file: { readonly name: string; readonly bytes?: number | undefined },
  maxBytes: number,
  resolve: M = mFallback,
): string | null {
  if (file.bytes === undefined || file.bytes <= maxBytes) return null;
  return resolve(
    msg`${{ name: file.name }} is larger than ${{ max: kinFileSize(maxBytes, resolve) }}, the most a chat takes, so it wasn't added.`,
  );
}

/**
 * The one line asked before the copy goes: how many people in the chat can't open the original,
 * from the host's `kin.files.reach`. Without that answer (an older host, or the read failed), an
 * owners-only file still asks. Null when nobody there gains anything.
 */
function kinFileSendConfirm(
  item: Pick<KinFileItem, "audience">,
  chat: string,
  cannotOpen: number | null,
  resolve: M,
): string | null {
  if (cannotOpen === null)
    return item.audience === "owners"
      ? resolve(
          msg`Only owners can open this file. Sending it gives the people in ${{ chat }} a copy.`,
        )
      : null;
  if (cannotOpen === 0) return null;
  const count = cannotOpen;
  return resolve(
    msg`${plural({ count }, { one: part`${{ count }} person in ${{ chat }} can't open this file.`, other: part`${{ count }} people in ${{ chat }} can't open this file.` })} Sending it gives them a copy.`,
  );
}

/**
 * The chats this person can post in, in chat-list order: Pin to a chat's list, less Kin's
 * notices-only chat and a dropped task's discussion, which the host keeps read-only.
 */
export function kinFileSendChats(input: {
  readonly orgId: KinOrgId;
  readonly inbox: KinInboxView;
  readonly directory: KinDirectory;
}) {
  const dropped = new Set(
    input.inbox.rows.flatMap((row) =>
      kinTaskChatReadOnly(row.chat.task) ? [row.chat.chatId] : [],
    ),
  );
  return kinPinnableChats(input).filter(
    (chat) => !kinNoticesOnlyChat(chat) && !dropped.has(chat.chatId),
  );
}

type Refused = { readonly _tag: "refused"; readonly message: string };

/** What the host says of the file now, before any bytes move. */
export type KinFileSendOpened = {
  readonly _tag: "open";
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: number;
};

export type KinFileSendOutcome =
  | { readonly _tag: "staged" }
  | {
      readonly _tag: "confirm";
      readonly line: string;
      /** How many people couldn't open the file when asked, or null for the older-host fallback. */
      readonly cannotOpen: number | null;
    }
  | Refused;

/**
 * One Send to chat: refuses when the chat can't take it; asks when people can't open the original
 * (re-asking on confirm only if more people now lack access); reads current metadata and refuses
 * past the limit; only then fetches bytes and stages them. Anything refused stages nothing.
 */
export async function kinFileSendToChat<Opened extends KinFileSendOpened, Body>(input: {
  readonly item: Pick<KinFileItem, "kind" | "doc" | "trashed" | "audience" | "name" | "bytes">;
  readonly chat: string;
  readonly confirmed: boolean;
  /** The `cannotOpen` count from the confirm question being answered, so confirm detects growth. */
  readonly confirmedCannotOpen?: number | null;
  /** What the chat's message box takes (`kinFileSendMaxBytes`). */
  readonly maxBytes: number;
  /** How many people in the chat can't open the file; null when the host can't say. */
  readonly reach: () => Promise<number | null>;
  /** The host's answer for the file now, read with this person's own session. */
  readonly open: () => Promise<Opened | Refused>;
  /** Its bytes, once they are known to fit. */
  readonly fetch: (
    opened: Opened,
  ) => Promise<{ readonly _tag: "read"; readonly body: Body } | Refused>;
  /** Puts the copy in the chat's box, never sending it; what to say when the box won't take it. */
  readonly stage: (opened: Opened, body: Body) => Promise<string | null> | string | null;
  readonly resolve?: M;
}): Promise<KinFileSendOutcome> {
  const resolve = input.resolve ?? mFallback;
  const { item, maxBytes } = input;
  if (!kinFileSendable(item)) return { _tag: "refused", message: resolve(KIN_FILE_SEND.gone) };
  const listed = kinFileSendTooLarge(item, maxBytes, resolve);
  if (listed !== null) return { _tag: "refused", message: listed };
  if (!input.confirmed) {
    const cannotOpen = await input.reach().catch(() => null);
    const line = kinFileSendConfirm(item, input.chat, cannotOpen, resolve);
    if (line !== null) return { _tag: "confirm", line, cannotOpen };
  } else if (typeof input.confirmedCannotOpen === "number") {
    const cannotOpen = await input.reach().catch(() => null);
    if (cannotOpen !== null && cannotOpen > input.confirmedCannotOpen) {
      const line = kinFileSendConfirm(item, input.chat, cannotOpen, resolve);
      if (line !== null) return { _tag: "confirm", line, cannotOpen };
    }
  }
  const opened = await input.open();
  if (opened._tag === "refused") return opened;
  const now = kinFileSendTooLarge(opened, maxBytes, resolve);
  if (now !== null) return { _tag: "refused", message: now };
  const read = await input.fetch(opened);
  if (read._tag === "refused") return read;
  const refused = await input.stage(opened, read.body);
  return refused === null ? { _tag: "staged" } : { _tag: "refused", message: refused };
}
