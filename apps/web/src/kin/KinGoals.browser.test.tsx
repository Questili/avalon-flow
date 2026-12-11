import { KIN_GOALS } from "@t3tools/client-runtime/kin/kinAttention";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinGoals } from "./KinGoals";

vi.mock(import("./useKinPins"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinPinActions: (() => ({ canPin: false })) as never,
}));
vi.mock(import("./KinCountryFirst"), async (importOriginal) => ({
  ...(await importOriginal()),
  KinCountryFirstField: ((props: { readonly children: React.ReactNode }) =>
    props.children) as never,
}));

it("opens the goal form from an empty Goals section", async () => {
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <KinGoals
        environmentId={EnvironmentId.make("env-1")}
        orgId={KinOrgId.make("org-1")}
        goals={{ state: { _tag: "ready", value: { goals: [] } }, canSave: true } as never}
      />
    </AppAtomRegistryProvider>,
  );
  await userEvent.click(page.getByRole("button", { name: KIN_GOALS.add }));
  await expect.element(page.getByLabelText(KIN_GOALS.name)).toBeVisible();
});
