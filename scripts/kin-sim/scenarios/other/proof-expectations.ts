import type { Page } from "playwright-core";

export async function assertWebState(page: Page, id: string) {
  if (id.startsWith("other.agent-page.")) {
    const dialog = page.getByRole("dialog", { name: "Finance", exact: true });
    await dialog.waitFor();
    const retry = dialog.getByRole("button", { name: "Try again", exact: true });
    if (id.endsWith(".busy") || id.endsWith(".offline")) await retry.waitFor();
    else await retry.waitFor({ state: "hidden" });
  }
  if (id === "other.receipts.empty") {
    await page.getByRole("button", { name: /^Receipts/ }).waitFor({ state: "hidden" });
  }
  if (id === "other.new-group.pending") {
    await page
      .getByRole("button", { name: "Create group", exact: true })
      .and(page.locator("[aria-busy=true]"))
      .waitFor();
    if (!(await page.getByRole("button", { name: "Cancel", exact: true }).isDisabled())) {
      throw new Error("Cancel should be disabled while Create group is in flight");
    }
  }
  const pendingButtons: Readonly<Record<string, ReadonlyArray<string>>> = {
    "other.agent-page.pause-pending": ["Pause Finance"],
    "other.goals.mark-reached-pending": ["Mark reached", "Remove goal"],
    "other.company-time-zone.pending": ["Use UTC"],
    "other.company-brand.saving": ["Saving…"],
    "other.devices.link-pending": ["Link a device"],
  };
  for (const label of pendingButtons[id] ?? []) {
    if (!(await page.getByRole("button", { name: label, exact: true }).isDisabled())) {
      throw new Error(`${label} should be disabled while its write is in flight`);
    }
  }
  if (id === "other.goals.empty") {
    await page.getByRole("button", { name: /^Goals/ }).waitFor({ state: "hidden" });
  }
}
