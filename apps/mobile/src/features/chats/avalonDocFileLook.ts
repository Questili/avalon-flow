import type { AssetResource } from "@t3tools/contracts/assets";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { FilePreviewSource } from "../../components/ui/FilePreviewModal.types";

type AvalonDocFileRef = Pick<AvalonDocFile, "attachmentId" | "name" | "mimeType">;

export const avalonDocFileResource = (file: AvalonDocFileRef) =>
  ({
    _tag: "attachment",
    attachmentId: file.attachmentId,
    fileName: file.name,
    mimeType: file.mimeType,
  }) satisfies AssetResource;

/** One version's file for the phone's viewer: that version's bytes, never the doc's latest. */
export const avalonDocFilePreview = (
  environmentId: EnvironmentId,
  file: AvalonDocFileRef,
): FilePreviewSource => ({
  kind: file.mimeType === "application/pdf" ? "pdf" : "document",
  environmentId,
  resource: avalonDocFileResource(file),
  name: file.name,
  mimeType: file.mimeType,
});

/**
 * What a history row offers beside opening it. A file's versions (an invoice's PDFs) are bytes,
 * so they only open: there are no words to compare, and restoring one would fail.
 */
export function avalonDocVersionOffers(row: {
  readonly current: boolean;
  readonly previous: number | null;
  readonly file: boolean;
  readonly restorable: boolean;
}): {
  readonly side: "changes" | "compare" | null;
  readonly more: ReadonlyArray<"changes" | "restore">;
} {
  if (row.file) return { side: null, more: [] };
  return {
    side: row.current ? (row.previous === null ? null : "changes") : "compare",
    more: row.current
      ? []
      : [
          ...(row.previous === null ? [] : ["changes" as const]),
          ...(row.restorable ? ["restore" as const] : []),
        ],
  };
}
