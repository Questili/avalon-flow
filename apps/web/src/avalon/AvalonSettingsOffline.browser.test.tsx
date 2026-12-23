import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

// The company's host after its connection dropped: its last answer is still known.
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHost: () =>
    ({
      _tag: "host",
      environmentId: "env-1",
      connected: false,
      probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "p-owner" }] } },
    }) as never,
}));

vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
  useAvalonPlaceReach: () => null,
  useAvalonSeesClients: () => true,
}));

vi.mock(import("./useAvalonShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonSectionOn: () => true,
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

import { AVALON_SECTIONS_PAGE } from "@t3tools/client-runtime/avalon/avalonShell";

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
  });

  it("shows a page that once looked its host up itself, not a blank one", async () => {
    await using _screen = await render(
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>,
      { router: "/avalon?settings=sections" },
    );
    await expect.element(page.getByText(mSource(AVALON_SECTIONS_PAGE.intro))).toBeVisible();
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
