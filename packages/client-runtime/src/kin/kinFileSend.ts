/**
 * Send to chat: a copy of one file from Files waits in a chat's message box, for the person to add
 * words and send. Nothing changes about who may open the original, and nothing is posted here.
 * The bytes are read with the person's own session, so only a file they can open can go; the host
 * checks the chat when they press Send, as it does for a file they picked.
 */

import { kinNoticesOnlyChat, type KinFileItem, type KinOrgId } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { clampFileAttachmentUploadBytes } from "../state/attachments.ts";
import { KIN_FILES_MAX_BYTES, kinFileSize } from "./kinFiles.ts";
import type { KinInboxView } from "./kinInboxModel.ts";
import { kinPinnableChats } from "./kinPins.ts";
import type { KinDirectory } from "./kinScreenState.ts";

export const KIN_FILE_SEND = {
  action: msg("Send to chat"),
  title: msg("Send to a chat"),
  detail: msg("It waits in the chat's message box. Nothing is sent until you press Send."),
  sendCopy: msg("Send a copy"),
  back: msg({ context: "button, returns to the list of chats" })`Back`,
  noChats: msg("No chats you can send to."),
  loadingChats: msg("Loading chats…"),
  gone: msg("This file can't be sent to a chat."),
};

/** The most one file in a chat message may be, as the chat's own picker allows. */
export const KIN_FILE_SEND_MAX_BYTES = clampFileAttachmentUploadBytes(KIN_FILES_MAX_BYTES);

/** Offered on a file: never a folder, a doc (its sight is the doc's) or something in Trash. */
export const kinFileSendable = (item: Pick<KinFileItem, "kind" | "doc" | "trashed">): boolean =>
  item.kind === "file" && item.doc === undefined && item.trashed === undefined;

/** Said before leaving Files when a chat can't take the file; null when it can. */
export function kinFileSendTooLarge(
  file: { readonly name: string; readonly bytes?: number | undefined },
  resolve: M = mFallback,
): string | null {
  if (file.bytes === undefined || file.bytes <= KIN_FILE_SEND_MAX_BYTES) return null;
  return resolve(
    msg`${{ name: file.name }} is larger than ${{ max: kinFileSize(KIN_FILE_SEND_MAX_BYTES, resolve) }}, the most a chat takes, so it wasn't added.`,
  );
}

/** The one line asked before an owners-only file goes to a chat; null when nobody new gains it. */
function kinFileSendConfirm(
  item: Pick<KinFileItem, "audience">,
  chat: string,
  resolve: M = mFallback,
): string | null {
  if (item.audience !== "owners") return null;
  return resolve(
    msg`Only owners can open this file. Sending it gives the people in ${{ chat }} a copy.`,
  );
}

/** The chats this person can post in, in chat-list order, as Pin to a chat lists them. */
export const kinFileSendChats = (input: {
  readonly orgId: KinOrgId;
  readonly inbox: KinInboxView;
  readonly directory: KinDirectory;
}) => kinPinnableChats(input).filter((chat) => !kinNoticesOnlyChat(chat));

export type KinFileSendRead<Body> =
  | {
      readonly _tag: "read";
      readonly name: string;
      readonly mimeType: string;
      readonly bytes: number;
      readonly body: Body;
    }
  | { readonly _tag: "refused"; readonly message: string };

export type KinFileSendOutcome =
  | { readonly _tag: "staged" }
  | { readonly _tag: "confirm"; readonly line: string }
  | { readonly _tag: "refused"; readonly message: string };

/**
 * One Send to chat: says why not when the chat can't take it, asks first for an owners-only file
 * (`confirmed` is the person's yes), then reads the newest bytes and stages them, once.
 */
export async function kinFileSendToChat<Body>(input: {
  readonly item: Pick<KinFileItem, "kind" | "doc" | "trashed" | "audience" | "name" | "bytes">;
  readonly chat: string;
  readonly confirmed: boolean;
  /** The file's newest bytes, read with this person's own session; their refusal otherwise. */
  readonly read: () => Promise<KinFileSendRead<Body>>;
  /** Puts the copy in the chat's box; never sends it. */
  readonly stage: (file: Extract<KinFileSendRead<Body>, { _tag: "read" }>) => void | Promise<void>;
  readonly resolve?: M;
}): Promise<KinFileSendOutcome> {
  const resolve = input.resolve ?? mFallback;
  const { item } = input;
  if (!kinFileSendable(item)) return { _tag: "refused", message: resolve(KIN_FILE_SEND.gone) };
  const before = kinFileSendTooLarge(item, resolve);
  if (before !== null) return { _tag: "refused", message: before };
  const line = input.confirmed ? null : kinFileSendConfirm(item, input.chat, resolve);
  if (line !== null) return { _tag: "confirm", line };
  const read = await input.read();
  if (read._tag === "refused") return read;
  // It may have grown since the list was read.
  const after = kinFileSendTooLarge(read, resolve);
  if (after !== null) return { _tag: "refused", message: after };
  await input.stage(read);
  return { _tag: "staged" };
}
