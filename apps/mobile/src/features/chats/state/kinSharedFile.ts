import { kinBillFileRefusal } from "@t3tools/client-runtime/kin/kinBills";

import type { SharePayload } from "expo-sharing";
import { msg } from "gt-react-native";

import { isShareFileUriUnderOwnedRoots } from "../../sharing/incoming-share-model";

export const KIN_SHARED_FILE = {
  title: msg("Shared file"),
  save: msg("Save to Files"),
  saveTo: (folder: string) => msg`Save to ${{ folder }}`,
  scanBills: msg("Scan bills"),
  importClients: msg("Import clients"),
};

/** A file another app handed to Kin: the system's copy on iOS, a content URI on Android. */
export type KinSharedFile = {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
};

/**
 * Where a shared file can go, offered on its landing: Files and a chat take any file; the import
 * screen that reads its type, with the file already picked there, is offered beside them.
 */
export type KinSharedFileOffer = "files" | "chat" | "KinBillsAdd" | "KinImport";

export type KinSharedFileLanding = {
  readonly offers: ReadonlyArray<KinSharedFileOffer>;
  readonly file: KinSharedFile;
};

/**
 * The system's own copy of a file opened in the app on iOS: inside this app's Inbox
 * (`Documents/Inbox`, `tmp/<bundle>-Inbox`) once decoded, with no `..` climbing out. Only these
 * are ever deleted.
 */
export const kinSharedFileSystemCopy = (uri: string, inboxes: ReadonlyArray<string>) =>
  isShareFileUriUnderOwnedRoots(uri, inboxes);

/**
 * Whether a file handed to the app came the way the system hands one: a content URI on Android,
 * the system's copy in the Inbox on iOS. Anything else, a path into the app's own files included,
 * is not taken.
 */
export function kinSharedFileFromSystem(
  uri: string,
  place: { readonly os: string; readonly inboxes: ReadonlyArray<string> },
): boolean {
  if (place.os === "android") return /^content:/i.test(uri);
  return place.os === "ios" && kinSharedFileSystemCopy(uri, place.inboxes);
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

// Mirrored in plugins/withKinOpensFiles.cjs, with PDFs and images, as the types the app opens.
const IMPORT_TYPES = new Set([
  "text/csv",
  "text/comma-separated-values",
  "application/csv",
  SPREADSHEET,
]);

const lastSegment = (uri: string) => {
  const segment = uri.split(/[?#]/, 1)[0]?.split("/").pop() ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/**
 * What a file shared into Kin is offered: Save to Files and Send to a chat for any file, client
 * imports for spreadsheets, Bills for photos and PDFs. Null for a link that isn't a file, which
 * the app's own linking handles.
 */
export function kinSharedFileLanding(shared: {
  readonly uri: string;
  readonly name?: string | null;
  readonly mimeType?: string | null;
}): KinSharedFileLanding | null {
  if (!/^(file|content):/i.test(shared.uri)) return null;
  const name = (shared.name?.trim() || lastSegment(shared.uri).trim() || "file").slice(0, 200);
  const extension = name.includes(".") ? (name.split(".").pop()?.toLowerCase() ?? "") : "";
  const given = shared.mimeType?.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  const mimeType =
    given !== "" && given !== "application/octet-stream"
      ? given
      : (TYPE_OF_EXTENSION[extension] ?? "application/octet-stream");
  const file = { uri: shared.uri, name, mimeType };
  const reads = IMPORT_TYPES.has(mimeType)
    ? "KinImport"
    : kinBillFileRefusal(file) === null
      ? "KinBillsAdd"
      : null;
  return { offers: reads === null ? ["files", "chat"] : ["files", "chat", reads], file };
}

/**
 * What Android's Share handed over: the first file's landing; `notFile` when only words or a link
 * came, which the app says it doesn't take; null when nothing did.
 */
export function kinSharedPayloadLanding(
  payloads: ReadonlyArray<Pick<SharePayload, "value" | "shareType" | "mimeType" | "originalName">>,
): KinSharedFileLanding | "notFile" | null {
  const payload = payloads.find((one) => one.shareType !== "text" && one.shareType !== "url");
  if (payload === undefined) return payloads.length === 0 ? null : "notFile";
  return kinSharedFileLanding({
    uri: payload.value,
    name: payload.originalName,
    mimeType: payload.mimeType,
  });
}

/**
 * A shared file a screen holds: leaving without handing it on lets the system's copy go, once.
 * Whoever it is handed to forgets it when done with it.
 */
export function kinSharedFileHold(uri: string | null, forget: (uri: string) => unknown) {
  let settled = uri === null;
  return {
    handOn: () => {
      settled = true;
    },
    leave: () => {
      if (settled || uri === null) return;
      settled = true;
      void forget(uri);
    },
  };
}
