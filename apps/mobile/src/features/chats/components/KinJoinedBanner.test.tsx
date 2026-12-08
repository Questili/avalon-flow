import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const text = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  useWindowDimensions: () => ({ fontScale: text.fontScale }),
}));
vi.mock("../../../components/ui/Notice", () => ({
  Notice: (props: Props) => (
    <section aria-label={props.message as string}>
      {props.action === undefined ? null : (
        <button type="button">{(props.action as { label: string }).label}</button>
      )}
    </section>
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: Props) => <button type="button">{props.label as string}</button>,
}));

import { KinJoinedBanner } from "./KinJoinedBanner";

/** Where Change name sits: inside the notice, beside the message, or under it. */
function changeName(fontScale: number): "beside" | "under" | null {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  text.fontScale = fontScale;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(<KinJoinedBanner name="Zoya Sheikh" onKeep={() => {}} onChange={() => {}} />),
  );
  const button = [...container.querySelectorAll("button")].find(
    (one) => one.textContent === "Change name",
  );
  const where = button === undefined ? null : button.closest("section") ? "beside" : "under";
  expect(container.querySelector("section")?.getAttribute("aria-label")).toBe(
    "Joined as Zoya Sheikh",
  );
  act(() => root.unmount());
  return where;
}

it("keeps Change name beside the name at the default size", () => {
  expect(changeName(1)).toBe("beside");
});

it("puts Change name under the notice when text is set larger, so the name stays whole", () => {
  expect(changeName(2)).toBe("under");
});
