import type { TextSize } from "../capture/phone.ts";
import type { MeasuredFacePose } from "../kit/phone/collect.ts";
import type { Theme } from "../types.ts";
import type { PhonePlatform } from "./platform.ts";

type Frame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type RenderedNode = {
  readonly host: string;
  readonly component?: string;
  readonly facePose?: MeasuredFacePose;
  readonly hidden?: boolean;
  readonly rect?: Frame | null;
  readonly id?: number;
  readonly parent?: number | null;
  readonly role?: string;
};

export type RenderedPhoneWitness = (
  | { readonly host: string }
  | { readonly component: string }
  | { readonly facePose: MeasuredFacePose }
) & {
  readonly host?: string;
  readonly component?: string;
  readonly facePose?: MeasuredFacePose;
};

function androidComposeSpinners(nodes: readonly RenderedNode[]) {
  const byId = new Map(nodes.flatMap((node) => (node.id === undefined ? [] : [[node.id, node]])));
  const spinners = new Set<RenderedNode>();
  for (const node of nodes) {
    if (node.hidden || node.host !== "ViewManagerAdapter_ExpoUI_LoadingIndicatorView") continue;
    // The native Compose drawable has no Fabric rectangle. Its progressbar wrapper does.
    let parent = node.parent;
    while (parent != null) {
      const ancestor = byId.get(parent);
      if (!ancestor || ancestor.hidden) break;
      if (ancestor.role === "progressbar") {
        spinners.add(ancestor);
        break;
      }
      parent = ancestor.parent;
    }
  }
  return spinners;
}

export function requirePhoneAppearance(
  tree: { readonly theme?: string; readonly screen?: { readonly fontScale?: number } },
  theme: Theme,
  size: TextSize,
  platform: PhonePlatform,
) {
  const scale = tree.screen?.fontScale ?? 0;
  const matches = size === "normal" ? scale === 1 : platform === "android" ? scale >= 2 : scale > 2;
  if (tree.theme !== theme || !matches)
    throw new Error(`Phone did not render the requested ${theme} / ${size} pose`);
}

export function requireRenderedWitness(
  tree: {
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
  },
  witness: RenderedPhoneWitness,
  platform: PhonePlatform = "ios",
) {
  const frame = tree.safeAreaFrame;
  const inset = tree.safeArea;
  const androidSpinner = platform === "android" && witness.host === "ActivityIndicatorView";
  const composeSpinners = androidSpinner ? androidComposeSpinners(tree.nodes ?? []) : undefined;
  const match = tree.nodes?.find((node) => {
    const { host, component, facePose, rect, hidden } = node;
    const matchesHost = androidSpinner
      ? host === "AndroidProgressBar" || composeSpinners?.has(node)
      : witness.host === undefined || host === witness.host;
    return (
      matchesHost &&
      frame &&
      rect &&
      !hidden &&
      rect.width > 0 &&
      rect.height > 0 &&
      (witness.component === undefined || component === witness.component) &&
      (witness.facePose === undefined || facePose === witness.facePose) &&
      rect.x >= frame.x + (inset?.left ?? 0) &&
      rect.y >= frame.y + (inset?.top ?? 0) &&
      rect.x + rect.width <= frame.x + frame.width - (inset?.right ?? 0) + 1 &&
      rect.y + rect.height <= frame.y + frame.height - (inset?.bottom ?? 0) + 1
    );
  });
  if (!match)
    throw new Error(
      `No visible rendered phone witness: ${witness.facePose ?? witness.component ?? witness.host}`,
    );
  return match.rect;
}
