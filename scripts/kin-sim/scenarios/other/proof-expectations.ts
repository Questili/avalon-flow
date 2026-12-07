import type { Page } from "playwright-core";

const pendingButtons: Readonly<Record<string, ReadonlyArray<string>>> = {
  "other.subscriptions.notice-undo-held": ["Undo"],
  "other.agent-page.model-pending": ["Medium", "Model"],
  "other.agent-page.pause-pending": ["Pause Finance"],
  "other.goals.mark-reached-pending": ["Mark reached", "Remove goal"],
  "other.company-time-zone.pending": ["Use UTC"],
  "other.company-brand.remove-logo-pending": ["Remove logo"],
  "other.templates.default-pending": ["Use for invoices"],
  "other.templates.undo-pending": ["Undo last change"],
  "other.company-brand.saving": ["Saving…"],
  "other.devices.link-pending": ["Link a device"],
  "other.waiting.answer-pending": ["Keep the date", "Move it one week"],
  "other.new-agent.pending": ["Create agent", "Cancel"],
  "other.group-sheet.rename-pending": ["Save name", "Cancel"],
  "other.credit-note.issue-pending": ["Issue", "Make its PDF"],
  "other.credit-note.void-pending": ["Void", "Make its PDF"],
  "other.credit-note.save-pending": ["Save draft", "Cancel"],
  "other.watch-line.look-pending": ["Look now", "Stop watching"],
};

function pendingWitness(id: string): ReadonlyArray<import("../../types.ts").WebAnchor> | undefined {
  if (id === "other.new-group.pending")
    return [{ target: "busy:Create group" }, { target: "button:Cancel", disabled: true }];
  if (id === "other.agent-sheet.mute-pending")
    return [{ target: "role:switch:Mute notifications", disabled: true, scroll: true }];
  if (id === "other.goals.edit-pin-pending")
    return [{ target: "Edit goal › button:Pin to a chat", disabled: true, scroll: true }];
  if (id === "other.confirm.restore-notes-pending")
    return [{ target: "button:Restore", disabled: true, scroll: true }];
  const buttons = pendingButtons[id];
  if (buttons?.length)
    return buttons.map((label) => ({ target: `button:${label}`, disabled: true, scroll: true }));
}

export async function assertWebState(page: Page, id: string) {
  if (id.startsWith("other.agent-page.")) {
    const dialog = page.getByRole("dialog", {
      name: id === "other.agent-page.lead-refused" ? "Agent" : "Finance",
      exact: true,
    });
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
  if (id === "other.credit-note.issue-pending" || id === "other.credit-note.void-pending") {
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  }
  if (id === "other.agent-sheet.mute-pending") {
    const mute = page.getByRole("switch", { name: "Mute notifications", exact: true });
    await mute.and(page.locator(":disabled, [aria-disabled=true]")).waitFor();
  }
  if (id.startsWith("other.nav.")) {
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-kin-destination="chats"]')).some((link) => {
        const rect = link.getBoundingClientRect();
        return rect.right > 0 && rect.left < innerWidth && rect.height > 0 && rect.top >= 0;
      }),
    );
  }
  if (id === "other.nav.files-not-ready") {
    await page.locator('[data-kin-destination="files"]').waitFor({ state: "hidden" });
  }
  if (id === "other.watch-line.no-watch") {
    await page.locator('[data-slot="kin-watch-line"]').waitFor({ state: "hidden" });
  }
  if (id === "other.kin-frame.no-chat") {
    const empty = page.getByText("No chat open", { exact: true });
    if (page.viewportSize()?.width === 390) {
      await page.getByRole("heading", { name: "Chats", exact: true }).waitFor();
      await empty.waitFor({ state: "hidden" });
    } else await empty.waitFor();
  }
  if (id === "other.company-brand.logo-loading") {
    await page
      .getByRole("region", { name: "Brand", exact: true })
      .locator('[data-slot="skeleton"]')
      .waitFor();
  }
  if (id === "other.company-brand.remove-logo-pending") {
    await page.getByRole("alertdialog", { name: "Remove the logo?" }).waitFor({ state: "hidden" });
  }
  if (id === "other.templates.undo-pending") {
    await page
      .getByRole("alertdialog", { name: "Undo this template's last change?" })
      .waitFor({ state: "hidden" });
  }
  if (id === "other.agent-face.live") {
    await page.locator("[data-kin-face]").filter({ visible: true }).first().waitFor();
  }
  if (id === "other.goals.edit-pin-pending") {
    await page
      .getByRole("dialog", { name: "Edit goal", exact: true })
      .getByRole("button", { name: "Pin to a chat", exact: true })
      .and(page.locator(":disabled"))
      .waitFor();
  }
  if (id === "other.confirm.restore-notes-pending") {
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    await page
      .getByRole("button", { name: "Restore", exact: true })
      .and(page.locator(":disabled"))
      .waitFor();
  }
  if (id === "other.waiting.dialog-retry") {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Try again", exact: true })
      .waitFor();
  }
  if (id === "other.since-looked.first-visit") {
    await page
      .getByRole("heading", { name: "Lumen Grove patient booking app", exact: true })
      .waitFor();
    await page.locator('[data-slot="kin-since-looked"]').waitFor({ state: "hidden" });
  }
  if (id === "other.attention.project-overflow") {
    await page
      .getByText("12 more open project reminders are not listed.", { exact: true })
      .and(page.locator("p"))
      .waitFor();
  }
  for (const label of pendingButtons[id] ?? []) {
    if (!(await page.getByRole("button", { name: label, exact: true }).isDisabled())) {
      throw new Error(`${label} should be disabled while its write is in flight`);
    }
  }
  if (id === "other.attention.empty" || id === "other.attention.got-it-pending") {
    await page.getByText("Needs attention", { exact: true }).waitFor({ state: "hidden" });
  }
  if (id === "other.goals.empty") {
    await page.getByRole("button", { name: /^Goals/ }).waitFor({ state: "hidden" });
  }
}

export function otherWebProof(id: string): import("../../types.ts").WebProof {
  const witness = pendingWitness(id);
  return {
    ...(id.startsWith("other.nav.")
      ? {
          before: [{ do: "check", anchor: { target: "role:button:Toggle main sidebar" } }],
          preparePage: async (page) => {
            const sidebar = page.getByRole("button", {
              name: "Toggle main sidebar",
              pressed: true,
            });
            if (await sidebar.isVisible()) await sidebar.click();
          },
        }
      : {}),
    check: (page) => assertWebState(page, id),
    ...(witness ? { witness } : {}),
    ...(id === "other.kin-frame.no-chat"
      ? {
          witness: [{ target: "text:No chat open" }],
          narrowWitness: [{ target: "role:heading:Chats" }],
        }
      : {}),
  };
}
