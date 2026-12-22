import "~/index.css";

import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: ((environments: ReadonlyArray<{ environmentId: string }>) =>
    new Set(environments.map(({ environmentId }) => environmentId))) as never,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: vi.fn(() => vi.fn()) as never,
}));
vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => {
    const environment = {
      environmentId: "env",
      label: "Build workstation",
      serverConfig: {
        keybindings: compileResolvedKeybindingsConfig([]),
        keybindingsConfigPath: null,
        availableEditors: [],
      },
    };
    return {
      scope: { kind: "environment" },
      environment,
      environments: [environment],
      connectedEnvironments: [environment],
      targets: [],
      target: null,
    };
  }) as never,
}));

import { KeybindingsSettingsPanel } from "./KeybindingsSettings";

function overlaps(a: DOMRect, b: DOMRect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

it("at phone width, an unknown condition's warning never covers the When editor", async () => {
  await page.viewport(390, 844);
  await using screen = await render(<KeybindingsSettingsPanel />);
  await screen.getByRole("button", { name: "Edit when clause for Terminal: Close" }).click();
  const expression = screen.getByRole("textbox", { name: "When expression" });
  await expression.fill("madeUpFocus");

  const note = page.getByText(/does not recognize this condition yet/);
  await expect.element(note).toBeVisible();
  const warning = page.getByLabelText("Unknown condition: madeUpFocus").first();
  await userEvent.hover(warning);
  await expect.element(note).toBeVisible();

  const editor = (expression.element() as HTMLElement).closest(
    "[data-slot=popover-popup], [role=dialog]",
  ) as HTMLElement;
  const covered = [
    expression.element(),
    ...editor.querySelectorAll("button, [role=combobox], input"),
  ].map((element) => element.getBoundingClientRect());
  for (const shown of document.querySelectorAll("[data-slot=tooltip-popup]")) {
    const box = shown.getBoundingClientRect();
    if (box.width === 0) continue;
    for (const control of covered) expect(overlaps(box, control)).toBe(false);
  }
  const noteBox = (note.element() as HTMLElement).getBoundingClientRect();
  expect(editor.contains(note.element())).toBe(true);
  expect(noteBox.right).toBeLessThanOrEqual(390);
});
