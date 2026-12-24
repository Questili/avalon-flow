import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

const shown = vi.hoisted(() => ({ host: "env-1", changed: () => {} }));

// The company's host after its connection dropped: its last answer is still known.
vi.mock(import("./useAvalonHost"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await importOriginal()),
    useAvalonHost: () =>
      ({
        _tag: "host",
        environmentId: useSyncExternalStore(
          (changed) => {
            shown.changed = changed;
            return () => {};
          },
          () => shown.host,
        ),
        connected: false,
        probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "p-owner" }] } },
      }) as never,
  };
});

vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
  useAvalonPlaceReach: () => null,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const allowed = A.make(true);
  const granted = <C extends object>(command: C) => ({ ...command, permissionAtom: () => allowed });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      memorySaveRules: granted(real.avalonClient.memorySaveRules),
    },
  };
});

// The page itself has its own tests; here it is only what the owner is typing into.
vi.mock("./settings/AvalonRulesPage", () => ({
  AvalonRulesPage: () => <textarea aria-label="Standing rules" />,
}));

import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonSettingsModalHost } from "./settings/AvalonSettingsModalFrame";

describe("Avalon's Settings while its host is offline", () => {
  it("stays open on the page being typed into, with the typing kept", async () => {
    await using _screen = await render(
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>,
      { router: "/avalon?settings=rules" },
    );
    const rules = page.getByRole("textbox", { name: "Standing rules" });
    await expect.element(rules).toBeVisible();
    await userEvent.fill(rules.element(), "Invented rule: mine.");
    await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect.element(rules).toHaveValue("Invented rule: mine.");
    expectAvalonScreenAccessible();

    // Another host's company takes over, under the same company id: nothing typed goes along.
    using _usual = { [Symbol.dispose]: () => void (shown.host = "env-1") };
    shown.host = "env-2";
    shown.changed();
    await expect.element(rules).toHaveValue("");
  });
});

describe("This computer in Avalon's Settings", () => {
  const open = async () => {
    const screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <AvalonSettingsModalHost />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=profile" },
    );
    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await expect.element(page.getByRole("link", { name: "AI accounts" })).toBeVisible();
    return screen;
  };
  const developerPages = ["Keyboard shortcuts", "Environments", "All app settings"];

  it("keeps pages only a developer reads out of the list", async () => {
    await using _screen = await open();
    for (const name of developerPages)
      expect(page.getByRole("link", { name }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("link", { name: "Maintenance" })).toBeVisible();
  });
});
