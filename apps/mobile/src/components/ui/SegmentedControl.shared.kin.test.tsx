import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Insets = { top?: number; bottom?: number };
const platform = { OS: "android" as "android" | "ios" };
const segments: Array<{ readonly minHeight: number; readonly hitSlop?: Insets }> = [];
const boxes: Array<{ readonly paddingVertical?: number; readonly minHeight?: number }> = [];
type Label = {
  readonly children?: ReactNode;
  readonly numberOfLines?: number;
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
  readonly style?: { readonly color?: string; readonly fontSize?: number };
};
const labels: Label[] = [];
const screen = { fontScale: 1 };
// The control's own width, as its first layout reports it.
const laidOut = { width: 0 };

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: ((initial: unknown) =>
      typeof initial === "object" && initial !== null && "width" in initial
        ? [{ width: laidOut.width, height: 32 }, () => {}]
        : react.useState(initial)) as typeof react.useState,
  };
});

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false },
  get Platform() {
    return platform;
  },
  useWindowDimensions: () => ({ width: 360, height: 800, fontScale: screen.fontScale }),
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly style: { minHeight: number };
    readonly hitSlop?: Insets;
  }) => {
    segments.push({ minHeight: props.style.minHeight, hitSlop: props.hitSlop });
    return <div>{props.children}</div>;
  },
  View: (props: {
    readonly "aria-hidden"?: boolean;
    readonly children?: ReactNode;
    readonly style?: { paddingVertical?: number; minHeight?: number };
  }) => {
    if (props["aria-hidden"]) return null;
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
  AppText: (props: Label) => {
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
import { SEGMENT_LABEL_FLOOR, segmentRows } from "./segmentFit";

const TOUCH = { android: 48, ios: 44 } as const;

describe.each(["android", "ios"] as const)("on %s", (os) => {
  it.each(["compact", "default"] as const)(
    "a %s segment reaches a full target and the control draws no taller than its track",
    (size) => {
      platform.OS = os;
      screen.fontScale = 1;
      laidOut.width = 0;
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
    },
  );
});

/** What a label draws at: its own size if it set one, else the footnote's 14, times system text. */
const drawn = (label: Label) => (label.style?.fontSize ?? 14) * screen.fontScale;
function draw(width: number, fontScale: number, options: ReadonlyArray<string>) {
  platform.OS = "android";
  laidOut.width = width;
  screen.fontScale = fontScale;
  labels.length = 0;
  renderToStaticMarkup(
    <SegmentedControl
      options={options.map((label) => ({ value: label, label }))}
      selected={options[0]!}
      onSelect={() => {}}
    />,
  );
  return labels;
}

describe("a segment label's size on Android", () => {
  it("is main's 14 at normal text when the labels fit, with no shrink-to-fit asked of Android", () => {
    for (const label of draw(360, 1, ["Mine 6", "Team 6"])) {
      // Main drew the footnote as is: no size of its own and nothing that lets Android shrink it.
      expect(drawn(label)).toBe(14);
      expect(label.style).toEqual({ color: expect.any(String) });
      expect(label.adjustsFontSizeToFit).toBeUndefined();
      expect(label.minimumFontScale).toBeUndefined();
      expect(label.numberOfLines).toBe(1);
    }
  });

  it("is main's 14 before the control is laid out", () => {
    for (const label of draw(0, 1, ["Clients", "Deals", "Projects"])) expect(drawn(label)).toBe(14);
  });

  it("shrinks only a row that doesn't fit, and no smaller than a caption", () => {
    // Too long for one row in a narrow bar: two rows. The first row is still a little too wide
    // and shrinks, never below 12; "Tickets" alone on the second row keeps 14.
    const [first, second, alone] = draw(240, 1, ["Vue d’ensemble", "Vérifications", "Tickets"]);
    for (const label of [first!, second!]) {
      expect(drawn(label)).toBeLessThan(14);
      expect(drawn(label)).toBeGreaterThanOrEqual(14 * SEGMENT_LABEL_FLOOR - 0.001);
    }
    expect(drawn(alone!)).toBe(14);
  });

  it("stacks at the largest text, and each row's labels stay at or above the floor", () => {
    const stacked = draw(330, 2, ["Мои", "Все пользователи", "Нужны изменения"]);
    expect(stacked.map((label) => label.children)).toEqual([
      "Мои",
      "Все пользователи",
      "Нужны изменения",
    ]);
    for (const label of stacked) expect(drawn(label)).toBeGreaterThanOrEqual(12 * 2 - 0.001);
  });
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
