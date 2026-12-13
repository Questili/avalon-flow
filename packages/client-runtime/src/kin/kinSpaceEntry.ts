import {
  type KinListId,
  type KinRecordKey,
  type KinSpaceActions,
  kinSpaceRegisterId,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceList,
  type KinSpacePage,
  type KinSpaceView,
} from "@t3tools/contracts";
import { visibleParts } from "./react/kinProspectSearch.ts";

/** Actions with presets need their own question form, not the general Add entry sheet. */
export const spaceEntryForm = (item: KinSpaceActions["items"][number]) =>
  Object.keys(item.set ?? {}).length === 0 ? kinSpaceRegisterId(item.list) : null;

/** The page a new entry of `list` opens on: the one a block showing the list opens its rows on. */
export function spaceEntryOpens(
  body: KinSpaceBody,
  list: KinSpaceList,
  blocks: readonly KinSpaceBlock[] = visibleParts(
    body.pages.find((page) => !page.param)?.blocks ?? [],
  ),
) {
  for (const block of blocks) {
    if (block.type !== "list" || block.source.list !== list || !block.opens) continue;
    const opens = block.opens;
    if (body.pages.some((page) => page.id === opens && page.param === "key")) return opens;
  }
  return null;
}

export interface SpaceEntryAdd {
  readonly list: KinListId;
  readonly title: string | null;
  readonly opens: string | null;
}

/**
 * The team lists `page` shows that this reader may add entries to, once each and named by the
 * first block showing it. A hidden block offers nothing, and a list the page's own actions already
 * offer is left to them.
 */
export function spaceEntryAdds(
  page: KinSpacePage | undefined,
  view: Pick<KinSpaceView, "body" | "can">,
  openKey: KinRecordKey | null,
): ReadonlyArray<SpaceEntryAdd> {
  if (openKey !== null || page === undefined || page.param) return [];
  const blocks = visibleParts(page.blocks);
  const offered = new Set(
    blocks.flatMap((block) => (block.type === "actions" ? block.items.map((one) => one.list) : [])),
  );
  const out = new Map<KinListId, SpaceEntryAdd>();
  for (const block of blocks) {
    if (!("source" in block)) continue;
    const list = block.source.list;
    const id = kinSpaceRegisterId(list);
    if (id === null || out.has(id) || offered.has(list) || !view.can.add.includes(list)) continue;
    out.set(id, {
      list: id,
      title: "title" in block && block.title ? block.title : null,
      opens: spaceEntryOpens(view.body, list, blocks),
    });
  }
  return [...out.values()];
}
