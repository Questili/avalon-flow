import { RegistryProvider } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Effect from "effect/Effect";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import type { AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import type { EnvironmentPresentation } from "../../state/environments";
import { AvalonProvidersPage } from "./AvalonProvidersPage";

const providers = ["claudeAgent", "codex", "antigravity", "opencode"].map(
  (driver): ServerProvider => ({
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: driver !== "antigravity",
    installed: driver !== "opencode",
    version: null,
    status: "warning",
    auth: { status: "unauthenticated" },
    checkedAt: "2026-10-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    // A cached snapshot from before the host policy changed can still offer sign-in.
    setup: { canInstall: true, canAuthenticate: true, apiKey: "optional", fenced: true },
  }),
);
const environmentId = EnvironmentId.make("remote");
const environment = {
  environmentId,
  label: "Remote",
  serverConfig: {
    managedPolicy: { organization: "Test", lockedSettings: [], limits: { apiKeyOnly: true } },
  },
  connection: { phase: "connected" },
} as unknown as EnvironmentPresentation;

function setup(manage: boolean, shown = providers) {
  const session: AuthSessionState = {
    authenticated: true,
    scopes: manage ? ["providers:manage"] : [],
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test-session",
    },
  };
  const spies = new DisposableStack();
  spies.use(
    vi
      .spyOn(environmentSession, "sessionStateAtom")
      .mockReturnValue(Atom.make(AsyncResult.success(session))),
  );
  spies.use(vi.spyOn(serverEnvironment, "providersValueAtom").mockReturnValue(Atom.make(shown)));
  spies.use(
    vi
      .spyOn(serverEnvironment, "providerInstallState")
      .mockReturnValue(Atom.make(AsyncResult.initial())),
  );
  return spies;
}

function page() {
  return (
    <RegistryProvider
      initialValues={[
        Atom.initialValue(
          serverEnvironment.configValueAtom(environmentId),
          environment.serverConfig,
        ),
        Atom.initialValue(
          serverEnvironment.settingsValueAtom(environmentId),
          DEFAULT_SERVER_SETTINGS,
        ),
      ]}
    >
      <AvalonProvidersPage environment={environment} />
    </RegistryProvider>
  );
}

it("lets the owner install, enable and save a key without exposing subscription sign-in", async () => {
  using _state = setup(true);
  using install = vi.spyOn(serverEnvironment.startProviderInstall, "run").mockReturnValue(
    Effect.succeed({
      driver: ProviderDriverKind.make("opencode"),
      operationId: "install",
      phase: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      version: null,
      installedVersion: null,
      canRemove: false,
      message: null,
    }),
  );
  using mutate = vi
    .spyOn(serverEnvironment.mutateProviderInstance, "run")
    .mockReturnValue(Effect.succeed(DEFAULT_SERVER_SETTINGS));
  await using screen = await render(page());
  await expect.element(screen.getByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Install" }).click();
  expect(install).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: { instanceId: "opencode" },
  });
  await screen.getByRole("button", { name: "Turn on" }).click();
  expect(mutate).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: ProviderInstanceId.make("antigravity"),
        instance: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
      },
    },
  });
  const url = screen.getByLabelText("Custom base URL (optional)").first();
  const key = screen.getByLabelText("API key").first();
  await expect.element(key).toHaveAttribute("type", "password");
  await userEvent.fill(key, "fake-test-key");
  await userEvent.fill(url, "http://example.test/v1");
  const save = screen.getByRole("button", { name: "Save" }).first();
  await expect.element(save).toBeDisabled();
  await userEvent.fill(url, "https://gateway.example.test:8443");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Use an HTTPS URL with a public domain name on port 443.");
  await expect.element(save).toBeDisabled();
  await userEvent.fill(url, "https://example.test/v1");
  await save.click();
  await expect.element(key).toHaveValue("");
  expect(mutate).toHaveBeenLastCalledWith(expect.anything(), {
    environmentId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: "claudeAgent",
        instance: {
          driver: "claudeAgent",
          environment: [
            { name: "AVALON_PROVIDER_API_KEY", value: "fake-test-key", sensitive: true },
            {
              name: "AVALON_PROVIDER_BASE_URL",
              value: "https://example.test/v1",
              sensitive: false,
            },
          ],
        },
      },
    },
  });
});

it("keeps a new key typed while the models load, and asks before leaving it", async () => {
  using _state = setup(true, [
    { ...providers[0]!, setup: { ...providers[0]!.setup!, apiKey: "configured" } },
  ]);
  let loaded = () => {};
  const loading = new Promise<void>((resolve) => (loaded = resolve));
  using load = vi
    .spyOn(serverEnvironment.refreshProviders, "run")
    .mockReturnValue(Effect.promise(() => loading.then(() => ({ providers: [] }))));
  await using screen = await render(page(), { router: "/avalon" });
  const key = screen.getByLabelText("API key");
  await userEvent.fill(key, "fake-test-key");
  await screen.getByRole("button", { name: "Load models" }).click();
  expect(load).toHaveBeenCalledOnce();
  screen.router!.history.push("/avalon/elsewhere");
  await browserPage.getByRole("button", { name: "Keep editing" }).click();
  loaded();
  await expect.element(key).toBeEnabled();
  await expect.element(key).toHaveValue("fake-test-key");
});

it("keeps provider changes out of read-only sessions", async () => {
  using _state = setup(false);
  await using screen = await render(page());
  await expect.element(screen.getByText("Not installed")).toBeInTheDocument();
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
  await expect.element(screen.getByLabelText("API key")).not.toBeInTheDocument();
});
