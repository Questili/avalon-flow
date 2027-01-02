import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box } = vi.hoisted(() => ({
  state: {
    list: {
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
    },
    notify: new Set<() => void>(),
    denied: false,
    sent: [] as Array<{ readonly command: string; readonly input: unknown }>,
    asked: [] as Array<string>,
  },
  box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  Pressable: ({ children, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {children}
    </button>
  ),
  View: box,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListFooterComponent,
  }: Props) => (
    <div>
      {ListHeaderComponent as ReactNode}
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
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => {
    state.notify.add(notify);
    return () => {
      state.notify.delete(notify);
    };
  };
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: { readonly read?: string }) => {
      const list = useSyncExternalStore(subscribe, () => state.list);
      return atom.read === "memory"
        ? AsyncResult.success(list)
        : atom.read === "forgotten"
          ? AsyncResult.success({ items: [] })
          : atom.read === "allowed"
            ? true
            : AsyncResult.initial();
    },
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
    inspectMemory: "inspect",
    memoryForget: "forget",
    memoryRestore: "restore",
  },
}));
vi.mock("../../state/use-atom-command", async () => {
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const Cause = await import("effect/Cause");
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      (command: unknown) =>
      async ({
        input,
      }: {
        readonly input: { readonly itemId?: string; readonly inspect?: { itemId: string } };
      }) => {
        state.sent.push({ command: String(command), input });
        if (input.inspect || input.itemId === "second") {
          if (state.denied || !input.inspect)
            return AsyncResult.failure(
              Cause.fail(
                new AvalonChatError({
                  reason: "invalid_state",
                  message: "This item may contain a secret.",
                }),
              ),
            );
          const item = state.list.items.find((one) => one.itemId === input.inspect?.itemId)!;
          return AsyncResult.success({ items: [{ ...item, fullText: "Full: " + item.title }] });
        }
        if (command !== "forget")
          return AsyncResult.success({ item: { itemId: input.itemId, visibility: "team" } });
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

function screen() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(async () =>
      root.render(
        <AvalonMemoryScreen
          route={{ params: { environmentId: "env-1", orgId: "org-1" } } as never}
        />,
      ),
    );
  unmount = () => act(async () => root.unmount());
  const buttons = (label: string) =>
    [...container.querySelectorAll("button")].filter((one) => one.textContent === label);
  const tap = async (label: string) => {
    const first = buttons(label)[0];
    expect(first, label).toBeDefined();
    await act(async () => first!.click());
  };
  return { container, render, buttons, tap };
}
describe("Memory on the phone", () => {
  it("forgets an item on one tap, with no second ask", async () => {
    const { container, render } = screen();
    await render();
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

  it("retains reviewed text, removes stale choices and retries only the unshared items", async () => {
    const previous = state.list;
    const first = previous.items[0]!;
    const second = { ...first, itemId: "second", title: "Payment terms" };
    state.list = { items: [first, second] };
    const { container, render, buttons, tap } = screen();
    try {
      await render();
      await tap(first.title);
      state.denied = true;
      await tap("Read full text");
      expect(container.textContent).toContain("This item may contain a secret.");
      state.denied = false;
      await tap("Retry full text");
      await tap("Select for sharing");
      await tap(second.title);
      await tap("Read full text");
      await tap("Select for sharing");
      expect(buttons("Remove from selection")).toHaveLength(2);
      expect(container.textContent).toContain("Full: " + first.title);
      await tap("Remove from selection");
      expect(buttons("Let the team know (1)")).toHaveLength(1);
      await tap("Select for sharing");
      state.list = { items: [first, { ...second, version: "words-2" }] };
      await act(async () => state.notify.forEach((notify) => notify()));
      expect(buttons("Let the team know (1)"), container.textContent ?? "").toHaveLength(1);
      expect(container.textContent).not.toContain("Full: " + second.title);
      await tap("Read full text");
      await tap("Select for sharing");
      await tap("Let the team know (2)");
      expect(buttons("Let the team know (1)")).toHaveLength(1);
      expect(container.textContent).toContain("Shared 1 of 2.");
      state.sent = [];
      await tap("Let the team know (1)");
      expect(state.sent.map((one) => one.input)).toEqual([
        { orgId: "org-1", itemId: "second", onlyOwner: false, version: "words-2" },
      ]);
      state.list = { items: [first, { ...second, version: "words-2", visibility: "team" }] };
      await act(async () => state.notify.forEach((notify) => notify()));
      expect(buttons("Let the team know (1)"), container.textContent ?? "").toHaveLength(0);
    } finally {
      state.list = previous;
      state.sent = [];
      state.denied = false;
    }
  });
});
