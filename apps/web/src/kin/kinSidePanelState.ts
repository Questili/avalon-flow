import type { KinRecordKey } from "@t3tools/contracts";

import type { RightPanelSurface } from "../rightPanelStore";

/** What sits beside a chat: a task or money entry on its panel, or a doc of words. */
export interface KinSideItem {
  readonly kind: "record" | "doc";
  readonly key: KinRecordKey;
  readonly title: string;
}

export interface KinSideState {
  readonly items: ReadonlyArray<KinSideItem>;
  readonly active: KinRecordKey | null;
}

export const KIN_SIDE_EMPTY: KinSideState = { items: [], active: null };

/** The item as the front tab; one already open keeps its place and comes to the front. */
export function kinSideOpen(state: KinSideState, item: KinSideItem): KinSideState {
  const open = state.items.some((one) => one.key === item.key);
  return { items: open ? state.items : [...state.items, item], active: item.key };
}

/** Without `keys`; the front tab stays unless it went, then the last one left is in front. */
export function kinSideClose(state: KinSideState, keys: ReadonlySet<string>): KinSideState {
  const items = state.items.filter((one) => !keys.has(one.key));
  const active =
    state.active !== null && !keys.has(state.active) ? state.active : (items.at(-1)?.key ?? null);
  return { items, active };
}

// T3's panel names a tab by the last part of its path, so a title keeps no slash ("INV/26-27/004").
export const kinSideSurface = (
  item: KinSideItem,
): Extract<RightPanelSurface, { kind: "file" }> => ({
  id: `file:kin:${item.key}`,
  kind: "file",
  relativePath: item.title.replaceAll("/", "∕").replaceAll("\\", "∖"),
  revealLine: null,
  revealRequestId: 0,
});

export const kinSideKeyOf = (surface: RightPanelSurface) => surface.id.replace(/^file:kin:/, "");
