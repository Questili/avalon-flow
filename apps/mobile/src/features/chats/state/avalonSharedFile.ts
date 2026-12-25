import { avalonBillFileRefusal } from "@t3tools/client-runtime/avalon/avalonBills";

import type { SharePayload } from "expo-sharing";
import { msg } from "gt-react-native";

import { isShareFileUriUnderOwnedRoots } from "../../sharing/incoming-share-model";

export const AVALON_SHARED_FILE = {
  title: msg("Shared file"),
  save: msg("Save to Files"),
  saveTo: (folder: string) => msg`Save to ${{ folder }}`,
  scanBills: msg("Scan bills"),
};

/** A file another app handed to Avalon: the system's copy on iOS, a content URI on Android. */
export type AvalonSharedFile = {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
};

/**
 * Where a shared file can go, offered on its landing: Files and a chat take any file, and the
 * bills screen, with the file already picked there, the ones it can read.
 */
export type AvalonSharedFileOffer = "files" | "chat" | "AvalonBillsAdd";

export type AvalonSharedFileLanding = {
  readonly offers: ReadonlyArray<AvalonSharedFileOffer>;
  readonly file: AvalonSharedFile;
};

/**
 * The system's own copy of a file opened in the app on iOS: inside this app's Inbox
 * (`Documents/Inbox`, `tmp/<bundle>-Inbox`) once decoded, with no `..` climbing out. Only these
 * are ever deleted.
 */
export const avalonSharedFileSystemCopy = (uri: string, inboxes: ReadonlyArray<string>) =>
  isShareFileUriUnderOwnedRoots(uri, inboxes);

/**
 * Whether a file handed to the app came the way the system hands one: a content URI on Android,
 * the system's copy in the Inbox on iOS. Anything else, a path into the app's own files included,
 * is not taken.
 */
export function avalonSharedFileFromSystem(
  uri: string,
  place: { readonly os: string; readonly inboxes: ReadonlyArray<string> },
): boolean {
  if (place.os === "android") return /^content:/i.test(uri);
  return place.os === "ios" && avalonSharedFileSystemCopy(uri, place.inboxes);
}

const SPREADSHEET = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const TYPE_OF_EXTENSION: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  csv: "text/csv",
  xlsx: SPREADSHEET,
};

const lastSegment = (uri: string) => {
  const segment = uri.split(/[?#]/, 1)[0]?.split("/").pop() ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * What a file shared into Avalon is offered: Save to Files and Send to a chat for any file,
 * and Bills for photos and PDFs. Null for a link that isn't a file, which
 * the app's own linking handles.
 */
export function avalonSharedFileLanding(shared: {
  readonly uri: string;
  readonly name?: string | null;
  readonly mimeType?: string | null;
}): AvalonSharedFileLanding | null {
  if (!/^(file|content):/i.test(shared.uri)) return null;
  const name = (shared.name?.trim() || lastSegment(shared.uri).trim() || "file").slice(0, 200);
  const extension = name.includes(".") ? (name.split(".").pop()?.toLowerCase() ?? "") : "";
  const given = shared.mimeType?.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  const mimeType =
    given !== "" && given !== "application/octet-stream" && !given.endsWith("/*")
      ? given
      : (TYPE_OF_EXTENSION[extension] ?? "application/octet-stream");
  const file = { uri: shared.uri, name, mimeType };
  return { offers: avalonSharedOffers([file], { save: true, post: true, scan: true }), file };
}

export type AvalonSharedBatch = {
  readonly id: string;
  readonly files: ReadonlyArray<AvalonSharedFile>;
};

/** Android can mix a caption, links and files in one SEND_MULTIPLE. */
export function avalonSharedPayloadLanding(
  payloads: ReadonlyArray<Pick<SharePayload, "value" | "shareType" | "mimeType" | "originalName">>,
): ReadonlyArray<AvalonSharedFile> | "notFile" | null {
  if (payloads.length === 0) return null;
  const files = payloads.flatMap((payload) => {
    if (
      payload.shareType === "text" ||
      payload.shareType === "url" ||
      !avalonSharedFileFromSystem(payload.value, { os: "android", inboxes: [] })
    )
      return [];
    const landing = avalonSharedFileLanding({
      uri: payload.value,
      name: payload.originalName,
      mimeType: payload.mimeType,
    });
    return landing === null ? [] : [landing.file];
  });
  return files.length === 0 ? "notFile" : files;
}

export function avalonSharedOffers(
  files: ReadonlyArray<AvalonSharedFile>,
  access: { readonly save: boolean; readonly post: boolean; readonly scan: boolean },
): ReadonlyArray<AvalonSharedFileOffer> {
  const offers: AvalonSharedFileOffer[] = [];
  if (files.length === 0) return offers;
  if (access.save) offers.push("files");
  if (access.post) offers.push("chat");
  if (access.scan && files.every((file) => avalonBillFileRefusal(file) === null))
    offers.push("AvalonBillsAdd");
  return offers;
}

/** Expo has one native slot. An earlier screen must not clear a newer share. */
export function avalonSharedBatchMatches(
  batch: AvalonSharedBatch,
  current: ReturnType<typeof avalonSharedPayloadLanding>,
): boolean {
  return (
    current !== null &&
    current !== "notFile" &&
    batch.files.length === current.length &&
    batch.files.every(({ uri, name, mimeType }, i) => {
      const file = current[i];
      return file?.uri === uri && file.name === name && file.mimeType === mimeType;
    })
  );
}

/** Only an accepted destination or explicit discard releases the incoming originals. */
export function avalonSharedFileHold(
  batch: AvalonSharedBatch,
  release: (batch: AvalonSharedBatch) => void,
) {
  let settled = false;
  let saving = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    release(batch);
  };
  return {
    busy: () => saving,
    discard: finish,
    saved: finish,
    async save(write: () => Promise<boolean>) {
      if (settled || saving) return false;
      saving = true;
      try {
        if (!(await write())) return false;
        finish();
        return true;
      } finally {
        saving = false;
      }
    },
  };
}

/** Copy in order and roll back only temporary drafts if one file couldn't be read. */
export async function avalonSharedCopies<File extends AvalonSharedFile, T>(
  files: ReadonlyArray<File>,
  copy: (file: File) => Promise<T>,
  remove: (draft: T) => Promise<void>,
) {
  const drafts: T[] = [];
  try {
    for (const file of files) drafts.push(await copy(file));
    return drafts;
  } catch (error) {
    await Promise.all(drafts.map(remove));
    throw error;
  }
}
