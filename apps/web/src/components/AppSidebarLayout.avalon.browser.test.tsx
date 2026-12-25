import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render } from "../../test/render";
import { avalonHostAtom } from "../avalon/useAvalonHost";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { dispatchMenuAction } from "../shortcuts/dispatcher";
import { AppSidebarLayout } from "./AppSidebarLayout";
import { Button } from "./ui/button";
import { Dialog, DialogPanel, DialogPopup, DialogTitle, DialogTrigger } from "./ui/dialog";

const toggleName = "Toggle main sidebar";

function Page() {
  return (
    <main>
      <h1>Tasks</h1>
      <Dialog>
        <DialogTrigger render={<Button />}>New task</DialogTrigger>
        <DialogPopup>
          <DialogTitle>New task</DialogTitle>
          <DialogPanel>
            <input aria-label="What needs doing" />
            <Button>Add task</Button>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </main>
  );
}

describe("the sidebar toggle at phone width", () => {
  it("is the first Tab stop, opens the sheet with focus inside, and takes focus back on Escape", async () => {
    await page.viewport(390, 800);
    await using screen = await render(
      <AppSidebarLayout>
        <Page />
      </AppSidebarLayout>,
    );
    const toggle = screen.getByRole("button", { name: toggleName }).element();

    await userEvent.tab();
    expect(document.activeElement).toBe(toggle);
    await userEvent.tab();
    expect(document.activeElement?.textContent).toBe("New task");

    await userEvent.tab({ shift: true });
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.activeElement?.closest('[data-mobile="true"]')).not.toBeNull(),
    );
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: toggleName }).element(),
      ),
    );
  });

  it("stays under a dialog's backdrop, and the dialog keeps focus", async () => {
    await page.viewport(390, 800);
    await using screen = await render(
      <AppSidebarLayout>
        <Page />
      </AppSidebarLayout>,
    );
    const toggle = screen.getByRole("button", { name: toggleName }).element();
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    // The dialog is drawn in a portal outside the render container, so it is found on the page.
    const dialog = await vi.waitFor(
      () => page.getByRole("dialog", { name: "New task" }).element(),
      { timeout: 10_000 },
    );

    const rect = toggle.getBoundingClientRect();
    const atToggle = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    expect(toggle.contains(atToggle)).toBe(false);

    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let step = 0; step < 6; step++) {
      await userEvent.tab();
      await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    }
    expect(document.activeElement).not.toBe(toggle);
  });
});

describe("the desktop app's Settings command", () => {
  const openAt = (path: string, host: AvalonHost) => {
    appAtomRegistry.ensureNode(avalonHostAtom).setInitialValue(host);
    return render(
      <AppAtomRegistryProvider>
        <AppSidebarLayout>
          <main />
        </AppSidebarLayout>
      </AppAtomRegistryProvider>,
      { router: path },
    );
  };
  const AVALON = {
    _tag: "host",
    environmentId: "env-1",
    connected: false,
    probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId: "org-1" }] } },
  } as unknown as AvalonHost;

  it("opens Avalon's Settings over Avalon, one step back from the page, and stays on an open page", async () => {
    await using screen = await openAt("/avalon", AVALON);
    const router = screen.router!;
    await act(() => dispatchMenuAction("open-settings"));
    await vi.waitFor(() => expect(router.state.location.href).toBe("/avalon?settings="));
    await act(() => router.history.back());
    await vi.waitFor(() => expect(router.state.location.href).toBe("/avalon"));

    await act(() => router.history.push("/avalon?settings=team"));
    await act(() => dispatchMenuAction("open-settings"));
    expect(router.history.location.href).toBe("/avalon?settings=team");
  });

  it.each([
    ["a coding thread", "/env-1/a-coding-thread", AVALON],
    ["a server without Avalon", "/avalon", { _tag: "none" } as AvalonHost],
  ])("opens the app's own settings from %s", async (_name, path, host) => {
    await using screen = await openAt(path, host);
    await act(() => dispatchMenuAction("open-settings"));
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/settings"));
  });
});
