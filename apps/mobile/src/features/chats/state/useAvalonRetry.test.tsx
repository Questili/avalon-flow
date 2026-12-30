import { RegistryContext } from "@effect/atom-react";
import type { AvalonBellClient } from "@t3tools/client-runtime/avalon/avalonBellClient";
import { useAvalonHome } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { state } = vi.hoisted(() => ({
  state: {
    connected: false,
    announced: [] as Array<string>,
    reconnects: [] as Array<{
      readonly environmentId: EnvironmentId;
      readonly resolve: (value: {
        readonly _tag: "Success";
        readonly value: "connected" | "failed";
      }) => void;
    }>,
  },
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    announceForAccessibility: (message: string) => state.announced.push(message),
  },
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: unknown) => (Atom.isAtom(atom) ? actual.useAtomValue(atom as never) : []),
  };
});
vi.mock("@t3tools/client-runtime/connection", () => ({ EnvironmentRegistry: {} }));
vi.mock("@t3tools/client-runtime/avalon/avalonDevice", () => ({}));
vi.mock("@t3tools/client-runtime/avalon/avalonHost", () => ({}));
vi.mock("@t3tools/client-runtime/avalon/avalonScreenState", () => ({}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ createRuntimeCommand: () => ({}) }));
vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../connection/useConnectionController", () => ({}));
vi.mock("./avalonLeaving", () => ({ avalonLeavingAtom: {}, avalonLetGo: () => {} }));
vi.mock("./avalonClient", () => ({ avalonCachedOrgsAtom: () => ({}), avalonClient: {} }));
vi.mock("./useAvalonHost", () => ({
  useAvalonHostAt: () => ({ _tag: "host", connected: state.connected }),
}));
// The reconnect resolves only when the test says so, as a slow host would.
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => (environmentId: EnvironmentId) =>
    new Promise((resolve) => state.reconnects.push({ environmentId, resolve })),
}));

const { useAvalonReconnect, useAvalonRetry } = await import("./useAvalonReconnect");

type Retry = ReturnType<typeof useAvalonRetry>;
type Reconnect = ReturnType<typeof useAvalonReconnect>;
let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  state.reconnects = [];
  state.announced = [];
  state.connected = false;
});

async function mountRetry(initialEnv: EnvironmentId = "env-1" as EnvironmentId) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  const root = createRoot(host);
  const seen: { current: Retry | null } = { current: null };
  function Probe({ environmentId }: { readonly environmentId: EnvironmentId }) {
    seen.current = useAvalonRetry(environmentId);
    return null;
  }
  await act(async () => root.render(<Probe environmentId={initialEnv} />));
  return {
    seen,
    rerender: (environmentId: EnvironmentId) =>
      act(async () => root.render(<Probe environmentId={environmentId} />)),
    unmount: () => act(async () => root.unmount()),
  };
}

async function mountReconnect(initialEnv: EnvironmentId | null = "env-a" as EnvironmentId) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  const root = createRoot(host);
  const seen: { current: Reconnect | null } = { current: null };
  function Probe({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
    seen.current = useAvalonReconnect(environmentId);
    return null;
  }
  await act(async () => root.render(<Probe environmentId={initialEnv} />));
  return {
    seen,
    rerender: (environmentId: EnvironmentId | null) =>
      act(async () => root.render(<Probe environmentId={environmentId} />)),
    unmount: () => act(async () => root.unmount()),
  };
}

describe("useAvalonRetry off the host", () => {
  // The round-two review: two taps before the busy state rendered both read once the reconnect
  // ended, so Share or save ran twice.
  it("reads once for two taps in the same tick", async () => {
    const { seen } = await mountRetry();
    const read = vi.fn();
    act(() => {
      seen.current!.retry(read);
      seen.current!.retry(read);
    });
    expect(state.reconnects).toHaveLength(1);
    await act(async () => state.reconnects[0]!.resolve({ _tag: "Success", value: "connected" }));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads nothing once the screen is gone", async () => {
    const { seen, unmount } = await mountRetry();
    const read = vi.fn();
    act(() => seen.current!.retry(read));
    await unmount();
    await act(async () => state.reconnects[0]!.resolve({ _tag: "Success", value: "connected" }));
    expect(read).not.toHaveBeenCalled();
  });

  it("ignores a late retry completion from host A after switching to host B", async () => {
    const envA = "env-a" as EnvironmentId;
    const envB = "env-b" as EnvironmentId;
    const { seen, rerender } = await mountRetry(envA);
    const readA = vi.fn();
    act(() => seen.current!.retry(readA));
    expect(seen.current!.reconnecting).toBe(true);

    await rerender(envB);
    expect(seen.current!.reconnecting).toBe(false);

    await act(async () => state.reconnects[0]!.resolve({ _tag: "Success", value: "connected" }));
    expect(readA).not.toHaveBeenCalled();
    expect(seen.current!.reconnecting).toBe(false);
  });
});

