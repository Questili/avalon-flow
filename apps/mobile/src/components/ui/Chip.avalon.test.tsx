import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Insets = { top?: number; bottom?: number; left?: number; right?: number };
const pressed: Array<{ readonly hitSlop: number | Insets }> = [];

vi.mock("react-native", () => ({
  Pressable: (props: { readonly children?: ReactNode; readonly hitSlop: number | Insets }) => {
    pressed.push({ hitSlop: props.hitSlop });
    return <div>{props.children}</div>;
  },
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("expo-glass-effect", () => ({ GlassView: () => null }));
vi.mock("uniwind", () => ({ withUniwind: () => () => null }));
vi.mock("../../native/native-glass", () => ({ NATIVE_LIQUID_GLASS_SUPPORTED: false }));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));

import { Chip } from "./Chip";

// Measured on Android at the default text size (the first-time run): a small chip, `py-1`
// around a caption line, draws 23 tall; a default chip is at least `min-h-8`, 32.
const DRAWN = { small: 23, default: 32 } as const;

const reach = (slop: number | Insets, side: "top" | "bottom") =>
  typeof slop === "number" ? slop : (slop[side] ?? 0);

it.each(["small", "default"] as const)("gives a %s chip a touch area at least 44 tall", (size) => {
  pressed.length = 0;
  renderToStaticMarkup(<Chip size={size} label="Open" onPress={() => {}} />);
  const slop = pressed[0]?.hitSlop ?? 0;
  expect(DRAWN[size] + reach(slop, "top") + reach(slop, "bottom")).toBeGreaterThanOrEqual(44);
});

// T3 spaces its own sheet's wrapped rows closer than ours; its layout stays as T3 draws it.
const T3_ROWS = new Set(["features/threads/ComposerAddSecretSheet.tsx"]);
// Every other row of small tappable chips that wraps, anywhere in the app.
const src = NodeURL.fileURLToPath(new URL("../..", import.meta.url));
const wrappingRows = (function walk(dir: string): string[] {
  return NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(NodePath.join(dir, entry.name))
      : /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)
        ? [NodePath.join(dir, entry.name)]
        : [],
  );
})(src).flatMap((file) => {
  if (T3_ROWS.has(NodePath.relative(src, file))) return [];
  const text = NodeFS.readFileSync(file, "utf8");
  return [...text.matchAll(/<Chip\b/g)].flatMap((match) => {
    const props = text.slice(match.index, text.indexOf("/>", match.index));
    if (!props.includes('size="small"') || !props.includes("onPress")) return [];
    const rows = [
      ...text.slice(0, match.index).matchAll(/<View[^>]*className=(?:"([^"]*)"|\{cn\("([^"]*)")/g),
    ];
    const row = rows.at(-1);
    const className = row?.[1] ?? row?.[2] ?? "";
    return className.includes("flex-wrap")
      ? [{ where: `${NodePath.relative(src, file)}: ${className}`, className }]
      : [];
  });
});

/** The gap between wrapped rows, in points, from `gap-y-N` or `gap-N` (Tailwind's 4-point step). */
const rowGap = (className: string) => {
  const step =
    /(?:^|\s)gap-y-(\d+(?:\.\d+)?)(?:\s|$)/.exec(className) ??
    /(?:^|\s)gap-(\d+(?:\.\d+)?)(?:\s|$)/.exec(className);
  return step === null ? 0 : Number(step[1]) * 4;
};

it("keeps two wrapped rows of small chips from sharing a touch", () => {
  pressed.length = 0;
  renderToStaticMarkup(<Chip size="small" label="Open" onPress={() => {}} />);
  const slop = pressed[0]?.hitSlop ?? 0;
  expect(wrappingRows.length).toBeGreaterThan(0);
  const overlapping = wrappingRows.filter(({ className }) => {
    const gap = rowGap(className);
    // Row one spans 0..23 and reaches down by its slop; row two starts at 23 + gap and reaches up.
    const firstEnds = DRAWN.small + reach(slop, "bottom");
    const secondStarts = DRAWN.small + gap - reach(slop, "top");
    return firstEnds > secondStarts;
  });
  expect(overlapping.map(({ where }) => where)).toEqual([]);
});
