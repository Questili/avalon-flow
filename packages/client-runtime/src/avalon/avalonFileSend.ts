/**
 * Send to chat: a copy of one file from Files waits in a chat's message box, for the person to add
 * words and send. Nothing changes about who may open the original, and nothing is posted here.
 * The bytes are read with the person's own session, so only a file they can open can go; the host
 * checks the chat when they press Send, as it does for a file they picked.
 */

import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { avalonNoticesOnlyChat } from "@t3tools/contracts/avalonHostCare";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import { clampFileAttachmentUploadBytes } from "../state/attachments.ts";
import { AVALON_FILES_MAX_BYTES, avalonFileSize } from "./avalonFiles.ts";
import type { AvalonInboxView } from "./avalonInboxModel.ts";
import { avalonPinnableChats } from "./avalonPins.ts";
import type { AvalonDirectory } from "./avalonScreenState.ts";
import { avalonTaskChatReadOnly } from "./avalonTaskDiscuss.ts";

export const AVALON_FILE_SEND = {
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
  failed: msg("Couldn't put the file in that chat."),
  full: msg(
    "That chat's message already holds as many files as it can. Send or remove some first.",
  ),
};

/** Used only while the host's own limit isn't known yet; the box then can't attach at all. */
const AVALON_FILE_SEND_DEFAULT_MAX_BYTES = clampFileAttachmentUploadBytes(AVALON_FILES_MAX_BYTES);

/**
 * The most one file may be, from the host's advertised upload limit, exactly as the chat's message
 * box reads it (`fileAttachments.maxUploadBytes`, clamped to what a chat message carries).
 */
export const avalonFileSendMaxBytes = (advertised: number | undefined): number =>
  advertised === undefined
    ? AVALON_FILE_SEND_DEFAULT_MAX_BYTES
    : clampFileAttachmentUploadBytes(advertised);

/** Offered on a file: never a folder, a doc (its sight is the doc's) or something in Trash. */
export const avalonFileSendable = (
  item: Pick<AvalonFileItem, "kind" | "doc" | "trashed">,
): boolean => item.kind === "file" && item.doc === undefined && item.trashed === undefined;

/** Said before leaving Files when a chat can't take the file; null when it can. */
export function avalonFileSendTooLarge(
  file: { readonly name: string; readonly bytes?: number | undefined },
  maxBytes: number,
  resolve: M = mSource,
): string | null {
  if (file.bytes === undefined || file.bytes <= maxBytes) return null;
  return resolve(
    msg`${{ name: file.name }} is larger than ${{ max: avalonFileSize(maxBytes, resolve) }}, the most a chat takes, so it wasn't added.`,
  );
}

/**
 * The one line asked before the copy goes: how many people in the chat can't open the original,
 * from the host's `avalon.files.reach`. Without that answer (an older host, or the read failed), an
 * owners-only file still asks. Null when nobody there gains anything.
 */
function avalonFileSendConfirm(
  item: Pick<AvalonFileItem, "audience">,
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
 * The chats this person can post in, in chat-list order: Pin to a chat's list, less Avalon's
 * notices-only chat and a dropped task's discussion, which the host keeps read-only.
 */
export function avalonFileSendChats(input: {
  readonly orgId: AvalonOrgId;
  readonly inbox: AvalonInboxView;
  readonly directory: AvalonDirectory;
}) {
  const dropped = new Set(
    input.inbox.rows.flatMap((row) =>
      avalonTaskChatReadOnly(row.chat.task) ? [row.chat.chatId] : [],
    ),
  );
  return avalonPinnableChats(input).filter(
    (chat) => !avalonNoticesOnlyChat(chat) && !dropped.has(chat.chatId),
  );
}

type Refused = { readonly _tag: "refused"; readonly message: string };

/** What the host says of the file now, before any bytes move. */
export type AvalonFileSendOpened = {
  readonly _tag: "open";
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: number;
};

export type AvalonFileSendOutcome =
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
export async function avalonFileSendToChat<Opened extends AvalonFileSendOpened, Body>(input: {
  readonly item: Pick<AvalonFileItem, "kind" | "doc" | "trashed" | "audience" | "name" | "bytes">;
  readonly chat: string;
  readonly confirmed: boolean;
  /** The `cannotOpen` count from the confirm question being answered, so confirm detects growth. */
  readonly confirmedCannotOpen?: number | null;
  /** What the chat's message box takes (`avalonFileSendMaxBytes`). */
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
}): Promise<AvalonFileSendOutcome> {
  const resolve = input.resolve ?? mSource;
  const { item, maxBytes } = input;
  if (!avalonFileSendable(item))
    return { _tag: "refused", message: resolve(AVALON_FILE_SEND.gone) };
  const listed = avalonFileSendTooLarge(item, maxBytes, resolve);
  if (listed !== null) return { _tag: "refused", message: listed };
  if (!input.confirmed) {
    const cannotOpen = await input.reach().catch(() => null);
    const line = avalonFileSendConfirm(item, input.chat, cannotOpen, resolve);
    if (line !== null) return { _tag: "confirm", line, cannotOpen };
  } else if (typeof input.confirmedCannotOpen === "number") {
    const cannotOpen = await input.reach().catch(() => null);
    if (cannotOpen !== null && cannotOpen > input.confirmedCannotOpen) {
      const line = avalonFileSendConfirm(item, input.chat, cannotOpen, resolve);
      if (line !== null) return { _tag: "confirm", line, cannotOpen };
    }
  }
  const opened = await input.open();
  if (opened._tag === "refused") return opened;
  const now = avalonFileSendTooLarge(opened, maxBytes, resolve);
  if (now !== null) return { _tag: "refused", message: now };
  const read = await input.fetch(opened);
  if (read._tag === "refused") return read;
  const refused = await input.stage(opened, read.body);
  return refused === null ? { _tag: "staged" } : { _tag: "refused", message: refused };
}
