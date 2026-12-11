import { EnvironmentId, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { KIN_PROJECTS } from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_WORK_FORM_COPY } from "@t3tools/client-runtime/kin/kinWorkForms";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinMilestoneDialog } from "./KinWorkForms";

const dialog = () => (
  <AppAtomRegistryProvider>
    <KinMilestoneDialog
      environmentId={EnvironmentId.make("env-1")}
      orgId={KinOrgId.make("ambermill")}
      project={KinRecordKey.make("P-1")}
      onSaved={() => {}}
      onOpenExisting={() => {}}
      onClose={() => {}}
    />
  </AppAtomRegistryProvider>
);

describe("Add milestone", () => {
  it("says what it waits on while the name is empty, and stops saying it once named", async () => {
    await using _screen = await render(dialog(), { router: "/kin/work" });
    const add = page.getByRole("button", { name: KIN_PROJECTS.addMilestone });
    await expect.element(add).toBeDisabled();
    await expect.element(page.getByText("Give it a name to add it.")).toBeVisible();
    await expect.element(add).toHaveAccessibleDescription("Give it a name to add it.");
    await userEvent.fill(
      page.getByRole("textbox", { name: KIN_WORK_FORM_COPY.project.name }),
      "Pilot clinics live",
    );
    await expect.element(add).toBeEnabled();
    await expect.element(page.getByText("Give it a name to add it.")).not.toBeInTheDocument();
  });
});
