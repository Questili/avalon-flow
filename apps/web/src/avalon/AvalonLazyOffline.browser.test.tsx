import "~/index.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { commands, page } from "vite-plus/test/browser";

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    /** Defined in vite.config.ts. Fails requests for these paths like a dropped connection; [] restores. */
    routeOffline: (paths: ReadonlyArray<string>) => Promise<void>;
  }
}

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

// New agent opens from the lead form; the agent page, opened by the address, stays closed here.
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSearch: (() => false) as never,
}));

import { act, render } from "../../test/render";
import { dispatchCommandPalette, useCommandPaletteStore } from "../commandPaletteStore";
import { SidebarProvider } from "../components/ui/sidebar";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { CommandPalette } from "./AvalonCommandPalette";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { AvalonDialogsWhenOpen } from "./AvalonPage";
import { AvalonSettingsModalHost } from "./settings/AvalonSettingsModalFrame";

const FAILED = /This didn't load\./;
// Inside a modal still settling into place, a pointer click waits for it; a press doesn't.
const press = (name: string) =>
  act(() => (page.getByRole("button", { name, exact: true }).element() as HTMLElement).click());

// Each area's code is fetched for the first time here, with the network to it cut, as after a
// person's connection drops once the app has loaded; then the network comes back.
describe("Settings, the palette and New agent with the network cut", () => {
  it("Settings shows the error in its own frame, and opens once the network is back", async () => {
    await commands.routeOffline(["/src/avalon/AvalonSettingsView.tsx"]);
    await using _screen = await render(
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>,
      { router: "/avalon?settings=profile" },
    );
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect.element(dialog.getByText(FAILED)).toBeVisible();
    await press("Try again");
    await expect.element(dialog.getByText(FAILED)).toBeVisible();
    await commands.routeOffline([]);
    await press("Try again");
    await expect.element(dialog.getByRole("heading", { name: "Profile" })).toBeVisible();
  });

  it("the palette shows the error in its own frame, and opens once the network is back", async () => {
    await commands.routeOffline(["/src/components/CommandPalette.tsx"]);
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    await act(() => dispatchCommandPalette({ _tag: "SetOpen", open: true }));
    await expect.element(page.getByText(FAILED)).toBeVisible();
    await commands.routeOffline([]);
    await press("Try again");
    await expect.element(page.getByTestId("command-palette")).toBeVisible();
  });

  it("New agent says it didn't load, can be dismissed, and opens once the network is back", async () => {
    await commands.routeOffline(["/src/avalon/AvalonLeadDialog.tsx"]);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonDialogsWhenOpen />
      </AppAtomRegistryProvider>,
    );
    const open = () =>
      appAtomRegistry.set(avalonLeadFormAtom, {
        environmentId: "env-1",
        orgId: "org-1",
        lead: null,
      } as never);
    await act(open);
    await expect.element(page.getByText(FAILED)).toBeVisible();
    await press("Dismiss");
    await expect.element(page.getByText(FAILED)).not.toBeInTheDocument();
    expect(appAtomRegistry.get(avalonLeadFormAtom)).toBeNull();

    await act(open);
    await expect.element(page.getByText(FAILED)).toBeVisible();
    await commands.routeOffline([]);
    await press("Try again");
    await expect.element(page.getByRole("dialog", { name: "New agent" })).toBeVisible();
  });
});
