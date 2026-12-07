import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Insets = { top?: number; bottom?: number };
const platform = { OS: "android" as "android" | "ios" };
const segments: Array<{ readonly minHeight: number; readonly hitSlop?: Insets }> = [];
const boxes: Array<{ readonly paddingVertical?: number; readonly minHeight?: number }> = [];
const labels: Array<{
  readonly numberOfLines?: number;
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
}> = [];

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false },
  get Platform() {
    return platform;
  },
  useWindowDimensions: () => ({ width: 360, height: 800, fontScale: 1 }),
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly style: { minHeight: number };
    readonly hitSlop?: Insets;
  }) => {
    segments.push({ minHeight: props.style.minHeight, hitSlop: props.hitSlop });
    return <div>{props.children}</div>;
  },
  View: (props: {
    readonly children?: ReactNode;
    readonly style?: { paddingVertical?: number; minHeight?: number };
  }) => {
    if (props.style !== undefined) boxes.push(props.style);
    return <div>{props.children}</div>;
  },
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
  AppText: (props: {
    readonly children?: ReactNode;
    readonly numberOfLines?: number;
    readonly adjustsFontSizeToFit?: boolean;
  }) => {
    labels.push(props);
    return <span>{props.children}</span>;
  },
}));
vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 14, lineHeight: 19 }),
}));
vi.mock("./useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "light", colors: {}, themeId: "default" }),
}));

import { SegmentedControl } from "./SegmentedControl.shared";
import { segmentRows } from "./segmentFit";

const TOUCH = { android: 48, ios: 44 } as const;

describe.each(["android", "ios"] as const)("on %s", (os) => {
  it.each(["compact", "default"] as const)(
    "a %s segment reaches a full target and the control draws no taller than its track",
    (size) => {
      platform.OS = os;
      segments.length = 0;
      boxes.length = 0;
      labels.length = 0;
      renderToStaticMarkup(
        <SegmentedControl
          size={size === "compact" ? "compact" : undefined}
          options={[
            { value: "mine", label: "Mine" },
            { value: "team", label: "Everyone · 3" },
          ]}
          selected="mine"
          onSelect={() => {}}
        />,
      );
      expect(segments).toHaveLength(2);
      for (const segment of segments) {
        const reach =
          segment.minHeight + (segment.hitSlop?.top ?? 0) + (segment.hitSlop?.bottom ?? 0);
        expect(reach).toBeGreaterThanOrEqual(TOUCH[os]);
      }
      // The touch area is slop, not padding: a screen's layout keeps the control's drawn height.
      expect(boxes.filter((box) => (box.paddingVertical ?? 0) > 0)).toEqual([]);
      // One line that shrinks no smaller than a caption (12 of a 14-point label).
      for (const label of labels) {
        expect(label).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
        expect((label.minimumFontScale ?? 0) * 14).toBeGreaterThanOrEqual(12);
      }
    },
  );
});

describe("labels that don't fit at the floor", () => {
  const options = (labels: ReadonlyArray<string>) => labels.map((label) => ({ label }));

  it("keeps short labels on one row", () => {
    expect(segmentRows(options(["Clients", "Deals", "Projects"]), 330, 14)).toHaveLength(1);
  });

  it("stacks long ones on two rows rather than shrink them past the floor", () => {
    // Russian Everyone and Changes in a three-segment bar on a 360 dp phone at 2x text.
    const rows = segmentRows(options(["Мои", "Все пользователи", "Нужны изменения"]), 330, 28);
    expect(rows.map((row) => row.length)).toEqual([2, 1]);
  });
});
