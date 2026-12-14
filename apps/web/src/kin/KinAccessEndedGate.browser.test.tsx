import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
} from "@t3tools/client-runtime/connection";
import { kinSessionEnds } from "@t3tools/client-runtime/kin/kinSessionEnd";
import { environmentCatalog } from "../connection/catalog";
import { startKinSessionEnds } from "./kinSessionEnd";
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

it.each([
  ["en", "Your access to North Star Studio has ended", /ask them for a new join link/i],
  ["de", "Dein Zugriff auf North Star Studio ist beendet", /einen neuen Einladungslink/i],
] as const)(
  "replaces an open teammate view when company access ends (%s)",
  async (locale, heading, detail) => {
    const inbox = fixture.inbox as Atom.Writable<
      AsyncResult.AsyncResult<{ readonly access?: "ended" }>
    >;
    appAtomRegistry.set(inbox, AsyncResult.success({}));
    await using screen = await render(
      <AppAtomRegistryProvider>
        <KinLiveAccessEndedGate view={<main>Invented project detail</main>} />
      </AppAtomRegistryProvider>,
      { locale },
    );
    await expect.element(screen.getByText("Invented project detail")).toBeVisible();

    await act(() => appAtomRegistry.set(inbox, AsyncResult.success({ access: "ended" })));
    await expect.element(screen.getByRole("heading", { name: heading })).toBeVisible();
    await expect.element(screen.getByText(detail)).toBeVisible();
    await expect.element(screen.getByText("Invented project detail")).not.toBeInTheDocument();
  },
);

it("ends a rejected secondary session once without ending the primary or a transient disconnect", () => {
  const secondary = EnvironmentId.make("secondary");
  const primary = EnvironmentId.make("invented-host");
  const session = (id: EnvironmentId) => kinSessionEnds.namespaceOf(id).sessionId;
  const primarySession = session(primary);
  const previous = session(secondary);
  const state = appAtomRegistry.ensureNode(environmentCatalog.stateAtom(secondary));
  const catalog = appAtomRegistry.ensureNode(environmentCatalog.catalogValueAtom);
  appAtomRegistry.set(
    fixture.inbox as Atom.Writable<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>,
    AsyncResult.success({}),
  );
  catalog.setInitialValue({ isReady: true, entries: new Map([[secondary, {}]]) } as never);
  state.setInitialValue(
    AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "backoff" as const }),
  );
  startKinSessionEnds();
  expect(session(secondary)).toBe(previous);
  const rejected = () =>
    state.setInitialValue(
      AsyncResult.success({
        ...AVAILABLE_CONNECTION_STATE,
        phase: "blocked" as const,
        lastFailure: new ConnectionBlockedError({
          reason: "authentication",
          detail: "refused",
          hop: "server",
          sessionCredentialRejected: true,
        }),
      }),
    );
  rejected();
  expect(session(secondary)).not.toBe(previous);
  const ended = session(secondary);
  rejected();
  expect(session(secondary)).toBe(ended);
  expect(session(primary)).toBe(primarySession);
});
