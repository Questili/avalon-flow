import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const platform = { OS: "android" as "android" | "ios" };
const drawn: Array<{ readonly paddingBottom: unknown }> = [];

vi.mock("react-native", () => ({
  StyleSheet: {
    flatten: (style: unknown) =>
      Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style,
  },
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: (props: {
    readonly children?: ReactNode;
    readonly contentContainerStyle?: { readonly paddingBottom?: unknown };
  }) => {
    drawn.push({ paddingBottom: props.contentContainerStyle?.paddingBottom });
    return <div>{props.children}</div>;
  },
}));
// The gesture bar's height as Android reports it; iOS's scroll view insets itself (useBarInset.ts).
vi.mock("../../../components/ui/useBarInset", () => ({
  useUnadjustedBottomInset: () => (platform.OS === "android" ? 24 : 0),
}));

import { KinScrollView } from "./KinScrollView";
import { KinTabContext } from "./KinTab";

const settings = { accessibilityLabel: "Settings", icon: "gearshape", onPress: () => {} } as const;

function paddingBottom(node: ReactNode) {
  drawn.length = 0;
  renderToStaticMarkup(node);
  return drawn[0]?.paddingBottom;
}

describe("KinScrollView", () => {
  it("clears Android's gesture bar under a pushed page's last row", () => {
    platform.OS = "android";
    expect(
      paddingBottom(<KinScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }} />),
    ).toBe(56);
    expect(paddingBottom(<KinScrollView contentContainerStyle={{ padding: 16 }} />)).toBe(40);
  });

  it("adds nothing on a tab, where the bottom bar takes that room", () => {
    platform.OS = "android";
    expect(
      paddingBottom(
        <KinTabContext value={{ bottomClearance: 0, settings }}>
          <KinScrollView contentContainerStyle={{ paddingBottom: 32 }} />
        </KinTabContext>,
      ),
    ).toBe(32);
  });

  it("adds nothing under a pinned footer, which clears the bar itself", () => {
    platform.OS = "android";
    expect(
      paddingBottom(<KinScrollView underFooter contentContainerStyle={{ paddingBottom: 32 }} />),
    ).toBe(32);
  });

  it("leaves iOS as it was", () => {
    platform.OS = "ios";
    expect(paddingBottom(<KinScrollView contentContainerStyle={{ paddingBottom: 32 }} />)).toBe(32);
  });
});
