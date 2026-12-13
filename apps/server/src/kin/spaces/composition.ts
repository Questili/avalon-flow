import {
  KIN_SPACE_NATIVE_SLOTS,
  KIN_SPACE_SLOT_PART,
  kinSpaceBlocks,
  kinSpaceHomeDefaults,
  kinSpaceIsNativeSlot,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceHomePart,
  type KinSpaceNativeSlot,
  type KinSpaceSlot,
} from "@t3tools/contracts";

const money = [
  "moneyActions",
  "moneyLedgers",
  "moneyOwed",
  "moneyLook",
  "moneyBank",
  "bankAlerts",
  "bankStatement",
  "moneyRecent",
  "moneyPartners",
  "moneyFolds",
] as const;
const work = { tasks: "taskQueue", projects: "projectList", clients: "clientDirectory" } as const;

export const blankSpace = (name: string): KinSpaceBody => ({
  name,
  version: 1,
  composed: true,
  pages: [{ id: "home", blocks: [] }],
});

// Expand legacy homes only at the authoring boundary. Merely reading one never rewrites a revision.
export function composeHome(space: string, body: KinSpaceBody): KinSpaceBody {
  if (body.composed) return body;
  const { kind, hidden } = kinSpaceHomeDefaults(space, body);
  const home = body.pages.find((page) => page.param === undefined);
  if (!kind || !home) return body;
  const ids = new Set([...body.pages, ...kinSpaceBlocks(body)].map((item) => item.id));
  const slot = (name: KinSpaceNativeSlot, part: KinSpaceHomePart | null): KinSpaceSlot => {
    const base = name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    let id = base;
    for (let i = 2; ids.has(id); i++) id = base + "-" + i;
    ids.add(id);
    return {
      id,
      type: "slot",
      slot: name,
      ...(name === "bankAlerts" || name === "bankStatement" ? { when: "bankUnread" as const } : {}),
      ...(part === "tasks" || part === "projects" || part === "clients"
        ? { title: KIN_SPACE_NATIVE_SLOTS[name] }
        : {}),
      ...(part && hidden.has(part) ? { hidden: true } : {}),
    };
  };
  const native =
    kind === "money"
      ? money.map((name) =>
          slot(
            name,
            name === "bankAlerts" || name === "bankStatement" ? "bank" : KIN_SPACE_SLOT_PART[name],
          ),
        )
      : [slot(work[kind], kind)];
  const { hiddenParts: _, ...rest } = body;
  return {
    ...rest,
    composed: true,
    pages: body.pages.map((page) =>
      page !== home
        ? page
        : {
            ...page,
            blocks: [
              ...page.blocks.map((block) =>
                block.id === "entries" && hidden.has("entries")
                  ? { ...block, hidden: true }
                  : block,
              ),
              ...native,
            ],
          },
    ),
  };
}

export const ownerSlot = (slot: string) =>
  slot === "moneyBank" ||
  slot === "moneyRecent" ||
  slot === "moneyPartners" ||
  slot === "bankAlerts" ||
  slot === "bankStatement";

export function nativeSlots(body: KinSpaceBody) {
  return kinSpaceBlocks(body).flatMap((block) =>
    block.type === "slot" && kinSpaceIsNativeSlot(block.slot) ? [block.slot] : [],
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
    block.type === "slot" && kinSpaceIsNativeSlot(block.slot) && !allowed.has(block.slot)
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
    const result = project(
      block.type === "container" ? { ...block, blocks: visible(block.blocks) } : block,
    );
    if (result) mapped.set(block, result);
  }
  return { ...body, pages: body.pages.map((page) => ({ ...page, blocks: visible(page.blocks) })) };
}
