import type { PhoneMeasurement } from "../kit/phone/wire.ts";
import type { RenderedPhoneWitness } from "./rendered-witness.ts";
import type { PhoneSession } from "./connection.ts";
import {
  androidDock,
  androidPhoneType,
  androidViewport,
  requireAndroidForeground,
  type AndroidInsets,
} from "./android-ax.ts";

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
  insets?: AndroidInsets,
) {
  const android = snapshot.androidSnapshot !== undefined;
  if (android) requireAndroidForeground(snapshot);
  const bounds = androidViewport(snapshot, insets);
  const isAppNode = (node: (typeof snapshot.nodes)[number]) =>
    node.type !== "Application" &&
    (!android ||
      (!node.systemBar && node.visibleToUser !== false && node.bundleId === snapshot.appBundleId));
  if (
    snapshot.nodes.some(
      (node) =>
        isAppNode(node) && /\[legend-list\] Error: Detected overlapping key/.test(node.label ?? ""),
    )
  )
    throw new Error("Development error overlay: the chat feed rendered overlapping keys");
  const target = "text" in witness ? witness.text : "id" in witness ? witness.id : witness.type!;
  const viewport = snapshot.nodes.find((node) => node.type === "Application")?.rect;
  const nav = snapshot.nodes.find((node) => node.type === "NavigationBar")?.rect;
  const keyboard = snapshot.nodes.find((node) => node.type === "Keyboard")?.rect;
  const isInViewport = (rect: NonNullable<(typeof snapshot.nodes)[number]["rect"]>) => {
    if (android)
      return (
        bounds !== undefined &&
        rect.x >= bounds.left &&
        rect.y >= bounds.top &&
        rect.x + rect.width <= bounds.right + 1 &&
        rect.y + rect.height <= bounds.bottom
      );
    return (
      viewport !== undefined &&
      rect.x >= viewport.x &&
      rect.y >= viewport.y + 44 &&
      rect.x + rect.width <= viewport.x + viewport.width + 1 &&
      rect.y + rect.height <= Math.min(viewport.y + viewport.height - 10, keyboard?.y ?? Infinity)
    );
  };

  const dock = android
    ? androidDock(snapshot)
    : snapshot.nodes.find((node) => node.type === "TabBar" && node.rect !== undefined)?.rect;
  const density = snapshot.androidSnapshot?.pixelDensity ?? 1;
  const nodes: typeof snapshot.nodes =
    android && dock && witness.type === "TabBar"
      ? [
          ...snapshot.nodes,
          {
            type: "TabBar",
            rect: dock,
            ref: "",
            ...(snapshot.appBundleId ? { bundleId: snapshot.appBundleId } : {}),
          },
        ]
      : snapshot.nodes;
  const match = nodes.find(
    (node) =>
      isAppNode(node) &&
      (witness.type === undefined ||
        (android ? androidPhoneType(node, witness.type) : witness.type === node.type)) &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      node.rect.height >= (witness.minimumHeight ?? 0) * density &&
      (!witness.inViewport ||
        (isInViewport(node.rect) &&
          (!dock || node.type === "TabBar" || node.rect.y + node.rect.height <= dock.y) &&
          (!nav || node.type === "Button" || node.rect.y >= nav.y + nav.height))) &&
      (witness.enabled === undefined || node.enabled === witness.enabled) &&
      (witness.value === undefined ||
        witness.value === (node.value ?? (android ? node.text : undefined))) &&
      (witness.valueIncludes === undefined ||
        (node.value ?? (android ? node.text : undefined))?.includes(witness.valueIncludes)) &&
      (witness.expanded === undefined || (node.value === "expanded") === witness.expanded) &&
      (!witness.aboveDock || (dock !== undefined && node.rect.y + node.rect.height <= dock.y)) &&
      ("text" in witness
        ? witness.exact
          ? node.label === target || (android && node.text === target)
          : node.label?.toLowerCase().includes(target.toLowerCase()) ||
            (android && node.text?.toLowerCase().includes(target.toLowerCase()))
        : "id" in witness
          ? node.identifier === target ||
            (android && node.identifier === `${snapshot.appBundleId}:id/${target}`)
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
  for (const other of witness.alongside ?? []) requireWitness(snapshot, other, insets);
  const absent =
    typeof witness.absentText === "string" ? [witness.absentText] : (witness.absentText ?? []);
  for (const text of absent) {
    if (
      snapshot.nodes.some(
        (node) =>
          isAppNode(node) &&
          (node.label?.toLowerCase().includes(text.toLowerCase()) ||
            (android && node.text?.toLowerCase().includes(text.toLowerCase()))),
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
