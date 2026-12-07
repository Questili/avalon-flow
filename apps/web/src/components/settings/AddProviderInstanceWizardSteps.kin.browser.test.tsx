import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ACP_REGISTRY_WIZARD_STEPS } from "./AddProviderInstanceDialog.logic";
import { AddProviderInstanceWizardSteps } from "./AddProviderInstanceWizardSteps";

it.each([
  { steps: undefined, names: ["Provider", "Identity", "Config"] },
  { steps: ACP_REGISTRY_WIZARD_STEPS, names: ["Provider", "Identity", "Sign in"] },
])("at phone width every step name stays readable: $names", async ({ steps, names }) => {
  await page.viewport(390, 844);
  // The dialog's panel at 390: 16px page margin and 24px panel padding each side.
  await using screen = await render(
    <div className="w-[310px]">
      <AddProviderInstanceWizardSteps
        currentStep={1}
        summaries={["Codex", null, null]}
        instanceIdError={null}
        {...(steps === undefined ? {} : { steps })}
        onNavigation={() => {}}
      />
    </div>,
  );

  for (const name of names) {
    const label = screen.getByText(name, { exact: true });
    await expect.element(label).toBeVisible();
    const element = label.element() as HTMLElement;
    expect(element.scrollWidth, `"${name}" is cut off`).toBeLessThanOrEqual(element.clientWidth);
  }
});
