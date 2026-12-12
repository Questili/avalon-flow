import {
  KIN_FILES,
  kinFileActionLabel,
  kinFileActions,
} from "@t3tools/client-runtime/kin/kinFiles";
import type { KinFileItem } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";

import { m, type MessageResolver } from "../../../i18n/messages";

/** Open and Restore live on the row, never in its menu. */
export function kinFileMenuActions(
  item: Pick<KinFileItem, "kind" | "doc" | "trashed" | "parentId">,
  may: { readonly change: boolean; readonly busy: boolean },
  resolve: MessageResolver = m,
) {
  const offered = kinFileActions(item)
    .filter((one) => may.change && one.action !== "open" && one.action !== "restore")
    .map((one) => ({
      id: one.action,
      title: kinFileActionLabel(one.action, item, "open", resolve),
      ...(one.off === null ? {} : { subtitle: one.off }),
      ...(one.action === "trash" ? { image: "trash" } : {}),
      attributes: {
        disabled: one.off !== null,
        destructive: one.action === "trash",
      },
    }));
  if (item.kind !== "file" || item.doc !== undefined || item.trashed !== undefined) return offered;
  const share = {
    id: "share",
    title: resolve(KIN_FILES.share),
    attributes: { disabled: may.busy, destructive: false },
  };
  return [share, ...offered];
}

/** How the app's file viewer shows an opened file: its image or PDF viewer, else as a document. */
export const kinFilePreviewKind = (file: { readonly name: string; readonly mimeType: string }) => {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "image" || kind === "pdf" ? kind : "document";
};
