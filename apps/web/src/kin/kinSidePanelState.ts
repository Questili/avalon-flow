import { ChatAttachmentId, type EnvironmentId } from "@t3tools/contracts";

import type { RightPanelSurface } from "../rightPanelStore";
import type { KinDocWhere } from "./KinDocPage";
import type { KinPreviewFile } from "./KinFilePreview";

/** What sits beside a chat: a task or money entry, a doc of words where it was left, or a made file. */
export type KinSideItem =
  | { readonly kind: "record"; readonly key: string; readonly title: string }
  | {
      readonly kind: "doc";
      readonly key: string;
      readonly title: string;
      readonly where: KinDocWhere;
    }
  | {
      readonly kind: "file";
      readonly key: string;
      readonly title: string;
      readonly file: KinPreviewFile;
    };

/** Tabs belong to one host's company; another host or company starts with none. */
export interface KinSideState {
  readonly scope: string | null;
  readonly items: ReadonlyArray<KinSideItem>;
  readonly active: string | null;
}

export const KIN_SIDE_EMPTY: KinSideState = { scope: null, items: [], active: null };

export const kinSideScope = (environmentId: EnvironmentId | string, orgId: string) =>
  JSON.stringify([environmentId, orgId]);

export const kinSideItemId = (item: KinSideItem) => `${item.kind}:${item.key}`;
const idOf = kinSideItemId;

/** The tabs this host and company show: none from anywhere else. */
export const kinSideShown = (state: KinSideState, scope: string) =>
  state.scope === scope ? state : KIN_SIDE_EMPTY;

/** The item as the front tab; one already open keeps its place, takes the new where, and comes to the front. */
export function kinSideOpen(state: KinSideState, scope: string, item: KinSideItem): KinSideState {
  const here = kinSideShown(state, scope);
  const id = idOf(item);
  const open = here.items.some((one) => idOf(one) === id);
  return {
    scope,
    items: open ? here.items.map((one) => (idOf(one) === id ? item : one)) : [...here.items, item],
    active: id,
  };
}

/** Without the tabs `ids` names; the front tab stays unless it went, then the last one left is in front. */
export function kinSideClose(state: KinSideState, ids: ReadonlySet<string>): KinSideState {
  const items = state.items.filter((one) => !ids.has(idOf(one)));
  const active =
    state.active !== null && !ids.has(state.active)
      ? state.active
      : items.at(-1)
        ? idOf(items.at(-1)!)
        : null;
  return { ...state, items, active };
}

export const kinSideActive = (state: KinSideState) =>
  state.items.find((one) => idOf(one) === state.active) ?? null;

/**
 * A tab in T3's panel frame: its own title, and an attachment, so the frame offers no file path
 * to copy for something that is not a file on disk.
 */
export const kinSideSurface = (
  item: KinSideItem,
): Extract<RightPanelSurface, { kind: "file" }> => ({
  id: `attachment:kin:${idOf(item)}`,
  kind: "file",
  // Only its icon reads this: a made file's name, else the key.
  relativePath: item.kind === "file" ? item.file.name : item.key,
  title: item.title,
  revealLine: null,
  revealRequestId: 0,
  attachment: {
    type: "file",
    id: ChatAttachmentId.make(`kin-${item.kind}-${item.key}`.replace(/[^a-z0-9_-]/gi, "-")),
    name: item.title,
    mimeType: item.kind === "file" ? item.file.mimeType : "text/plain",
    sizeBytes: item.kind === "file" ? item.file.sizeBytes : 0,
  },
});

export const kinSideIdOf = (surface: RightPanelSurface) =>
  surface.id.replace(/^attachment:kin:/, "");
