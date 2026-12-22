import {
  type AvalonListId,
  type AvalonRecordKey,
  type AvalonSpaceActions,
  avalonSpaceRegisterId,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceList,
  type AvalonSpacePage,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { visibleParts } from "./react/avalonProspectSearch.ts";

/** Actions with presets need their own question form, not the general Add entry sheet. */
export const spaceEntryForm = (item: AvalonSpaceActions["items"][number]) =>
  Object.keys(item.set ?? {}).length === 0 ? avalonSpaceRegisterId(item.list) : null;

/** Older hosts offer only the title and status. Keep their Work form; when a host
 * offers typed writes, use exactly its projected fields, never a broader list definition. */
export function spaceEntryAction(
  view: Pick<AvalonSpaceView, "lists">,
  id: AvalonListId,
  label: string,
) {
  const list = `list:${id}` as const;
  const fields = view.lists.find((one) => one.list === list)?.fields ?? [];
  if (
    !fields.some(
      (field) =>
        field.writes &&
        (field.name === "owner" ||
          field.kind === "money" ||
          field.kind === "link" ||
          field.attachment),
    )
  )
    return null;
  return {
    list,
    id: "entry",
    op: "record.add",
    label,
    ask: fields
      .filter((field) => field.writes && field.name !== "state" && !field.name.startsWith("xSpace"))
      .map((field) => field.name),
  } satisfies AvalonSpaceActions["items"][number];
}

/** The page a new entry of `list` opens on: the one a block showing the list opens its rows on. */
export function spaceEntryOpens(
  body: AvalonSpaceBody,
  list: AvalonSpaceList,
  blocks: readonly AvalonSpaceBlock[] = visibleParts(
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
  readonly list: AvalonListId;
  readonly title: string | null;
  readonly opens: string | null;
}

/**
 * The team lists `page` shows that this reader may add entries to, once each and named by the
 * first block showing it. A hidden block offers nothing, and a list the page's own actions already
 * offer is left to them.
 */
export function spaceEntryAdds(
  page: AvalonSpacePage | undefined,
  view: Pick<AvalonSpaceView, "body" | "can">,
  openKey: AvalonRecordKey | null,
): ReadonlyArray<SpaceEntryAdd> {
  if (openKey !== null || page === undefined || page.param) return [];
  const blocks = visibleParts(page.blocks);
  const offered = new Set(
    blocks.flatMap((block) => (block.type === "actions" ? block.items.map((one) => one.list) : [])),
  );
  const out = new Map<AvalonListId, SpaceEntryAdd>();
  for (const block of blocks) {
    if (!("source" in block)) continue;
    const list = block.source.list;
    const id = avalonSpaceRegisterId(list);
    if (id === null || out.has(id) || offered.has(list) || !view.can.add.includes(list)) continue;
    out.set(id, {
      list: id,
      title: "title" in block && block.title ? block.title : null,
      opens: spaceEntryOpens(view.body, list, blocks),
    });
  }
  return [...out.values()];
}
