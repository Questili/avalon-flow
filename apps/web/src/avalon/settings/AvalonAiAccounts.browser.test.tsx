import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { AvalonAiAccountsPanel } from "./AvalonComputerPanels";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the socket is the only fake layer; the app opens its own.
vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("opens the account clicked, though Avalon Flow's Settings isn't T3's providers page", async () => {
  using _environment = installFakeEnvironment([], { providers: [CODEX_PROVIDER, CLAUDE_PROVIDER] });
  // The app connects the environment whose accounts the panel shows.
  await using _app = await openApp("/settings/about");
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <AvalonAiAccountsPanel environmentId={ENVIRONMENT_ID} orgId={AvalonOrgId.make("org-1")} />
    </AppAtomRegistryProvider>,
    { router: "/avalon?settings=providers" },
  );
  const claude = page
    .getByRole("navigation", { name: "Providers" })
    .getByRole("button", { name: /Claude/ });
  await expect.element(claude).not.toHaveAttribute("aria-current");
  // The app's own page lies over this panel, so the press goes to the row itself.
  await act(() => (claude.element() as HTMLElement).click());
  await expect.element(claude).toHaveAttribute("aria-current", "true");
});
