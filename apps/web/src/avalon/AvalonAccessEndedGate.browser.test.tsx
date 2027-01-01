import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
} from "@t3tools/client-runtime/connection";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { environmentCatalog } from "../connection/catalog";
import { startAvalonSessionEnds, syncAvalonOutboxIdentity } from "./avalonSessionEnd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { useEffect } from "react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { act, render } from "../../test/render";
import { PairingRouteSurface } from "../components/auth/PairingRouteSurface";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import {
  AvalonLiveAccessEndedGate,
  AvalonOwnerSessionGate,
  withAvalonAccessEndedGate,
} from "./AvalonAccessEndedGate";
import { avalonDraftAtom } from "./avalonDraft";
import { avalonPrimaryPersonChangedAtom } from "./avalonPrimaryAccessEnded";
import { rememberAvalonTeammate } from "./avalonTeammateMark";
import "./avalonClient";

const fixture = vi.hoisted(() => ({ inbox: undefined as unknown }));
vi.mock("./avalonClient", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const inbox = Atom.make<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>(
    AsyncResult.initial(),
  );
  fixture.inbox = inbox;
  return { avalonClient: { inbox: () => inbox } };
});
const primaryState = vi.hoisted(() => ({ atom: undefined as unknown }));
vi.mock("../state/primaryEnvironment", async () => {
  const { Atom } = await import("effect/reactivity");
  const { EnvironmentId } = await import("@t3tools/contracts/baseSchemas");
  const atom = Atom.make<EnvironmentId | null>(EnvironmentId.make("invented-host"));
  primaryState.atom = atom;
  return { primaryEnvironmentIdAtom: atom };
});
vi.mock("./useAvalonHost", () => ({
  avalonCachedOrgs: (environmentId: EnvironmentId) =>
    environmentId === "invented-host" ? { orgs: [{ name: "North Star Studio" }] } : null,
}));

it.each([
  ["en", "Your access to North Star Studio has ended", /ask them for a new invite link/i],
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
        <AvalonLiveAccessEndedGate
          view={<main>Invented project detail</main>}
          signedIn={async () => false}
        />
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

it("opens again instead of saying access ended while the host still has this browser signed in", async () => {
  const inbox = fixture.inbox as Atom.Writable<
    AsyncResult.AsyncResult<{ readonly access?: "ended" }>
  >;
  appAtomRegistry.set(inbox, AsyncResult.success({ access: "ended" }));
  // The second time, the page had already loaded again and still ended.
  for (const reopens of [true, false]) {
    const reopen = vi.fn(() => reopens);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonLiveAccessEndedGate
          view={<main>Invented project detail</main>}
          signedIn={async () => true}
          reopen={reopen}
        />
      </AppAtomRegistryProvider>,
    );
    await vi.waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
    if (reopens) {
      await expect.element(screen.getByText("One moment.")).toBeVisible();
      expect(document.body.textContent).not.toContain("has ended");
    } else {
      await expect.element(screen.getByRole("heading", { name: /has ended/ })).toBeVisible();
    }
  }
});

it.each([
  ["another tab switches who uses this browser", "open"],
  ["another tab switches after this one said access ended", "ended"],
  ["the host names someone else after a reconnect", "renamed"],
] as const)("opens again as the next person when %s", async (_name, how) => {
  const inbox = fixture.inbox as Atom.Writable<
    AsyncResult.AsyncResult<{ readonly access?: "ended" }>
  >;
  const primary = EnvironmentId.make("invented-host");
  const draft = avalonDraftAtom(`${primary}:org:zoya-finance`);
  appAtomRegistry.set(inbox, AsyncResult.success(how === "ended" ? { access: "ended" } : {}));
  await syncAvalonOutboxIdentity(primary, "zoya");
  const reload = vi.fn();
  try {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonLiveAccessEndedGate
          view={<main>Zoya's project detail</main>}
          signedIn={async () => false}
          onPassedOn={reload}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByText(how === "ended" ? /has ended/ : "Zoya's project detail"))
      .toBeVisible();
    appAtomRegistry.set(draft, "Zoya's unsent words");
    await act(async () => {
      if (how === "renamed") await syncAvalonOutboxIdentity(primary, "nina");
      // As the browser tells every other tab of the origin.
      else
        window.dispatchEvent(
          new StorageEvent("storage", { key: "t3code:avalon:switched-at", newValue: "1" }),
        );
    });
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(document.body.textContent).not.toMatch(/Zoya|has ended/);
    expect(appAtomRegistry.get(draft)).toBe("");
  } finally {
    appAtomRegistry.set(avalonPrimaryPersonChangedAtom, false);
  }
});

it("never tells someone who just left that they were removed", async () => {
  const inbox = fixture.inbox as Atom.Writable<
    AsyncResult.AsyncResult<{ readonly access?: "ended" }>
  >;
  appAtomRegistry.set(inbox, AsyncResult.success({ access: "ended" }));
  rememberAvalonTeammate("left");
  try {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonLiveAccessEndedGate view={<main>Invented project detail</main>} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByRole("heading", { name: "You left this team" })).toBeVisible();
  } finally {
    rememberAvalonTeammate(false);
  }
});

