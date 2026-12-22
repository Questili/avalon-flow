import {
  AVALON_FILE_SEND,
  avalonFileSendable,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import {
  AVALON_FILES,
  avalonFileActionLabel,
  avalonFileActions,
  avalonFileOwnersOnlySwitch,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileItem } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";

import type { MessageResolver } from "../../../i18n/messages";

/** Open and Restore live on the row, never in its menu; "Owners only" is the web menu's switch. */
export function avalonFileMenuActions(
  item: Pick<
    AvalonFileItem,
    | "kind"
    | "doc"
    | "trashed"
    | "canTrash"
    | "parentId"
    | "audience"
    | "narrower"
    | "ownersFixed"
    | "role"
    | "untrusted"
  >,
  may: {
    readonly change: boolean;
    readonly label?: boolean;
    /** Send to chat: this person may post in a chat. */
    readonly post?: boolean;
    readonly busy: boolean;
  },
  resolve: MessageResolver,
) {
  const offered = avalonFileActions(item)
    .filter((one) => may.change && one.action !== "open" && one.action !== "restore")
    .map((one) => ({
      id: one.action,
      title: avalonFileActionLabel(one.action, item, "open", resolve),
      ...(one.off === null ? {} : { subtitle: one.off }),
      ...(one.action === "trash" ? { image: "trash" } : {}),
      attributes: {
        disabled: one.off !== null,
        destructive: one.action === "trash",
      },
    }));
  const sight = may.label === true ? avalonFileOwnersOnlySwitch(item, resolve) : null;
  const owners =
    sight === null
      ? []
      : [
          {
            id: "ownersOnly",
            title: resolve(AVALON_FILES.ownersOnly),
            ...(sight.off === null ? {} : { subtitle: sight.off }),
            image: "lock",
            state: sight.checked ? ("on" as const) : ("off" as const),
            attributes: { disabled: sight.off !== null, destructive: false },
          },
        ];
  if (item.kind !== "file" || item.doc !== undefined || item.trashed !== undefined)
    return [...offered, ...owners];
  const share = {
    id: "share",
    title: resolve(AVALON_FILES.share),
    attributes: { disabled: may.busy, destructive: false },
  };
  const send =
    may.post === true && avalonFileSendable(item)
      ? [
          {
            id: "sendToChat",
            title: resolve(AVALON_FILE_SEND.action),
            image: "bubble.left",
            attributes: { disabled: may.busy, destructive: false },
          },
        ]
      : [];
  return [share, ...send, ...offered, ...owners];
}

/** How the app's file viewer shows an opened file: its image or PDF viewer, else as a document. */
export const avalonFilePreviewKind = (file: {
  readonly name: string;
  readonly mimeType: string;
}) => {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "image" || kind === "pdf" ? kind : "document";
};
