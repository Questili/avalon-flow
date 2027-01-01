import {
  AVALON_FILE_SEND,
  avalonFileSendable,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import {
  AVALON_FILES,
  avalonFileActionLabel,
  avalonFileActions,
  avalonFileOwnersOnlySwitch,
  type AvalonFileAction,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { filePreviewKind } from "@t3tools/shared/filePreview";

import type { MessageResolver } from "../../../i18n/messages";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";

const FILE_ICONS = {
  open: AVALON_ACTION_ICONS.on,
  rename: AVALON_ACTION_ICONS.rename,
  move: AVALON_ACTION_ICONS.move,
  copy: AVALON_ACTION_ICONS.copy,
  trash: AVALON_ACTION_ICONS.remove,
  restore: AVALON_ACTION_ICONS.back,
} satisfies Record<AvalonFileAction, string>;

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
  const offered = avalonFileActions(item, may.label === true)
    .filter((one) => may.change && one.action !== "open" && one.action !== "restore")
    .map((one) => ({
      id: one.action,
      title: avalonFileActionLabel(one.action, item, "open", resolve),
      ...(one.off === null ? {} : { subtitle: one.off }),
      image: FILE_ICONS[one.action],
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
            image: AVALON_ACTION_ICONS.lock,
            state: sight.checked ? ("on" as const) : ("off" as const),
            attributes: { disabled: sight.off !== null, destructive: false },
          },
        ];
  // What takes the file away stands last, in red, as in every menu.
  const rows = [
    ...offered.filter((one) => !one.attributes.destructive),
    ...owners,
    ...offered.filter((one) => one.attributes.destructive),
  ];
  if (item.kind !== "file" || item.doc !== undefined || item.trashed !== undefined) return rows;
  const share = {
    id: "share",
    title: resolve(AVALON_FILES.share),
    image: AVALON_ACTION_ICONS.share,
    attributes: { disabled: may.busy, destructive: false },
  };
  const send =
    may.post === true && avalonFileSendable(item)
      ? [
          {
            id: "sendToChat",
            title: resolve(AVALON_FILE_SEND.action),
            image: AVALON_ACTION_ICONS.sendToChat,
            attributes: { disabled: may.busy, destructive: false },
          },
        ]
      : [];
  return [share, ...send, ...rows];
}

/** How the app's file viewer shows an opened file: its image or PDF viewer, else as a document. */
export const avalonFilePreviewKind = (file: {
  readonly name: string;
  readonly mimeType: string;
}) => {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "image" || kind === "pdf" ? kind : "document";
};