it("ends a rejected secondary session once without ending the primary or a transient disconnect", () => {
  const secondary = EnvironmentId.make("secondary");
  const primary = EnvironmentId.make("invented-host");
  const session = (id: EnvironmentId) => avalonSessionEnds.namespaceOf(id).sessionId;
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
  startAvalonSessionEnds();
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

it("closes the owner's open company and opens pairing once another tab signs this browser out", async () => {
  const primary = EnvironmentId.make("invented-host");
  const state = appAtomRegistry.ensureNode(environmentCatalog.stateAtom(primary));
  appAtomRegistry.set(
    fixture.inbox as Atom.Writable<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>,
    AsyncResult.success({}),
  );
  state.setInitialValue(AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE }));
  const ended = vi.fn();
  await using screen = await render(
    <AppAtomRegistryProvider>
      <AvalonOwnerSessionGate onEnded={ended}>
        <main>Invented invoice INV-1 for Orbit Dental</main>
      </AvalonOwnerSessionGate>
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText(/Invented invoice INV-1/)).toBeVisible();
  expect(ended).not.toHaveBeenCalled();

  // The other tab's sign-out revoked the session this one shares: the host refuses its credential.
  await act(() =>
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
    ),
  );
  await expect.element(screen.getByText(/Invented invoice INV-1/)).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain("Orbit Dental");
  expect(ended).toHaveBeenCalledTimes(1);
});

it("closes the owner's company in this tab once another tab of the browser signs out", async () => {
  appAtomRegistry.set(
    fixture.inbox as Atom.Writable<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>,
    AsyncResult.success({}),
  );
  appAtomRegistry
    .ensureNode(environmentCatalog.stateAtom(EnvironmentId.make("invented-host")))
    .setInitialValue(AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE }));
  startAvalonSessionEnds();
  const events: string[] = [];
  using _adapter = {
    [Symbol.dispose]: avalonSessionEnds.register({
      name: "tab cache",
      evict: ({ orgId, reason }) => {
        events.push(`${orgId}:${reason}`);
      },
    }),
  };
  const ended = vi.fn(() => events.push("left"));
  await using screen = await render(
    <AppAtomRegistryProvider>
      <AvalonOwnerSessionGate onEnded={ended}>
        <main>Invented invoice INV-2 for Harbourline</main>
      </AvalonOwnerSessionGate>
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText(/Invented invoice INV-2/)).toBeVisible();
  // What the other tab's Sign out leaves this one: its storage note, and no cookie to send.
  await act(() =>
    window.dispatchEvent(
      new StorageEvent("storage", { key: "t3code:avalon:signed-out-at", newValue: "1" }),
    ),
  );
  await expect.element(screen.getByText(/Invented invoice INV-2/)).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain("Harbourline");
  await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
  expect(events).toEqual(["invented-host:sign_out", "left"]);
});

