import type { AppBarMenuItem } from "../components/ui/AppBar";
import type { AttachmentFileRouteParams } from "../features/files/AttachmentFileScreen";

export type UseViewerActions = (params: AttachmentFileRouteParams) => ReadonlyArray<AppBarMenuItem>;

let use: UseViewerActions = () => [];
/** Set once, as the chats' screens load, so T3's viewer doesn't load all of them. */
export const setAvalonViewerActions = (hook: UseViewerActions) => {
  use = hook;
};
/** What the chats add to the open file's menu. */
export const useAvalonViewerActions: UseViewerActions = (params) => use(params);
