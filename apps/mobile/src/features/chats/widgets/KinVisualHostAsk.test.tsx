import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KinChatError } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {children as ReactNode}
    </button>
  ),
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../lib/fontFamilies", () => ({ MOBILE_MONO_FONT_FAMILIES: { system: "Menlo" } }));

import { KinVisualHostAsk } from "./KinVisualHostAsk";

async function card(answer: () => Promise<{ readonly ok: true } | { readonly cause: unknown }>) {
  const asked: string[] = [];
  let declined = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <KinVisualHostAsk
        host="tiles.example.com"
        allow={(name) => {
          asked.push(name);
          return answer();
        }}
        onAllowed={() => {}}
        onDecline={() => (declined += 1)}
      />,
    ),
  );
  const buttons = () => [...host.querySelectorAll("button")].map((each) => each.textContent);
  return {
    host,
    asked,
    declined: () => declined,
    buttons,
    press: (text: string) =>
      act(async () =>
        [...host.querySelectorAll("button")].find((each) => each.textContent === text)!.click(),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("allows nothing until the reader has read the warning and confirmed it", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.host.textContent).toContain(`${KIN_CARD_COPY.asksToLoadFrom} tiles.example.com.`);
  await screen.press("Allow");
  expect(screen.asked).toEqual([]);
  // The phone's translated words are the shared English web shows.
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostTitle);
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
  expect(screen.buttons()).toEqual([KIN_CARD_COPY.visualAllowAll, "Cancel"]);
  await screen.press("Cancel");
  expect(screen.asked).toEqual([]);
  expect(screen.declined()).toBe(0);
  expect(screen.buttons()).toEqual(["Allow", "Not now"]);
  await screen.press("Allow");
  await screen.press("Allow for every visual");
  expect(screen.asked).toEqual(["tiles.example.com"]);
});

it("after a refusal says why and offers only Not now, never Allow again", async () => {
  await using screen = await card(async () => ({
    cause: new KinChatError({ reason: "not_allowed", message: "Only the owner can allow hosts." }),
  }));
  await screen.press("Allow");
  await screen.press("Allow for every visual");
  expect(screen.host.textContent).toContain("Only the owner can allow hosts.");
  expect(screen.buttons()).toEqual(["Not now"]);
  await screen.press("Not now");
  expect(screen.declined()).toBe(1);
});

it("after no answer offers Try again, which shows the warning again before asking", async () => {
  await using screen = await card(async () => ({ cause: new Error("socket closed") }));
  await screen.press("Allow");
  await screen.press("Allow for every visual");
  expect(screen.buttons()).toEqual(["Try again", "Not now"]);
  await screen.press("Try again");
  expect(screen.asked).toHaveLength(1);
  expect(screen.host.textContent).toContain("Allow this host for every visual?");
});
