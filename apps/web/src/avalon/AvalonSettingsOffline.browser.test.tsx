import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

const shown = vi.hoisted(() => ({ host: "env-1", hears: new Set<() => void>(), owner: true }));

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
            shown.hears.add(changed);
            return () => shown.hears.delete(changed);
          },
          () => shown.host,
        ),
        connected: false,
        probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "p-owner" }] } },
      }) as never,
  };
});

vi.mock("./avalonPlacesAtom", async () => {
  const { Atom: A } = await import("effect/reactivity");
  const runsIt = A.make(true);
  const doesNot = A.make(false);
  return { avalonOwnerLevelHereAtom: () => (shown.owner ? runsIt : doesNot) };
});

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult: R, Atom: A } = await import("effect/reactivity");
  const people = A.make(
    R.success({
      ownerPersonId: "p-rhea",
      profiles: [{ personId: "p-rhea", displayName: "Rhea Kapoor" }],
    }),
  );
  const allowed = A.make(true);
  const refused = A.make("refused" as const);
  const granted = <C extends object>(command: C) => ({ ...command, permissionAtom: () => allowed });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      profiles: () => people as never,
      memorySaveRules: granted(real.avalonClient.memorySaveRules),
      inviteCreate: {
        ...real.avalonClient.inviteCreate,
        permissionStateAtom: () => refused,
      },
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
    for (const changed of shown.hears) changed();
    await expect.element(rules).toHaveValue("");
  });
});

const openSettings = (address: string) =>
  render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
    { router: address },
  );

describe("Settings' menu", () => {
  it("says who to ask for a page this person can't open, and never opens another", async () => {
    using _usual = { [Symbol.dispose]: () => void (shown.owner = true) };
    shown.owner = false;
    await using _screen = await openSettings("/avalon?settings=team");
    await expect.element(page.getByText("You don't have access to Team")).toBeVisible();
    await expect.element(page.getByText(/Rhea Kapoor runs the company/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Profile" })).toBeVisible();
    expect(page.getByRole("button", { name: "Team" }).elements()).toHaveLength(0);
    expect(document.querySelector("[aria-current=page][data-avalon-settings-section]")).toBeNull();
  });

  it("finds a setting by typing and lands on it from the keyboard", async () => {
    await using screen = await openSettings("/avalon?settings=guides");
    const search = page.getByRole("combobox", { name: "Search settings" });
    await userEvent.fill(search, "backup nonsense");
    await expect.element(page.getByText("No settings found")).toBeVisible();
    // Escape clears the search and leaves Settings open.
    await userEvent.keyboard("{Escape}");
    await expect.element(search).toHaveValue("");
    await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

    await userEvent.fill(search, "dark mode");
    await expect
      .element(page.getByRole("option", { name: /Theme/ }))
      .toHaveAttribute("aria-selected", "true");
    expectAvalonScreenAccessible();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("avalon-theme")),
    );
    expect(screen.router!.state.location.searchStr).toContain("settings=appearance");
    // The menu is back, on the page that was opened.
    await expect
      .element(page.getByRole("button", { name: "Appearance" }))
      .toHaveAttribute("aria-current", "page");

    // Found again from the same page, it is marked again.
    await userEvent.fill(search, "dark mode");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("avalon-theme")),
    );
  });
});

describe("This computer in Avalon's Settings", () => {
  const open = async () => {
    const screen = await openSettings("/avalon?settings=profile");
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
