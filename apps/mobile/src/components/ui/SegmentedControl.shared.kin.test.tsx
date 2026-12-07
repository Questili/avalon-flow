import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Insets = { top?: number; bottom?: number };
const platform = { OS: "android" as "android" | "ios" };
const segments: Array<{ readonly minHeight: number; readonly hitSlop?: Insets }> = [];

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false },
  get Platform() {
    return platform;
  },
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly style: { minHeight: number };
    readonly hitSlop?: Insets;
  }) => {
    segments.push({ minHeight: props.style.minHeight, hitSlop: props.hitSlop });
    return <div>{props.children}</div>;
  },
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: () => null },
  useAnimatedStyle: () => ({}),
  useDerivedValue: () => ({ value: 0 }),
  useReducedMotion: () => false,
  withTiming: (value: number) => value,
}));
vi.mock("./segmentedControlColors", () => ({
  segmentedControlColors: () => ({
    trackColor: "#000",
    selectedColor: "#fff",
    selectedTextColor: "#000",
    mutedColor: "#888",
  }),
}));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "light", colors: {}, themeId: "default" }),
}));

import { SegmentedControl } from "./SegmentedControl.shared";

describe.each(["android", "ios"] as const)("on %s", (os) => {
  it.each(["compact", "default"] as const)("a %s segment's touch area is 44 tall", (size) => {
    platform.OS = os;
    segments.length = 0;
    renderToStaticMarkup(
      <SegmentedControl
        size={size === "compact" ? "compact" : undefined}
        options={[
          { value: "mine", label: "Mine" },
          { value: "team", label: "Team" },
        ]}
        selected="mine"
        onSelect={() => {}}
      />,
    );
    expect(segments).toHaveLength(2);
    for (const segment of segments) {
      const reach = (segment.hitSlop?.top ?? 0) + (segment.hitSlop?.bottom ?? 0);
      expect(segment.minHeight + reach).toBeGreaterThanOrEqual(44);
    }
  });
});
