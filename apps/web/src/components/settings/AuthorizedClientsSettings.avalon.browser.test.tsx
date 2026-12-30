import { RegistryProvider } from "@effect/atom-react";
import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { connectionAtomRuntime } from "../../connection/runtime";
import { CreatePairingLink } from "./AuthorizedClientsSettings";

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const environmentId = EnvironmentId.make("local");

const renderHeader = (localOnly: boolean) =>
  render(
    <CreatePairingLink
      environmentId={environmentId}
      onPairingLinkCreated={() => {}}
      delegatableScopes={[...AuthStandardClientScopes]}
      localOnly={localOnly}
    />,
  );

describe("Sharing & access says what it offers", () => {
  it("says a new link only works on this machine while only this machine can connect", async () => {
    await using screen = await renderHeader(true);
    await screen.getByRole("button", { name: "Create link" }).click();

    await expect
      .element(page.getByText(/this link works only in a browser or app on this machine/))
      .toBeVisible();
  });

  it("says nothing of the kind once other devices can connect", async () => {
    await using screen = await renderHeader(false);
    await screen.getByRole("button", { name: "Create link" }).click();

    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(page.getByText(/works only in a browser or app on this machine/).query()).toBeNull();
  });

  it("hides the local-only note when the host reports a public address", async () => {
    const publicEnv = EnvironmentId.make("public-host");
    const orgId = AvalonOrgId.make("org-1");
    const me = {
      orgId,
      personId: AvalonPersonId.make("owner-1"),
      access: "owner" as const,
      publicUrl: "https://h01.example.org",
    };
    await using screen = await render(
      <RegistryProvider
        initialValues={[
          Atom.initialValue(avalonDirectoryOrgsAtom(publicEnv), [orgId]),
          Atom.initialValue(
            avalonTeamAccessAtom(connectionAtomRuntime, publicEnv, orgId),
            AsyncResult.success(me),
            { skipInitialRun: true },
          ),
        ]}
      >
        <CreatePairingLink
          environmentId={publicEnv}
          onPairingLinkCreated={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
          localOnly
        />
      </RegistryProvider>,
    );
    await screen.getByRole("button", { name: "Create link" }).click();

    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(page.getByText(/works only in a browser or app on this machine/).query()).toBeNull();
  });
});
