import { AVALON_GOALS } from "@t3tools/client-runtime/avalon/avalonAttention";
import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonGoals } from "./AvalonGoals";

vi.mock(import("./useAvalonPins"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonPinActions: (() => ({ canPin: false })) as never,
}));
vi.mock(import("./AvalonCountryFirst"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonCountryFirstField: ((props: { readonly children: React.ReactNode }) =>
    props.children) as never,
}));

it("opens the goal form from an empty Goals section", async () => {
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <AvalonGoals
        environmentId={EnvironmentId.make("env-1")}
        orgId={AvalonOrgId.make("org-1")}
        goals={{ state: { _tag: "ready", value: { goals: [] } }, canSave: true } as never}
      />
    </AppAtomRegistryProvider>,
  );
  await userEvent.click(page.getByRole("button", { name: AVALON_GOALS.add }));
  await expect.element(page.getByLabelText(AVALON_GOALS.name)).toBeVisible();
});