describe("useAvalonReconnect host keying", () => {
  it("resets status on host switch and ignores stale completions from host A on host B", async () => {
    const envA = "env-a" as EnvironmentId;
    const envB = "env-b" as EnvironmentId;
    const { seen, rerender } = await mountReconnect(envA);

    act(() => seen.current!.reconnect!());
    expect(seen.current!.status).toBe("pending");
    expect(state.reconnects.map((entry) => entry.environmentId)).toEqual([envA]);

    // Switch to host B while host A's reconnect is still in flight.
    await rerender(envB);
    expect(seen.current!.status).toBe("idle");

    // Late failure from host A must not mark host B as failed.
    await act(async () => state.reconnects[0]!.resolve({ _tag: "Success", value: "failed" }));
    expect(seen.current!.status).toBe("idle");
    expect(state.announced).toEqual([]);

    // Start a reconnect on B, switch back to A, and verify B's late connected result does not
    // announce or overwrite A.
    act(() => seen.current!.reconnect!());
    expect(seen.current!.status).toBe("pending");
    await rerender(envA);
    expect(seen.current!.status).toBe("idle");

    await act(async () => state.reconnects[1]!.resolve({ _tag: "Success", value: "connected" }));
    expect(seen.current!.status).toBe("idle");
    expect(state.announced).toEqual([]);
  });
});

describe("useAvalonHome with only the news on the page", () => {
  it("lists news of a waiting record before it marks it read", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    const root = createRoot(host);
    const registry = AtomRegistry.make();
    const target = { environmentId: "env" as EnvironmentId, orgId: "org" as AvalonOrgId };
    const told = (seq: number, key: string, unread: boolean) =>
      ({
        seq,
        title: `Mention ${seq}`,
        line: "Zoya named you",
        said: "Zoya: can you look?",
        kind: "mention",
        at: "2026-12-20T09:00:00.000Z",
        unread,
        to: { _tag: "record", key },
      }) as unknown as AvalonBellItem;
    const shownAtom = Atom.make({
      items: [told(1, "R-9", false)] as ReadonlyArray<AvalonBellItem>,
      unread: 0,
      end: "all" as const,
      last: null,
    });
    const fakeBell = {
      shown: () => shownAtom,
      page: () => Atom.make(AsyncResult.initial()),
    } as unknown as AvalonBellClient;
    const wait = (recordId: string) =>
      ({ recordId, space: "S-1", spaceName: "Jobs", title: recordId, asks: "Approve" }) as never;
    // R-1 waits on a row of its own, and R-2 is what an open question is about.
    const waits = { items: [wait("R-1")], bySpace: {}, asked: new Map([["w-1", wait("R-2")]]) };
    const read: Array<number> = [];
    let listed: ReadonlyArray<number> = [];
    function Probe(props: { readonly newsAlone: boolean }) {
      const home = useAvalonHome(fakeBell, target, {
        waits: waits as never,
        looking: true,
        newsAlone: props.newsAlone,
        read: async (upTo) => {
          // Whatever is acknowledged was on the page by then.
          expect(listed).toContain(upTo);
          read.push(upTo);
          return true;
        },
      });
      listed = home.news.map((item) => item.seq);
      return null;
    }
    const render = (newsAlone: boolean) =>
      act(async () =>
        root.render(
          <RegistryContext.Provider value={registry}>
            <Probe newsAlone={newsAlone} />
          </RegistryContext.Provider>,
        ),
      );
    await render(true);
    const come = (items: ReadonlyArray<AvalonBellItem>) =>
      act(async () =>
        registry.set(shownAtom, { items, unread: items.length, end: "all" as const, last: null }),
      );
    await come([told(3, "R-2", true), told(2, "R-1", true), told(1, "R-9", false)]);
    expect(listed).toEqual([3, 2, 1]);
    expect(read).toEqual([3]);
    // With the waiting rows drawn again, what they say is theirs and is not listed twice.
    await render(false);
    expect(listed).toEqual([1]);
    await act(async () => root.unmount());
  });
});

