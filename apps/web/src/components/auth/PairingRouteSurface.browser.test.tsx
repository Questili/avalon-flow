import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.connect }));
vi.mock("../../environments/primary", () => ({
  peekPairingTokenFromUrl: () => null,
  stripPairingTokenFromUrl: () => undefined,
  submitServerAuthCredential: () => Promise.resolve(),
}));
vi.mock("../../hostedPairing", () => ({
  readHostedPairingRequest: () => ({ host: "backend.example.com", token: "one-time", label: "" }),
}));

import { HostedPairingRouteSurface, PairingRouteSurface } from "./PairingRouteSurface";

it("sends a link's pairing code only after the user confirms the workspace", async () => {
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Connect workspace" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      host: "backend.example.com",
      pairingCode: "one-time",
    }),
  );
});

it("uses plain Avalon Flow copy without developer jargon on the pairing form", async () => {
  await using screen = await render(
    <PairingRouteSurface
      auth={{
        policy: "desktop-managed-local",
        bootstrapMethods: ["desktop-bootstrap", "one-time-token"],
        sessionMethods: ["browser-session-cookie"],
        sessionCookieName: "t3_session",
      }}
      onAuthenticated={() => undefined}
    />,
  );

  await expect.element(screen.getByText("Sign in to Avalon Flow")).toBeVisible();
  await expect.element(screen.getByLabelText("Pairing code")).toBeVisible();
  const text = document.body.textContent ?? "";
  expect(text).not.toContain("Pairing token");
  expect(text).not.toContain("this environment");
  expect(text).not.toContain("desktop-managed");
  expect(text).not.toContain("bootstrap credential");
});
