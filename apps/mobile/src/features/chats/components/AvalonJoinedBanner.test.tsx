import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const text = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Text: ({ children }: Props) => <span>{children}</span>,
  View: ({ children, className }: Props) => <div data-class={className as string}>{children}</div>,
  Pressable: ({ children, accessibilityLabel, onPress }: Props) => (
    <button type="button" aria-label={accessibilityLabel as string} onClick={onPress as () => void}>
      {children}
    </button>
  ),
  useWindowDimensions: () => ({ fontScale: text.fontScale }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { readonly name: string }) => <i data-symbol={name} />,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: Props) => <button type="button">{props.label as string}</button>,
}));

import { AvalonJoinedBanner } from "./AvalonJoinedBanner";

/** Where Change name sits: inside the aligned top row, or stacked cleanly below when text grows. */
function changeName(fontScale: number): "beside" | "under" | null {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  text.fontScale = fontScale;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(<AvalonJoinedBanner name="Zoya Sheikh" onKeep={() => {}} onChange={() => {}} />),
  );
  expect(container.textContent).toContain("Joined as Zoya Sheikh");
  const button = [...container.querySelectorAll("button")].find(
    (one) => one.textContent === "Change name",
  );
  const where =
    button === undefined
      ? null
      : button.closest('[data-class*="flex-row items-center"]')
        ? "beside"
        : "under";
  act(() => root.unmount());
  return where;
}

it("keeps Change name aligned beside the name at the default size", () => {
  expect(changeName(1)).toBe("beside");
});

it("puts Change name under the row when text is set larger, so the name stays whole", () => {
  expect(changeName(2)).toBe("under");
});