describe("useAvalonHome failed mark-read retry on blur/refocus and reconnect", () => {
  it("retries a failed mark-read on blur/refocus and stops once acknowledged", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    const root = createRoot(host);
    const registry = AtomRegistry.make();
    const target = {
      environmentId: "env-web" as EnvironmentId,
      orgId: "org-shared" as AvalonOrgId,
    };
    const item: AvalonBellItem = {
      seq: 5,
      title: "Update",
      line: "Something moved",
      at: "2026-12-20T09:00:00.000Z",
      unread: true,
    };
    const shownAtom = Atom.make({
      items: [item] as ReadonlyArray<AvalonBellItem>,
      unread: 1,
      end: "all" as const,
      last: null,
    });
    const fakeBell = {
      shown: () => shownAtom,
      page: () => Atom.make(AsyncResult.initial()),
    } as unknown as AvalonBellClient;

    const calls: Array<{ readonly upTo: number; readonly env: string; readonly org: string }> = [];
    const outcomes = [false, true];
    const waits = { items: [], bySpace: {}, asked: new Map() };

    function Probe(props: { readonly looking: boolean; readonly online: boolean }) {
      useAvalonHome(fakeBell, target, {
        waits,
        looking: props.looking,
        online: props.online,
        read: async (upTo, resolved) => {
          calls.push({ upTo, env: String(resolved.environmentId), org: String(resolved.orgId) });
          return outcomes.shift() ?? true;
        },
      });
      return null;
    }

    const render = (looking: boolean, online: boolean) =>
      act(async () => {
        root.render(
          <RegistryContext.Provider value={registry}>
            <Probe looking={looking} online={online} />
          </RegistryContext.Provider>,
        );
      });

    // First attempt fails (returns false) -> does not advance ackedUpTo.
    await render(true, true);
    expect(calls).toEqual([{ upTo: 5, env: "env-web", org: "org-shared" }]);

    // Blur then refocus retries and succeeds (returns true).
    await render(false, true);
    await render(true, true);
    expect(calls).toEqual([
      { upTo: 5, env: "env-web", org: "org-shared" },
      { upTo: 5, env: "env-web", org: "org-shared" },
    ]);

    // Subsequent blur/refocus does not duplicate once acknowledged.
    await render(false, true);
    await render(true, true);
    expect(calls).toHaveLength(2);

    await act(async () => root.unmount());
  });

  it("retries a failed mark-read when host connectivity drops and reconnects", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    const root = createRoot(host);
    const registry = AtomRegistry.make();
    const target = {
      environmentId: "env-reconnect" as EnvironmentId,
      orgId: "org-shared" as AvalonOrgId,
    };
    const item: AvalonBellItem = {
      seq: 9,
      title: "Update",
      line: "Back online",
      at: "2026-12-20T09:00:00.000Z",
      unread: true,
    };
    const shownAtom = Atom.make({
      items: [item] as ReadonlyArray<AvalonBellItem>,
      unread: 1,
      end: "all" as const,
      last: null,
    });
    const fakeBell = {
      shown: () => shownAtom,
      page: () => Atom.make(AsyncResult.initial()),
    } as unknown as AvalonBellClient;

    const calls: Array<number> = [];
    const outcomes = [false, true];
    const waits = { items: [], bySpace: {}, asked: new Map() };

    function Probe(props: { readonly online: boolean }) {
      useAvalonHome(fakeBell, target, {
        waits,
        looking: true,
        online: props.online,
        read: async (upTo) => {
          calls.push(upTo);
          return outcomes.shift() ?? true;
        },
      });
      return null;
    }

    const render = (online: boolean) =>
      act(async () => {
        root.render(
          <RegistryContext.Provider value={registry}>
            <Probe online={online} />
          </RegistryContext.Provider>,
        );
      });

    await render(true);
    expect(calls).toEqual([9]);

    await render(false);
    expect(calls).toEqual([9]);

    await render(true);
    expect(calls).toEqual([9, 9]);

    await act(async () => root.unmount());
  });
});
