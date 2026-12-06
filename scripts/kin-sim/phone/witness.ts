import type { PhoneMeasurement } from "../kit/phone/wire.ts";
import type { RenderedPhoneWitness } from "./rendered-witness.ts";
import type { PhoneSession } from "./connection.ts";

export type PhoneWitness = (
  | { readonly text: string }
  | { readonly id: string }
  | { readonly type: string }
) & {
  readonly type?: string;
  readonly aboveDock?: true;
  readonly expanded?: boolean;
  readonly exact?: boolean;
  readonly enabled?: boolean;
  readonly value?: string;
  readonly valueIncludes?: string;
  readonly minimumHeight?: number;
  readonly withoutText?: ReadonlyArray<string>;
  readonly alongside?: ReadonlyArray<PhoneWitness>;
  readonly absentLabels?: ReadonlyArray<string>;
  readonly absentText?: string | ReadonlyArray<string>;
  readonly rendered?: RenderedPhoneWitness;
  readonly scroll?: "up" | "down";
  readonly inViewport?: boolean;
  readonly unobscured?: true;
};

export function requireWitness(
  snapshot: Awaited<ReturnType<PhoneSession["snapshot"]>>,
  witness: PhoneWitness,
) {
  if (
    snapshot.nodes.some((node) =>
      /\[legend-list\] Error: Detected overlapping key/.test(node.label ?? ""),
    )
  )
    throw new Error("Development error overlay: the chat feed rendered overlapping keys");
  const target = "text" in witness ? witness.text : "id" in witness ? witness.id : witness.type!;
  const viewport = snapshot.nodes.find((node) => node.type === "Application")?.rect;
  const nav = snapshot.nodes.find((node) => node.type === "NavigationBar")?.rect;
  const keyboard = snapshot.nodes.find((node) => node.type === "Keyboard")?.rect;
  const isInViewport = (rect: NonNullable<(typeof snapshot.nodes)[number]["rect"]>) =>
    viewport !== undefined &&
    rect.x >= viewport.x &&
    rect.y >= viewport.y + 44 &&
    rect.x + rect.width <= viewport.x + viewport.width + 1 &&
    rect.y + rect.height <= Math.min(viewport.y + viewport.height - 10, keyboard?.y ?? Infinity);

  const dock = snapshot.nodes.find(
    (node) => node.type === "TabBar" && node.rect !== undefined,
  )?.rect;
  const match = snapshot.nodes.find(
    (node) =>
      node.type !== "Application" &&
      (witness.type === undefined || witness.type === node.type) &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      node.rect.height >= (witness.minimumHeight ?? 0) &&
      (!witness.inViewport ||
        (isInViewport(node.rect) &&
          (!dock || node.type === "TabBar" || node.rect.y + node.rect.height <= dock.y) &&
          (!nav || node.type === "Button" || node.rect.y >= nav.y + nav.height))) &&
      (witness.enabled === undefined || node.enabled === witness.enabled) &&
      (witness.value === undefined || witness.value === node.value) &&
      (witness.valueIncludes === undefined || node.value?.includes(witness.valueIncludes)) &&
      (witness.expanded === undefined || (node.value === "expanded") === witness.expanded) &&
      (!witness.aboveDock || (dock !== undefined && node.rect.y + node.rect.height <= dock.y)) &&
      ("text" in witness
        ? witness.exact
          ? node.label === target
          : node.label?.toLowerCase().includes(target.toLowerCase())
        : "id" in witness
          ? node.identifier === target
          : true),
  );
  if (!match) throw new Error(`No visible phone witness: ${target}`);
  for (const forbidden of witness.withoutText ?? []) {
    if (
      snapshot.nodes.some(
        (node) =>
          node.type !== "Application" &&
          node.rect !== undefined &&
          node.rect.width > 0 &&
          node.rect.height > 0 &&
          node.label?.toLowerCase().includes(forbidden.toLowerCase()),
      )
    ) {
      throw new Error(`Unexpected phone witness: ${forbidden}`);
    }
  }
  for (const other of witness.alongside ?? []) requireWitness(snapshot, other);
  const absent =
    typeof witness.absentText === "string" ? [witness.absentText] : (witness.absentText ?? []);
  for (const text of absent) {
    if (
      snapshot.nodes.some(
        (node) =>
          node.type !== "Application" && node.label?.toLowerCase().includes(text.toLowerCase()),
      )
    )
      throw new Error(`Phone witness still shows: ${text}. Unexpected phone control or text.`);
  }
  for (const label of witness.absentLabels ?? []) {
    if (snapshot.nodes.some((node) => node.label === label))
      throw new Error(`Unexpected phone control or text: ${label}`);
  }
  return match;
}

export function requireUnobscuredPhoneWitness(
  witness: PhoneWitness,
  findings: PhoneMeasurement["findings"],
) {
  if (!witness.unobscured || !("text" in witness)) return;
  const cue = witness.text.toLowerCase();
  if (
    findings.some(({ kind, text, texts }) => {
      if (kind === "text-frame-clipped" || kind === "text-behind-keyboard")
        return text?.toLowerCase().includes(cue);
      if (kind === "text-frame-overlap-candidate")
        return texts?.some((sample) => sample.toLowerCase().includes(cue.slice(0, 50)));
      return false;
    })
  ) {
    throw new Error(`Phone witness was obscured in the rendered frame: ${witness.text}`);
  }
}
