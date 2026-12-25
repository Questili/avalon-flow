import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box } = vi.hoisted(() => ({
  state: {
    sent: [] as Array<{ readonly command: string; readonly input: unknown }>,
    asked: [] as Array<string>,
  },
  box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-native", () => ({ Pressable: box, View: box }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: ({ data, renderItem, keyExtractor, ListFooterComponent }: Props) => (
    <div>
      {(data as ReadonlyArray<unknown>).map((item) => (
        <div key={(keyExtractor as (row: unknown) => string)(item)}>
          {(renderItem as (row: { item: unknown }) => ReactNode)({ item })}
        </div>
      ))}
      {ListFooterComponent as ReactNode}
    </div>
  ),
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: { readonly read?: string }) =>
      atom.read === "memory"
        ? AsyncResult.success({
            items: [
              {
                itemId: "mem_invented",
                kind: "claim",
                title: "Invoices go out on the first",
                visibility: "only_owner",
                from: null,
                version: "words-1",
              },
            ],
          })
        : atom.read === "forgotten"
          ? AsyncResult.success({ items: [] })
          : atom.read === "allowed"
            ? true
            : AsyncResult.initial(),
  };
});
vi.mock("./state/avalonClient", () => ({
  avalonClient: {
    memory: ({ input }: { readonly input: { readonly forgotten?: boolean } }) => ({
      read: input.forgotten === true ? "forgotten" : "memory",
    }),
    people: () => ({ read: "people" }),
    leads: () => ({ read: "leads" }),
    memorySetVisibility: { permissionStateAtom: () => ({ read: "granted" }) },
    memorySetTeamMemory: { permissionAtom: () => ({ read: "allowed" }) },
    memoryForget: "forget",
    memoryRestore: "restore",
  },
}));
vi.mock("../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      (command: unknown) =>
      async ({ input }: { readonly input: { readonly itemId?: string } }) => {
        state.sent.push({ command: String(command), input });
        return AsyncResult.success({ itemId: input.itemId });
      },
  };
});
vi.mock("./state/useAvalonHost", () => ({
  useAvalonGate: () => null,
  useAvalonHostAt: () => ({ _tag: "host", connected: true, probe: { _tag: "ready" } }),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: () => state.asked.push("confirm"),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: box }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: box }));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: box }));
vi.mock("./components/AvalonScrollView", () => ({
  AvalonScrollView: box,
  useAvalonBottomInset: () => 0,
}));
vi.mock("./components/AvalonListBanner", () => ({ AvalonListBanner: () => null }));
vi.mock("./components/AvalonLoadFailed", () => ({
  AvalonLoadFailed: () => null,
  AvalonLoadFailedRow: () => null,
}));
vi.mock("./components/AvalonWorkPieces", () => ({
  AvalonFoldSection: box,
  AvalonGateView: () => null,
  AvalonWorkStaleNotice: () => null,
  AvalonWorkToggleRow: () => null,
}));

import { AvalonMemoryScreen } from "./AvalonMemoryScreen";

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

describe("Memory on the phone", () => {
  it("forgets an item on one tap, with no second ask", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <AvalonMemoryScreen
          route={{ params: { environmentId: "env-1", orgId: "org-1" } } as never}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    const forget = [...container.querySelectorAll("button")].find(
      (one) => one.textContent === "Forget",
    );
    expect(forget).toBeDefined();
    await act(async () => forget?.click());
    expect(state.asked).toEqual([]);
    expect(state.sent).toEqual([
      { command: "forget", input: { orgId: "org-1", itemId: "mem_invented" } },
    ]);
  });
});
