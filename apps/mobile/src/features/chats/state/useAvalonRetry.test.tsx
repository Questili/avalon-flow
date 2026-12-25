import type { EnvironmentId } from "@t3tools/contracts";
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
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => [] }));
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
