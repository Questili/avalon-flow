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
