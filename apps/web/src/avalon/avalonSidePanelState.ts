import { ChatAttachmentId, type EnvironmentId } from "@t3tools/contracts";

import type { RightPanelSurface } from "../rightPanelStore";
import type { AvalonDocWhere } from "./AvalonDocPage";
import type { AvalonPreviewFile } from "./AvalonFilePreview";

/** What sits beside a chat: a task or money entry, a doc of words where it was left, or a made file. */
export type AvalonSideItem =
  | { readonly kind: "record"; readonly key: string; readonly title: string }
  | {
      readonly kind: "doc";
      readonly key: string;
      readonly title: string;
      readonly where: AvalonDocWhere;
    }
  | {
      readonly kind: "file";
      readonly key: string;
      readonly title: string;
      readonly file: AvalonPreviewFile;
    };

/** Tabs belong to one host's company; another host or company starts with none. */
export interface AvalonSideState {
  readonly scope: string | null;
  readonly items: ReadonlyArray<AvalonSideItem>;
  readonly active: string | null;
}

export const AVALON_SIDE_EMPTY: AvalonSideState = { scope: null, items: [], active: null };

export const avalonSideScope = (environmentId: EnvironmentId | string, orgId: string) =>
  JSON.stringify([environmentId, orgId]);

export const avalonSideItemId = (item: AvalonSideItem) => `${item.kind}:${item.key}`;
const idOf = avalonSideItemId;

/** The tabs this host and company show: none from anywhere else. */
export const avalonSideShown = (state: AvalonSideState, scope: string) =>
  state.scope === scope ? state : AVALON_SIDE_EMPTY;

/** The item as the front tab; one already open keeps its place, takes the new where, and comes to the front. */
export function avalonSideOpen(
  state: AvalonSideState,
  scope: string,
  item: AvalonSideItem,
): AvalonSideState {
  const here = avalonSideShown(state, scope);
  const id = idOf(item);
  const open = here.items.some((one) => idOf(one) === id);
  return {
    scope,
    items: open ? here.items.map((one) => (idOf(one) === id ? item : one)) : [...here.items, item],
    active: id,
  };
}

/** Without the tabs `ids` names; the front tab stays unless it went, then the last one left is in front. */
export function avalonSideClose(state: AvalonSideState, ids: ReadonlySet<string>): AvalonSideState {
  const items = state.items.filter((one) => !ids.has(idOf(one)));
  const active =
    state.active !== null && !ids.has(state.active)
      ? state.active
      : items.at(-1)
        ? idOf(items.at(-1)!)
        : null;
  return { ...state, items, active };
}

export const avalonSideActive = (state: AvalonSideState) =>
  state.items.find((one) => idOf(one) === state.active) ?? null;

/**
 * A tab in T3's panel frame: its own title, and an attachment, so the frame offers no file path
 * to copy for something that is not a file on disk.
 */
export const avalonSideSurface = (
  item: AvalonSideItem,
): Extract<RightPanelSurface, { kind: "file" }> => ({
  id: `attachment:avalon:${idOf(item)}`,
  kind: "file",
  // Only its icon reads this: a made file's name, else the key.
  relativePath: item.kind === "file" ? item.file.name : item.key,
  title: item.title,
  revealLine: null,
  revealRequestId: 0,
  attachment: {
    type: "file",
    id: ChatAttachmentId.make(`avalon-${item.kind}-${item.key}`.replace(/[^a-z0-9_-]/gi, "-")),
    name: item.title,
    mimeType: item.kind === "file" ? item.file.mimeType : "text/plain",
    sizeBytes: item.kind === "file" ? item.file.sizeBytes : 0,
  },
});

export const avalonSideIdOf = (surface: RightPanelSurface) =>
  surface.id.replace(/^attachment:avalon:/, "");
