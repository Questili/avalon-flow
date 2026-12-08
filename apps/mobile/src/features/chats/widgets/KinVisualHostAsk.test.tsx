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
vi.mock("../../../lib/fontFamilies", () => ({ MOBILE_MONO_FONT_FAMILIES: { system: "Menlo" } }));

import { KinVisualHostAsk } from "./KinVisualHostAsk";

async function card(
  answer: () => Promise<{ readonly ok: true } | { readonly cause: unknown }>,
  name = "tiles.example.com",
) {
  const asked: string[] = [];
  let declined = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <KinVisualHostAsk
        host={name}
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

it("shows the warning before the one tap that allows the host", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.host.textContent).toContain(`${KIN_CARD_COPY.asksToLoadFrom} tiles.example.com.`);
  // The phone's translated words are the shared English web shows.
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostTitle);
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
  expect(screen.buttons()).toEqual([KIN_CARD_COPY.visualAllowAll, "Not now"]);
  expect(screen.asked).toEqual([]);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
  expect(screen.declined()).toBe(0);
});

it("names a look-alike host the way it reads beside the address", async () => {
  await using screen = await card(async () => ({ ok: true }), "xn--pple-43d.com");
  expect(screen.host.textContent).toContain("xn--pple-43d.com");
  expect(screen.host.textContent).toContain("(shown as “аpple.com”)");
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
});

it("declines without allowing anything", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.press("Not now");
  expect(screen.declined()).toBe(1);
  expect(screen.asked).toEqual([]);
});

it("after a refusal says why and offers only Not now, never Allow again", async () => {
  await using screen = await card(async () => ({
    cause: new KinChatError({ reason: "not_allowed", message: "Only the owner can allow hosts." }),
  }));
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.host.textContent).toContain("Only the owner can allow hosts.");
  expect(screen.buttons()).toEqual(["Not now"]);
  await screen.press("Not now");
  expect(screen.declined()).toBe(1);
});

it("after no answer offers Try again, which asks again in one tap with the warning still shown", async () => {
  await using screen = await card(async () => ({ cause: new Error("socket closed") }));
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.buttons()).toEqual(["Try again", "Not now"]);
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
  await screen.press("Try again");
  expect(screen.asked).toEqual(["tiles.example.com", "tiles.example.com"]);
});
