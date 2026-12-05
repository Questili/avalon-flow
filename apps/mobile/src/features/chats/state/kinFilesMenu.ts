import {
  KIN_FILES,
  kinFileActionLabel,
  kinFileActions,
} from "@t3tools/client-runtime/kin/kinFiles";
import type { KinFileItem } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";

import { m, type MessageResolver } from "../../../i18n/messages";

/**
 * A row's ⋯ menu on the phone: Files' actions, with Share or save beside Open for a file. Without
 * the change grant only the ways to open it are left; while a file opens, opening waits.
 */
export function kinFileMenuActions(
  item: Pick<KinFileItem, "kind" | "doc" | "trashed" | "parentId">,
  may: { readonly change: boolean; readonly busy: boolean },
  resolve: MessageResolver = m,
) {
  const offered = kinFileActions(item, resolve)
    .filter((one) => one.action !== "restore")
    .filter((one) => one.action === "open" || may.change)
    .map((one) => ({
      id: one.action,
      title: kinFileActionLabel(one.action, item, "open", resolve),
      ...(one.off === null ? {} : { subtitle: one.off }),
      attributes: {
        disabled: one.off !== null || (may.busy && one.action === "open"),
        destructive: one.action === "trash",
      },
    }));
  if (item.kind !== "file" || item.doc !== undefined || item.trashed !== undefined) return offered;
  const share = {
    id: "share",
    title: resolve(KIN_FILES.share),
    attributes: { disabled: may.busy, destructive: false },
  };
  return [...offered.slice(0, 1), share, ...offered.slice(1)];
}

/** How the app's file viewer shows an opened file: its image or PDF viewer, else as a document. */
export const kinFilePreviewKind = (file: { readonly name: string; readonly mimeType: string }) => {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "image" || kind === "pdf" ? kind : "document";
};
