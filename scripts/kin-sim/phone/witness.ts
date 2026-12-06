import type { PhoneSession } from "./connection.ts";

export type PhoneWitness =
  | { readonly text: string; readonly type?: string }
  | { readonly id: string; readonly type?: string };

export function requireWitness(
  snapshot: Awaited<ReturnType<PhoneSession["snapshot"]>>,
  witness: PhoneWitness,
) {
  const target = "text" in witness ? witness.text : witness.id;
  const match = snapshot.nodes.some(
    (node) =>
      node.type !== "Application" &&
      (witness.type === undefined || witness.type === node.type) &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      ("text" in witness
        ? node.label?.toLowerCase().includes(target.toLowerCase())
        : node.identifier === target),
  );
  if (!match) throw new Error(`No visible phone witness: ${target}`);
}
