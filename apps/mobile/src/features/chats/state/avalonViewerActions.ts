import type { AppBarMenuItem } from "../../../components/ui/AppBar";

/** The file that is open, as T3's viewer was given it. */
interface OpenFile {
  readonly environmentId?: string;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly draftKey?: string;
}
export type UseViewerActions = (file: OpenFile) => ReadonlyArray<AppBarMenuItem>;

let use: UseViewerActions = () => [];
/** Set once, as the chats' screens load, so T3's viewer doesn't load all of them. */
export const setAvalonViewerActions = (hook: UseViewerActions) => {
  use = hook;
};
/** What the chats add to the open file's menu. */
export const useAvalonViewerActions: UseViewerActions = (params) => use(params);
