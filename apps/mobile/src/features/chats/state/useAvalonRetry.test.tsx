import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { state } = vi.hoisted(() => ({
  state: {
    connected: false,
    reconnects: [] as Array<() => void>,
  },
}));

vi.mock("react-native", () => ({ AccessibilityInfo: { announceForAccessibility: () => {} } }));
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
  useAtomCommand: () => () =>
    new Promise((resolve) => state.reconnects.push(() => resolve({ _tag: "Success" }))),
}));

const { useAvalonRetry } = await import("./useAvalonReconnect");

type Retry = ReturnType<typeof useAvalonRetry>;
let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  state.reconnects = [];
  state.connected = false;
});

async function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  const root = createRoot(host);
  const seen: { current: Retry | null } = { current: null };
  function Probe() {
    seen.current = useAvalonRetry("env-1" as never);
    return null;
  }
  await act(async () => root.render(<Probe />));
  return { seen, unmount: () => act(async () => root.unmount()) };
}

describe("useAvalonRetry off the host", () => {
  // The round-two review: two taps before the busy state rendered both read once the reconnect
  // ended, so Share or save ran twice.
  it("reads once for two taps in the same tick", async () => {
    const { seen } = await mount();
    const read = vi.fn();
    act(() => {
      seen.current!.retry(read);
      seen.current!.retry(read);
    });
    expect(state.reconnects).toHaveLength(1);
    await act(async () => state.reconnects[0]!());
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads nothing once the screen is gone", async () => {
    const { seen, unmount } = await mount();
    const read = vi.fn();
    act(() => seen.current!.retry(read));
    await unmount();
    await act(async () => state.reconnects[0]!());
    expect(read).not.toHaveBeenCalled();
  });
});
