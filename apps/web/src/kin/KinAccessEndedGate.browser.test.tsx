import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { KinLiveAccessEndedGate } from "./KinAccessEndedGate";
import "./kinClient";

const fixture = vi.hoisted(() => ({ inbox: undefined as unknown }));
vi.mock("./kinClient", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const inbox = Atom.make<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>(
    AsyncResult.initial(),
  );
  fixture.inbox = inbox;
  return { kinClient: { inbox: () => inbox } };
});
vi.mock("../state/primaryEnvironment", async () => {
  const { Atom } = await import("effect/reactivity");
  const { EnvironmentId } = await import("@t3tools/contracts");
  return { primaryEnvironmentIdAtom: Atom.make(EnvironmentId.make("invented-host")) };
});
vi.mock("./useKinHost", () => ({
  kinCachedOrgs: (environmentId: EnvironmentId) =>
    environmentId === "invented-host" ? { orgs: [{ name: "North Star Studio" }] } : null,
}));

it("replaces an open teammate view when company access ends", async () => {
  const inbox = fixture.inbox as Atom.Writable<
    AsyncResult.AsyncResult<{ readonly access?: "ended" }>
  >;
  appAtomRegistry.set(inbox, AsyncResult.success({}));
  await using screen = await render(
    <AppAtomRegistryProvider>
      <KinLiveAccessEndedGate view={<main>Invented project detail</main>} />
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText("Invented project detail")).toBeVisible();

  await act(() => appAtomRegistry.set(inbox, AsyncResult.success({ access: "ended" })));
  await expect
    .element(screen.getByRole("heading", { name: "Your access to North Star Studio has ended" }))
    .toBeVisible();
  await expect.element(screen.getByText(/ask them for a new join link/i)).toBeVisible();
  await expect.element(screen.getByText("Invented project detail")).not.toBeInTheDocument();
});
