import type { PhonePlatform } from "./platform.ts";
import type { TextSize } from "../capture/phone.ts";
import type { Theme } from "../types.ts";

type Frame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type RenderedNode = {
  readonly host: string;
  readonly component?: string;
  readonly hidden?: boolean;
  readonly rect?: Frame | null;
};

export type RenderedPhoneWitness =
  | { readonly host: string; readonly component?: string }
  | { readonly host?: string; readonly component: string };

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
  const expectedHost =
    platform === "android" && witness.host === "ActivityIndicatorView"
      ? "AndroidProgressBar"
      : witness.host;
  const match = tree.nodes?.find(
    ({ host, component, rect, hidden }) =>
      frame &&
      rect &&
      !hidden &&
      rect.width > 0 &&
      rect.height > 0 &&
      (expectedHost === undefined || host === expectedHost) &&
      (witness.component === undefined || component === witness.component) &&
      rect.x >= frame.x + (inset?.left ?? 0) &&
      rect.y >= frame.y + (inset?.top ?? 0) &&
      rect.x + rect.width <= frame.x + frame.width - (inset?.right ?? 0) + 1 &&
      rect.y + rect.height <= frame.y + frame.height - (inset?.bottom ?? 0) + 1,
  );
  if (!match)
    throw new Error(`No visible rendered phone witness: ${witness.component ?? witness.host}`);
  return match.rect;
}
