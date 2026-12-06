import type { PhoneSession } from "./connection.ts";

export type PhoneWitness = ({ readonly text: string } | { readonly id: string }) & {
  readonly type?: string;
  readonly aboveDock?: true;
  readonly expanded?: boolean;
};

export function requireWitness(
  snapshot: Awaited<ReturnType<PhoneSession["snapshot"]>>,
  witness: PhoneWitness,
) {
  const target = "text" in witness ? witness.text : witness.id;
  const dock = snapshot.nodes.find(
    (node) => node.type === "TabBar" && node.rect !== undefined,
  )?.rect;
  const match = snapshot.nodes.some(
    (node) =>
      node.type !== "Application" &&
      (witness.type === undefined || witness.type === node.type) &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      (witness.expanded === undefined || (node.value === "expanded") === witness.expanded) &&
      (!witness.aboveDock || (dock !== undefined && node.rect.y + node.rect.height <= dock.y)) &&
      ("text" in witness
        ? node.label?.toLowerCase().includes(target.toLowerCase())
        : node.identifier === target),
  );
  if (!match) throw new Error(`No visible phone witness: ${target}`);
}
