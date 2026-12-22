import { RegistryProvider } from "@effect/atom-react";
import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { connectionAtomRuntime } from "../../connection/runtime";
import { AuthorizedClientsHeaderAction, PairingClientsList } from "./AuthorizedClientsSettings";
import { FoldedSettingsSection } from "./FoldedSettingsSection";

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const environmentId = EnvironmentId.make("local");

const renderHeader = (localOnly: boolean) =>
  render(
    <AuthorizedClientsHeaderAction
      environmentId={environmentId}
      onPairingLinkCreated={() => {}}
      clientSessions={null}
      isRevokingOtherClients={false}
      onRevokeOtherClients={() => {}}
      delegatableScopes={[...AuthStandardClientScopes]}
      localOnly={localOnly}
    />,
  );

const session = (browser: string | undefined) => ({
  sessionId: AuthSessionId.make(`session-${browser ?? "none"}`),
  subject: "browser",
  scopes: [],
  method: "browser-session-cookie" as const,
  client: { deviceType: "desktop" as const, os: "macOS", ...(browser ? { browser } : {}) },
  issuedAt: "2026-12-01T09:00:00.000Z",
  expiresAt: "2027-01-01T09:00:00.000Z",
  lastConnectedAt: null,
  connected: false,
  current: false,
});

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
        <AuthorizedClientsHeaderAction
          environmentId={publicEnv}
          onPairingLinkCreated={() => {}}
          clientSessions={null}
          isRevokingOtherClients={false}
          onRevokeOtherClients={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
          localOnly
        />
      </RegistryProvider>,
    );
    await screen.getByRole("button", { name: "Create link" }).click();

    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(page.getByText(/works only in a browser or app on this machine/).query()).toBeNull();
  });

  it("calls a browser session a browser, and the desktop app the desktop app", async () => {
    await using _screen = await render(
      <PairingClientsList
        servedByEnvironment
        endpointUrl={null}
        endpoints={[]}
        defaultEndpointKey={null}
        isLoading={false}
        pairingLinks={[]}
        createdPairingCredentials={new Map()}
        sharedPairingLinkId={null}
        clientSessions={[session("Chrome"), session("Electron")]}
        revokingPairingLinkId={null}
        revokingClientSessionId={null}
        onRevokePairingLink={() => {}}
        onRevokeClientSession={() => {}}
        canRevoke
      />,
    );

    await expect
      .element(page.getByText("Browser · macOS · Chrome", { exact: false }))
      .toBeVisible();
    await expect
      .element(page.getByText("Desktop app · macOS · Electron", { exact: false }))
      .toBeVisible();
    expect(page.getByText(/^Desktop ·/).query()).toBeNull();
  });

  it("shows the whole client and link count at phone width", async () => {
    await page.viewport(390, 844);
    await using _screen = await render(
      <div className="w-[358px]">
        <FoldedSettingsSection
          id="authorized-clients"
          title="Authorized clients"
          summary="7 clients · 2 pairing links"
          control={<button type="button">Create link</button>}
        >
          <p>rows</p>
        </FoldedSettingsSection>
      </div>,
    );

    const summary = page.getByText("7 clients · 2 pairing links");
    await expect.element(summary).toBeVisible();
    const element = summary.element() as HTMLElement;
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
  });
});
