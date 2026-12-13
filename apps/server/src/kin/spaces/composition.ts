import {
  kinSpaceBlocks,
  kinSpaceComposeHome,
  kinSpaceSlotKnown,
  kinSpaceOwnerSlot,
  type KinSpaceBlock,
  type KinSpaceBody,
} from "@t3tools/contracts";

export const blankSpace = (name: string): KinSpaceBody => ({
  name,
  version: 1,
  composed: true,
  pages: [{ id: "home", blocks: [] }],
});

export const composeHome = kinSpaceComposeHome;
export const ownerSlot = kinSpaceOwnerSlot;

export function nativeSlots(body: KinSpaceBody) {
  return kinSpaceBlocks(body).flatMap((block) =>
    block.type === "slot" && kinSpaceSlotKnown(block.slot) ? [block.slot] : [],
  );
}

// Visibility also depends on parent containers. A non-owner editing a shared layout must
// leave the owner's controls in their original containers with the same visibility.
export function protectedSlots(body: KinSpaceBody) {
  const protectedParts: Array<KinSpaceBlock | string> = [];
  const contains = new Set<KinSpaceBlock>();
  for (const block of kinSpaceBlocks(body).toReversed()) {
    if (block.type === "slot" && ownerSlot(block.slot)) {
      contains.add(block);
      protectedParts.push(block);
    } else if (block.type === "container" && block.blocks.some((child) => contains.has(child))) {
      contains.add(block);
      protectedParts.push(
        JSON.stringify({
          ...block,
          blocks: block.blocks.filter((child) => contains.has(child)).map((child) => child.id),
        }),
      );
    }
  }
  for (const page of body.pages) {
    const items = page.blocks.filter((block) => contains.has(block));
    if (items.length)
      protectedParts.push(JSON.stringify([page.id, page.param, items.map((item) => item.id)]));
  }
  return protectedParts;
}

export function projectSlots(body: KinSpaceBody, allowed: ReadonlySet<string>) {
  return projectBlocks(body, (block) =>
    block.type === "slot" && kinSpaceSlotKnown(block.slot) && !allowed.has(block.slot)
      ? undefined
      : block,
  );
}

export function projectBlocks(
  body: KinSpaceBody,
  project: (block: KinSpaceBlock) => KinSpaceBlock | undefined,
) {
  const mapped = new Map<KinSpaceBlock, KinSpaceBlock>();
  const visible = (blocks: readonly KinSpaceBlock[]) =>
    blocks.flatMap((block) => mapped.get(block) ?? []);
  for (const block of kinSpaceBlocks(body).toReversed()) {
    let candidate = block;
    if (block.type === "container") {
      const children = visible(block.blocks);
      // Don't leave a restricted group's heading behind after projecting out its last child.
      if (block.blocks.length && !children.length) continue;
      candidate = { ...block, blocks: children };
    }
    const result = project(candidate);
    if (result) mapped.set(block, result);
  }
  return { ...body, pages: body.pages.map((page) => ({ ...page, blocks: visible(page.blocks) })) };
}
