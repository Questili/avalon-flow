import { KIN_FILE_SEND, kinFileSendable } from "@t3tools/client-runtime/kin/kinFileSend";
import {
  KIN_FILES,
  kinFileActionLabel,
  kinFileActions,
  kinFileOwnersOnlySwitch,
} from "@t3tools/client-runtime/kin/kinFiles";
import type { KinFileItem } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";

import { m, type MessageResolver } from "../../../i18n/messages";

/** Open and Restore live on the row, never in its menu; "Owners only" is the web menu's switch. */
export function kinFileMenuActions(
  item: Pick<
    KinFileItem,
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
  const sight = may.label === true ? kinFileOwnersOnlySwitch(item, resolve) : null;
  const owners =
    sight === null
      ? []
      : [
          {
            id: "ownersOnly",
            title: resolve(KIN_FILES.ownersOnly),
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
    title: resolve(KIN_FILES.share),
    attributes: { disabled: may.busy, destructive: false },
  };
  const send =
    may.post === true && kinFileSendable(item)
      ? [
          {
            id: "sendToChat",
            title: resolve(KIN_FILE_SEND.action),
            image: "bubble.left",
            attributes: { disabled: may.busy, destructive: false },
          },
        ]
      : [];
  return [share, ...send, ...offered, ...owners];
}

/** How the app's file viewer shows an opened file: its image or PDF viewer, else as a document. */
export const kinFilePreviewKind = (file: { readonly name: string; readonly mimeType: string }) => {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "image" || kind === "pdf" ? kind : "document";
};
