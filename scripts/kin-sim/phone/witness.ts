import type { PhoneSession } from "./connection.ts";

export type PhoneWitness = ({ readonly text: string } | { readonly id: string }) & {
  readonly type?: string;
  readonly aboveDock?: true;
  readonly expanded?: boolean;
  readonly value?: string;
  readonly alsoText?: ReadonlyArray<string>;
  readonly absentText?: ReadonlyArray<string>;
};

export function requireWitness(
  snapshot: Awaited<ReturnType<PhoneSession["snapshot"]>>,
  witness: PhoneWitness,
) {
  const target = "text" in witness ? witness.text : witness.id;
  const dock = snapshot.nodes.find(
    (node) => node.type === "TabBar" && node.rect !== undefined,
  )?.rect;
  const contains = (label: string | undefined, text: string) =>
    label?.toLowerCase().includes(text.toLowerCase()) === true;
  const visible = snapshot.nodes.filter(
    (node) =>
      node.type !== "Application" &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      (!witness.aboveDock || (dock !== undefined && node.rect.y + node.rect.height <= dock.y)),
  );
  const match = visible.some(
    (node) =>
      (witness.type === undefined || witness.type === node.type) &&
      (witness.expanded === undefined || (node.value === "expanded") === witness.expanded) &&
      (witness.value === undefined || node.value === witness.value) &&
      ("text" in witness ? contains(node.label, target) : node.identifier === target),
  );
  if (!match) throw new Error(`No visible phone witness: ${target}`);
  for (const text of witness.alsoText ?? []) {
    if (!visible.some((node) => contains(node.label, text)))
      throw new Error(`No visible supporting phone witness: ${text}`);
  }
  for (const text of witness.absentText ?? []) {
    if (snapshot.nodes.some((node) => contains(node.label, text)))
      throw new Error(`Unexpected phone control or text: ${text}`);
  }
}
