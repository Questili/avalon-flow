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
  readonly text?: string;
  readonly label?: string;
  readonly rect?: Frame | null;
};

export type RenderedPhoneWitness = (
  | { readonly host: string }
  | { readonly component: string }
  | { readonly text: string }
  | { readonly label: string }
) & {
  readonly host?: string;
  readonly component?: string;
  readonly text?: string;
  readonly label?: string;
  readonly minimumHeight?: number;
};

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
) {
  const frame = tree.safeAreaFrame;
  const inset = tree.safeArea;
  const match = tree.nodes?.find(
    ({ host, component, rect, hidden, text, label }) =>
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
      rect.x >= frame.x + (inset?.left ?? 0) &&
      rect.y >= frame.y + (inset?.top ?? 0) &&
      rect.x + rect.width <= frame.x + frame.width - (inset?.right ?? 0) + 1 &&
      rect.y + rect.height <= frame.y + frame.height - (inset?.bottom ?? 0) + 1,
  );
  if (!match)
    throw new Error(
      `No visible rendered phone witness: ${witness.text ?? witness.label ?? witness.component ?? witness.host}`,
    );
  return match.rect;
}
