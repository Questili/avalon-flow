import type { AssetResource, EnvironmentId, KinDocFile } from "@t3tools/contracts";

import type { FilePreviewSource } from "../../components/ui/FilePreviewModal.types";

type KinDocFileRef = Pick<KinDocFile, "attachmentId" | "name" | "mimeType">;

export const kinDocFileResource = (file: KinDocFileRef) =>
  ({
    _tag: "attachment",
    attachmentId: file.attachmentId,
    fileName: file.name,
    mimeType: file.mimeType,
  }) satisfies AssetResource;

/** One version's file for the phone's viewer: that version's bytes, never the doc's latest. */
export const kinDocFilePreview = (
  environmentId: EnvironmentId,
  file: KinDocFileRef,
): FilePreviewSource => ({
  kind: file.mimeType === "application/pdf" ? "pdf" : "document",
  environmentId,
  resource: kinDocFileResource(file),
  name: file.name,
  mimeType: file.mimeType,
});

/**
 * What a history row offers beside opening it. A file's versions (an invoice's PDFs) are bytes,
 * so they only open: there are no words to compare, and restoring one would fail.
 */
export function kinDocVersionOffers(row: {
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