it("ignores primary sign-out storage events when no primary environment exists (hosted web)", async () => {
  const primaryAtom = primaryState.atom as Atom.Writable<EnvironmentId | null>;
  const previous = appAtomRegistry.get(primaryAtom);
  appAtomRegistry.set(primaryAtom, null);
  const ended = vi.fn();
  try {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonOwnerSessionGate onEnded={ended}>
          <main>Hosted workspace stays mounted</main>
        </AvalonOwnerSessionGate>
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText(/Hosted workspace stays mounted/)).toBeVisible();
    await act(() =>
      window.dispatchEvent(
        new StorageEvent("storage", { key: "t3code:avalon:signed-out-at", newValue: "1" }),
      ),
    );
    await expect.element(screen.getByText(/Hosted workspace stays mounted/)).toBeVisible();
    expect(ended).not.toHaveBeenCalled();
  } finally {
    appAtomRegistry.set(primaryAtom, previous);
  }
});

it("asks the host when the owner's connection drops, and closes the company only if it says signed out", async () => {
  const primary = EnvironmentId.make("invented-host");
  const state = appAtomRegistry.ensureNode(environmentCatalog.stateAtom(primary));
  appAtomRegistry.set(
    fixture.inbox as Atom.Writable<AsyncResult.AsyncResult<{ readonly access?: "ended" }>>,
    AsyncResult.success({}),
  );
  state.setInitialValue(AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected" }));
  const ended = vi.fn();
  const answers: Array<boolean> = [true, false];
  const signedIn = vi.fn(async () => answers.shift() ?? false);
  await using screen = await render(
    <AppAtomRegistryProvider>
      <AvalonOwnerSessionGate onEnded={ended} signedIn={signedIn}>
        <main>Invented quote QT-9 for Orbit Dental</main>
      </AvalonOwnerSessionGate>
    </AppAtomRegistryProvider>,
  );
  expect(signedIn).not.toHaveBeenCalled();
  // A network blip: the host still has this browser, so the company stays.
  await act(() =>
    state.setInitialValue(AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "backoff" })),
  );
  await expect.poll(() => signedIn.mock.calls.length).toBe(1);
  await expect.element(screen.getByText(/Invented quote QT-9/)).toBeVisible();
  await act(() =>
    state.setInitialValue(
      AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected" }),
    ),
  );
  // Removed from another device: the next drop finds this browser signed out.
  await act(() =>
    state.setInitialValue(AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "offline" })),
  );
  await expect.element(screen.getByText(/Invented quote QT-9/)).not.toBeInTheDocument();
  await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
});

it("keeps a pairing link's bad-token message and mounts the pairing page only once", async () => {
  const beforeUrl = window.location.href;
  rememberAvalonTeammate(true);
  window.history.replaceState(null, "", "/pair#token=expired-pairing-token");
  let mounts = 0;
  const auth = {
    policy: "loopback-browser" as const,
    bootstrapMethods: ["one-time-token" as const],
    sessionMethods: ["browser-session-cookie" as const],
    sessionCookieName: "t3_session",
  };
  function PairView() {
    useEffect(() => {
      mounts += 1;
    }, []);
    return <PairingRouteSurface auth={auth} onAuthenticated={() => undefined} />;
  }
  const GatedPairView = withAvalonAccessEndedGate(PairView);
  const rootRoute = createRootRoute({ component: Outlet });
  const pairRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pair",
    beforeLoad: () => ({
      authGateState: {
        status: "requires-auth" as const,
        auth,
      },
    }),
    component: GatedPairView,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([pairRoute]),
    history: createMemoryHistory({ initialEntries: ["/pair"] }),
    disableGlobalCatchBoundary: true,
  });
  try {
    await using screen = await render(<RouterProvider router={router} />, { router: false });
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Pairing code" }))
      .toHaveValue("expired-pairing-token");
    await expect.element(screen.getByRole("button", { name: "Use a recovery code" })).toBeVisible();
    expect(document.body.textContent).not.toContain("Your access");
    expect(mounts).toBe(1);
    expect(window.location.hash).toBe("");
  } finally {
    rememberAvalonTeammate(false);
    window.history.replaceState(null, "", beforeUrl);
  }
});
