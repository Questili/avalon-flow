import type { MeasuredFacePose } from "../kit/phone/collect.ts";

type Frame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type RenderedNode = {
  readonly id?: number;
  readonly parent?: number | null;
  readonly host: string;
  readonly component?: string;
  readonly facePose?: MeasuredFacePose;
  readonly hidden?: boolean;
  readonly action?: boolean;
  readonly disabled?: boolean;
  readonly text?: string;
  readonly label?: string;
  readonly rect?: Frame | null;
};

export type RenderedPhoneWitness = (
  | { readonly host: string }
  | { readonly component: string }
  | { readonly text: string }
  | { readonly label: string }
  | { readonly facePose: MeasuredFacePose }
) & {
  readonly host?: string;
  readonly component?: string;
  readonly facePose?: MeasuredFacePose;
  readonly text?: string;
  readonly label?: string;
  readonly minimumHeight?: number;
  readonly descendants?: { readonly host: string; readonly atLeast: number };
};

type RenderedTree = {
  readonly safeAreaFrame?: Frame | undefined;
  readonly safeArea?:
    | {
        readonly top: number;
        readonly right: number;
        readonly bottom: number;
        readonly left: number;
      }
    | undefined;
  readonly nodes?: ReadonlyArray<RenderedNode> | undefined;
};

export function requireRenderedWitness(tree: RenderedTree, witness: RenderedPhoneWitness) {
  const frame = tree.safeAreaFrame;
  const inset = tree.safeArea;
  const nodes = tree.nodes ?? [];
  const byId = witness.descendants ? new Map(nodes.map((node) => [node.id, node])) : undefined;
  const containsLayers = (id: number | undefined, bounds: Frame) => {
    const required = witness.descendants;
    if (!required) return true;
    if (id === undefined || !byId) return false;
    return (
      nodes.filter((node) => {
        const rect = node.rect;
        if (
          node.host !== required.host ||
          node.hidden ||
          !rect ||
          rect.x + rect.width <= bounds.x ||
          rect.x >= bounds.x + bounds.width ||
          rect.y + rect.height <= bounds.y ||
          rect.y >= bounds.y + bounds.height
        )
          return false;
        let parent = node.parent;
        while (parent != null) {
          if (parent === id) return true;
          parent = byId.get(parent)?.parent;
        }
        return false;
      }).length >= required.atLeast
    );
  };
  const match = nodes.find(
    ({ id, host, component, facePose, rect, hidden, text, label }) =>
      frame &&
      rect &&
      !hidden &&
      rect.width > 0 &&
      rect.height > 0 &&
      rect.height >= (witness.minimumHeight ?? 0) &&
      (witness.text === undefined || text === witness.text) &&
      (witness.label === undefined || label === witness.label) &&
      (witness.host === undefined || host === witness.host) &&
      (witness.component === undefined || component === witness.component) &&
      containsLayers(id, rect) &&
      (witness.facePose === undefined || facePose === witness.facePose) &&
      rect.x >= frame.x + (inset?.left ?? 0) &&
      rect.y >= frame.y + (inset?.top ?? 0) &&
      rect.x + rect.width <= frame.x + frame.width - (inset?.right ?? 0) + 1 &&
      rect.y + rect.height <= frame.y + frame.height - (inset?.bottom ?? 0) + 1,
  );
  if (!match?.rect)
    throw new Error(
      `No visible rendered phone witness: ${witness.text ?? witness.label ?? witness.facePose ?? witness.component ?? witness.host}`,
    );
  return match.rect;
}

/** Fallback for a visible control omitted from AX by its accessible container. */
export function requireRenderedAction(value: unknown, label: string, near?: string) {
  if (
    !value ||
    typeof value !== "object" ||
    !("measurable" in value) ||
    typeof value.measurable !== "number" ||
    value.measurable <= 0
  )
    throw new Error("No measurable phone frame for rendered action");
  const tree = value as RenderedTree;
  if (!Array.isArray(tree.nodes)) throw new Error("No measurable phone controls");
  const heading =
    near === undefined
      ? null
      : requireRenderedWitness(
          tree,
          near.startsWith("label:") ? { label: near.slice("label:".length) } : { text: near },
        );
  const nodes = tree.nodes.filter(
    (node: RenderedNode) =>
      node.action === true &&
      !node.disabled &&
      node.label === label &&
      (heading === null ||
        (node.rect &&
          node.rect.y >= heading.y &&
          node.rect.y - heading.y - heading.height <= 44 &&
          node.rect.x + node.rect.width >= heading.x &&
          node.rect.x <= heading.x + heading.width)),
  );
  // A menu and its labelled child can expose the same physical control.
  const unique = nodes.filter(
    (node) =>
      !nodes.some(
        (parent) =>
          parent.id !== undefined &&
          node.parent === parent.id &&
          node.rect &&
          parent.rect &&
          node.rect.x === parent.rect.x &&
          node.rect.y === parent.rect.y &&
          node.rect.width === parent.rect.width &&
          node.rect.height === parent.rect.height,
      ),
  );
  if (unique.length !== 1) throw new Error(`Expected one enabled rendered phone action: ${label}`);
  return requireRenderedWitness({ ...tree, nodes: unique }, { label, minimumHeight: 12 })!;
}
