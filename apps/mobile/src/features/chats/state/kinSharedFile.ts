import { kinBillFileRefusal } from "@t3tools/client-runtime/kin/kinBills";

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
