import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { phone } = vi.hoisted(() => ({ phone: { grows: false } }));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: ({ children }: Props) => <div>{children}</div>,
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines, adjustsFontSizeToFit }: Props) => (
    <p
      data-lines={String(numberOfLines ?? "any")}
      data-shrinks={String(adjustsFontSizeToFit === true)}
    >
      {children}
    </p>
  ),
}));
vi.mock("../../../components/ui/ListToggleRow", () => ({
  ListToggleRow: ({ label }: Props) => <p data-row="beside">{String(label)}</p>,
}));
vi.mock("../../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({ accessibilityLabel }: Props) => (
    <input type="checkbox" aria-label={String(accessibilityLabel)} />
  ),
}));
vi.mock("./avalonTextGrows", () => ({ useAvalonTextGrows: () => phone.grows }));

import { AvalonWorkToggleRow } from "./AvalonWorkToggleRow";

const row = () =>
  renderToStaticMarkup(
    <AvalonWorkToggleRow label="Mute notifications" value={false} onValueChange={() => {}} />,
  );

it("set larger, puts the switch under its label, which keeps the chosen size and whole words", () => {
  phone.grows = false;
  expect(row()).toContain('data-row="beside"');
  phone.grows = true;
  const html = row();
  expect(html).not.toContain('data-row="beside"');
  expect(html).toContain('data-lines="any" data-shrinks="false">Mute notifications</p>');
  expect(html.indexOf("Mute notifications</p>")).toBeLessThan(html.indexOf("<input"));
  phone.grows = false;
});
