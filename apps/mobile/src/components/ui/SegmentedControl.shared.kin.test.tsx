import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Insets = { top?: number; bottom?: number };
const platform = { OS: "android" as "android" | "ios" };
const segments: Array<{ readonly minHeight: number; readonly hitSlop?: Insets }> = [];
const boxes: Array<{ readonly paddingVertical?: number; readonly minHeight?: number }> = [];
const labels: Array<{ readonly numberOfLines?: number; readonly adjustsFontSizeToFit?: boolean }> =
  [];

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
vi.mock("./useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "light", colors: {}, themeId: "default" }),
}));

import { SegmentedControl } from "./SegmentedControl.shared";

const TOUCH = { android: 48, ios: 44 } as const;

describe.each(["android", "ios"] as const)("on %s", (os) => {
  it.each(["compact", "default"] as const)(
    "a %s segment's touch area is a full target and lies inside the control's own box",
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
      // The outer box, then the 3px-padded track.
      const [outer, track] = boxes;
      const box = 2 * (outer?.paddingVertical ?? 0) + (track?.minHeight ?? 0);
      for (const segment of segments) {
        const reach =
          segment.minHeight + (segment.hitSlop?.top ?? 0) + (segment.hitSlop?.bottom ?? 0);
        expect(reach).toBeGreaterThanOrEqual(TOUCH[os]);
        // Android hands a touch outside the box to whatever is drawn after it, such as a list.
        expect(reach).toBeLessThanOrEqual(box);
      }
      // A label is one line that shrinks to fit, so "Everyone" never breaks mid-word.
      expect(labels).toEqual([
        expect.objectContaining({ numberOfLines: 1, adjustsFontSizeToFit: true }),
        expect.objectContaining({ numberOfLines: 1, adjustsFontSizeToFit: true }),
      ]);
    },
  );
});
