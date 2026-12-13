import {
  KinListId,
  kinSpaceBlocks,
  kinSpaceRegisterId,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceList,
  type KinSpacePage,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const isListId = Schema.is(KinListId);

/** A company team list's own id when `list` is one (`list:<id>`); a built-in list is never one. */
export const spaceEntryList = (list: KinSpaceList) => {
  const id = kinSpaceRegisterId(list);
  return id !== null && isListId(id) ? id : null;
};

/** The page a new entry of `list` opens on: the one a block showing the list opens its rows on. */
export function spaceEntryOpens(body: KinSpaceBody, list: KinSpaceList) {
  for (const block of kinSpaceBlocks(body)) {
    if (block.type !== "list" || block.source.list !== list || !block.opens) continue;
    const opens = block.opens;
    if (body.pages.some((page) => page.id === opens && page.param === "key")) return opens;
  }
  return null;
}

const shownBlocks = (blocks: ReadonlyArray<KinSpaceBlock>): ReadonlyArray<KinSpaceBlock> =>
  blocks.flatMap((block) =>
    block.hidden === true
      ? []
      : block.type === "container"
        ? [block, ...shownBlocks(block.blocks)]
        : [block],
  );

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
): ReadonlyArray<SpaceEntryAdd> {
  if (page === undefined) return [];
  const blocks = shownBlocks(page.blocks);
  const offered = new Set(
    blocks.flatMap((block) => (block.type === "actions" ? block.items.map((one) => one.list) : [])),
  );
  const out = new Map<KinListId, SpaceEntryAdd>();
  for (const block of blocks) {
    if (!("source" in block)) continue;
    const list = block.source.list;
    const id = spaceEntryList(list);
    if (id === null || out.has(id) || offered.has(list) || !view.can.add.includes(list)) continue;
    out.set(id, {
      list: id,
      title: "title" in block && block.title ? block.title : null,
      opens: spaceEntryOpens(view.body, list),
    });
  }
  return [...out.values()];
}
