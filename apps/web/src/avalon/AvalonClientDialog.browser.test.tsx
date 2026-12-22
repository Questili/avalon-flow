import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({ ownerLevel: false }));

vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: (() => host.ownerLevel) as never,
  useAvalonPlaceReach: (() => ({ money: false, clients: true, docs: false })) as never,
}));

import { AVALON_WORK_FORM_COPY } from "@t3tools/client-runtime/avalon/avalonWorkForms";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonClientDialog } from "./AvalonWorkForms";

const newClient = () => (
  <AppAtomRegistryProvider>
    <AvalonClientDialog
      environmentId={EnvironmentId.make("env-1")}
      orgId={AvalonOrgId.make("ambermill")}
      editing={null}
      onSaved={() => {}}
      onOpenExisting={() => {}}
      onClose={() => {}}
    />
  </AppAtomRegistryProvider>
);

describe("a teammate's new client", () => {
  it("names under More details only what opens there, none of the owner level's fields", async () => {
    host.ownerLevel = false;
    await using _screen = await render(newClient(), { router: "/avalon/work" });
    const more = page.getByRole("button", { name: /More details/ });
    await expect
      .element(page.getByText(AVALON_WORK_FORM_COPY.party.moreDetailsTeammate, { exact: true }))
      .toBeVisible();
    await userEvent.click(more);
    await expect.element(page.getByRole("textbox", { name: "Came from" })).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Tags" })).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
    const { terms, address, taxNumber } = AVALON_WORK_FORM_COPY.party;
    for (const owners of [terms, address, taxNumber])
      expect(page.getByRole("textbox", { name: owners }).elements()).toHaveLength(0);
  });

  it("asks before Back throws away what was typed", async () => {
    await using screen = await render(newClient(), { router: "/avalon/work" });
    await userEvent.fill(page.getByRole("textbox", { name: "Client name" }), "Orbit");
    void screen.router!.navigate({ href: "/avalon" });
    const ask = page.getByRole("alertdialog", { name: "Discard what you typed?" });
    await expect.element(ask).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Keep editing" }));
    expect(screen.router!.state.location.pathname).toBe("/avalon/work");
    await expect.element(page.getByRole("textbox", { name: "Client name" })).toHaveValue("Orbit");
  });

  it("says a wrong email on the email field", async () => {
    await using _screen = await render(newClient(), { router: "/avalon/work" });
    await userEvent.fill(page.getByRole("textbox", { name: "Client name" }), "Orbit");
    await userEvent.fill(page.getByRole("textbox", { name: "Person's name" }), "Anita");
    const email = page.getByRole("textbox", { name: "Email" });
    await userEvent.fill(email, "anita at orbit");
    await userEvent.click(page.getByRole("button", { name: "Add a prospect" }));
    await expect.element(email).toHaveAccessibleDescription(/Enter an email like/);
    await expect.element(email).toHaveAttribute("aria-invalid", "true");
  });
});
