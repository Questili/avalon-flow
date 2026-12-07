import "~/index.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

// The company's host after its connection dropped: its last answer is still known.
vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHost: () =>
    ({
      _tag: "host",
      environmentId: "env-1",
      connected: false,
      probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "p-owner" }] } },
    }) as never,
}));

vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => true,
  useKinPlaceReach: () => null,
  useKinSeesClients: () => true,
}));

vi.mock(import("./useKinShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinSectionOn: () => true,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const allowed = A.make(true);
  const granted = <C extends object>(command: C) => ({ ...command, permissionAtom: () => allowed });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      recommendationAskAgain: granted(real.kinClient.recommendationAskAgain),
      memorySaveRules: granted(real.kinClient.memorySaveRules),
    },
  };
});

// The page itself has its own tests; here it is only what the owner is typing into.
vi.mock("./settings/KinRulesPage", () => ({
  KinRulesPage: () => <textarea aria-label="Standing rules" />,
}));

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { KinSettingsModalHost } from "./settings/KinSettingsModalFrame";

/** Outline, ring and border of the element and its ::after/::before, which is how focus shows here. */
function look(element: Element) {
  return ["", "::after", "::before"]
    .map((pseudo) => {
      const style = getComputedStyle(element, pseudo || null);
      return [
        style.outlineStyle,
        style.outlineWidth,
        style.outlineColor,
        style.boxShadow,
        style.borderColor,
      ].join(" ");
    })
    .join(" | ");
}

function rgb(color: string) {
  const canvas = document.createElement("canvas").getContext("2d")!;
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = canvas.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255] as const;
}

/** Text against what is painted behind it, translucent layers blended in. */
function contrast(element: Element) {
  const layers: Array<readonly [number, number, number, number]> = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = rgb(getComputedStyle(node).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] >= 1) break;
  }
  let under: readonly number[] = document.documentElement.classList.contains("dark")
    ? [0, 0, 0]
    : [255, 255, 255];
  for (const [r, g, b, a] of layers.reverse())
    under = [r, g, b].map((v, i) => v * a + under[i]! * (1 - a));
  const [r, g, b, a] = rgb(getComputedStyle(element).color);
  const text = [r, g, b].map((v, i) => v * a + under[i]! * (1 - a));
  const lum = (c: readonly number[]) => {
    const [x, y, z] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
  };
  const [hi, lo] = [lum(text), lum(under)].sort((p, q) => q - p);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("Settings for keyboard and eyes", () => {
  it("shows a visible focus mark on every stop, tabbing through Profile", async () => {
    await page.viewport(1440, 900);
    await using _screen = await render(
      <SidebarProvider>
        <KinSettingsModalHost />
      </SidebarProvider>,
      { router: "/kin?settings=profile" },
    );
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect.element(dialog).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Notifications", exact: true }))
      .toBeVisible();
    const seen = new Set<Element>();
    const bare: string[] = [];
    for (let step = 0; step < 80; step += 1) {
      await userEvent.tab();
      const focused = document.activeElement as HTMLElement | null;
      if (focused === null || !dialog.element().contains(focused)) continue;
      if (seen.has(focused)) break;
      seen.add(focused);
      const shown = look(focused);
      focused.blur();
      const resting = look(focused);
      focused.focus();
      if (shown === resting)
        bare.push(focused.getAttribute("aria-label") ?? focused.textContent ?? "");
    }
    expect(seen.size).toBeGreaterThan(15);
    expect(bare).toEqual([]);
  });

  it.each(["light", "dark"])(
    "keeps the section list and a segmented control at 4.5:1 in %s",
    async (theme) => {
      await page.viewport(1440, 900);
      document.documentElement.classList.toggle("dark", theme === "dark");
      using _theme = { [Symbol.dispose]: () => document.documentElement.classList.remove("dark") };
      await using _screen = await render(
        <SidebarProvider>
          <KinSettingsModalHost />
        </SidebarProvider>,
        { router: "/kin?settings=appearance" },
      );
      const notifications = page.getByRole("button", { name: "Notifications", exact: true });
      await expect.element(notifications).toBeVisible();
      const label = notifications.element().querySelector("span") ?? notifications.element();
      expect(contrast(label)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(page.getByRole("heading", { name: "You" }).element())).toBeGreaterThanOrEqual(
        4.5,
      );
      const unpicked = page
        .getByRole("group", { name: "Theme" })
        .element()
        .querySelector("[data-slot=toggle]:not([data-pressed])");
      expect(unpicked).not.toBeNull();
      expect(contrast(unpicked!)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
