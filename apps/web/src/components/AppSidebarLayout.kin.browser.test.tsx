import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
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
    // A loaded runner can take over a second to mount the dialog; the default wait is one second.
    const dialog = await vi.waitFor(
      () => screen.getByRole("dialog", { name: "New task" }).element(),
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
