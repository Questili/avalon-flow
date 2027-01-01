// Keep the vi.mock stubs below aligned with AvalonChatScreen's imports: any new hook or component
// imported by the screen should be stubbed intentionally rather than falling through to `{}`.
import { RegistryContext } from "@effect/atom-react";
import { makeAvalonFixtureMessages } from "@t3tools/client-runtime/avalon/avalonChatFixtures";
import {
  applyAvalonInboxEvent,
  emptyAvalonChat,
  type AvalonChatState,
  type AvalonInboxState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { AvalonChatId, AvalonOrgId, type AvalonChatSummary } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;
type Row = { readonly key: string };

const { drawn, source, stub, box, chatEnv, phone } = vi.hoisted(() => {
  const nothing = () => null;
  const hook = () => ({});
  const listeners = new Set<() => void>();
  return {
    /** How often each part of the open chat drew. */
    drawn: { screen: 0, list: 0, messages: 0, draft: 0 },
    source: { chat: null as unknown, inbox: null as unknown, registry: null as unknown },
    chatEnv: {
      revoked: [] as Array<string>,
      accessEnded: [] as Array<string>,
      shell: "full" as "full" | "chatOnly",
      hostMode: "ready" as "ready" | "noHost" | "unpaired" | "unauthorized",
      navigated: [] as Array<string>,
    },
    /** The phone around the open chat: whether it is in front, where the list is, what was read. */
    phone: {
      active: true,
      listeners,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      atEnd: true,
      /** Every row is 100 tall but the last, in a list 300 tall. */
      lastRow: 100,
      /** Whether the list keeps itself pinned to its end. */
      pinned: false,
      settled: (): Promise<void> => Promise.resolve(),
      scrolledTo: [] as Array<number>,
      params: {} as { message?: string },
      quotes: new Map<string, (() => void) | null>(),
      marked: [] as Array<number>,
      /** The Edit a drawn message offers, by its id; what the composer edits; hardware Back. */
      edits: new Map<string, (() => void) | null>(),
      editing: null as AvalonComposerEditing | null,
      back: null as (() => boolean) | null,
      command: (_input: unknown): Promise<unknown> => new Promise(() => {}),
      markRead: (_seq: number): unknown => null,
      pages: [] as Array<number>,
      /** The field with the cursor, how a card's field asks to be seen, and what the feed did. */
      focused: null as object | null,
      reveal: null as ((target: unknown) => void) | null,
      keyboardShown: new Set<() => void>(),
      offsets: [] as Array<number>,
      readPage: (): Promise<unknown> => new Promise(() => {}),
    },
    box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
    /** A module whose components draw nothing and whose hooks return nothing, bar the ones named. */
    stub: (named: Record<string, unknown> = {}) =>
      new Proxy(named, {
        has: (_, key) => key !== "then",
        get: (target, key) =>
          typeof key !== "string" || key === "then"
            ? undefined
            : key in target
              ? target[key]
              : key.startsWith("use")
                ? hook
                : nothing,
      }),
  };
});

vi.mock("react-native", async () => {
  const { useImperativeHandle } = await import("react");
  return stub({
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    BackHandler: {
      addEventListener: (_event: string, onBack: () => boolean) => {
        phone.back = onBack;
        return { remove: () => void (phone.back = null) };
      },
    },
    Pressable: ({ children, className, onPress }: Props) => (
      <button type="button" className={String(className)} onClick={onPress as () => void}>
        {children}
      </button>
    ),
    Platform: { OS: "ios", select: (choices: Record<string, unknown>) => choices.ios },
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten: <T,>(style: T) => style,
      hairlineWidth: 1,
    },
    TextInput: { State: { currentlyFocusedInput: () => phone.focused } },
    // The composer, which says when it was laid out, starts at 600; what is pinned at the top ends at 100.
    View: ({ children, ref, onLayout }: Props) => {
      useImperativeHandle(ref as Ref<unknown>, () => ({
        measureInWindow: (say: (...at: ReadonlyArray<number>) => void) =>
          say(0, onLayout === undefined ? 0 : 600, 390, 100),
      }));
      return <div>{children}</div>;
    },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  });
});
vi.mock("@legendapp/list/keyboard", async () => {
  const { useImperativeHandle } = await import("react");
  return {
    KeyboardAwareLegendList: (props: {
      readonly ref: React.Ref<unknown>;
      readonly data: ReadonlyArray<Row>;
      readonly maintainScrollAtEnd: unknown;
      readonly renderItem: (row: { readonly item: Row; readonly index: number }) => ReactNode;
    }) => {
      drawn.list += 1;
      phone.pinned = props.maintainScrollAtEnd !== false;
      useImperativeHandle(props.ref, () => ({
        getState: () => ({
          listen: () => () => {},
          isAtEnd: phone.atEnd,
          scroll: 1000,
          // A short feed is padded above its rows to fill the list.
          contentLength: Math.max(300, (props.data.length - 1) * 100 + phone.lastRow),
          scrollLength: 300,
          positionAtIndex: (index: number) => index * 100,
          sizeAtIndex: (index: number) => (index === props.data.length - 1 ? phone.lastRow : 100),
        }),
        scrollToIndex: async ({ index }: { readonly index: number }) => {
          phone.scrolledTo.push(index);
          await phone.settled();
        },
        scrollToOffset: async ({ offset }: { readonly offset: number }) =>
          void phone.offsets.push(offset),
      }));
      return props.data.map((item, index) => (
        <div key={item.key}>{props.renderItem({ item, index })}</div>
      ));
    },
  };
});
vi.mock("./components/AvalonMessageBubble", async (importOriginal) => {
  const real = await importOriginal<typeof import("./components/AvalonMessageBubble")>();
  return {
    ...real,
    AvalonMessageBubble: ({
      row,
      replyQuote,
      onEdit,
    }: Parameters<typeof real.AvalonMessageBubble>[0]) => {
      phone.edits.set(row.message.messageId, onEdit ?? null);
      drawn.messages += 1;
      phone.quotes.set(row.message.messageId, replyQuote?.onOpen ?? null);
      return null;
    },
  };
});
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: Props) => {
    drawn.draft += 1;
    return <p>{String(markdown)}</p>;
  },
}));
vi.mock("./state/avalonClient", async () => {
  const { AsyncResult, Atom, AtomRegistry } = await import("effect/reactivity");
  source.chat = Atom.make<unknown>(null);
  source.inbox = Atom.make<unknown>(null);
  source.registry = AtomRegistry.make();
  const unread = Atom.make(AsyncResult.initial());
  const allowed = Atom.make(true);
  const read = Object.assign(() => unread, { permissionAtom: () => allowed });
  return {
    avalonClient: new Proxy<Record<string, unknown>>(
      {
        chat: () => source.chat,
        inbox: () => source.inbox,
        markRead: {
          run: (_registry: unknown, { input }: { readonly input: { readonly seq: number } }) => {
            phone.marked.push(input.seq);
            return phone.markRead(input.seq);
          },
        },
        readHistoryPage: (_environmentId: string, input: { readonly beforeSeq: number }) => {
          phone.pages.push(input.beforeSeq);
          return phone.readPage();
        },
      },
      { get: (target, key) => (typeof key === "string" && key in target ? target[key] : read) },
    ),
  };
});
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: new Proxy({}, { get: (_, key) => Reflect.get(source.registry as object, key) }),
}));
vi.mock("./state/useAvalonHost", () => ({
  avalonHostConnected: () => chatEnv.hostMode === "ready",
  useAvalonHostAt: (environmentId: string) => {
    // Read once each time the screen itself draws.
    drawn.screen += 1;
    if (chatEnv.hostMode === "noHost") return { _tag: "none" };
    if (chatEnv.hostMode === "unpaired") return { _tag: "unpaired", environmentId };
    if (chatEnv.hostMode === "unauthorized")
      return {
        _tag: "host",
        environmentId,
        connected: false,
        probe: { _tag: "unauthorized" },
      };
    return {
      _tag: "host",
      environmentId,
      connected: true,
      probe: {
        _tag: "ready",
        orgs: {
          orgs: [{ orgId: "org-1", agents: [] }],
          me: [{ orgId: "org-1", personId: "cole" }],
        },
      },
    };
  },
}));
vi.mock("@legendapp/list/react-native", () => stub());
vi.mock("@react-navigation/native", async () => {
  const { useSyncExternalStore } = await import("react");
  return stub({
    useNavigation: () => ({
      goBack: () => {},
      navigate: (name: string) => chatEnv.navigated.push(name),
      setParams: (params: { readonly message?: string }) => {
        phone.params = params;
        for (const listener of phone.listeners) listener();
      },
    }),
    useRoute: () => ({ params: useSyncExternalStore(phone.subscribe, () => phone.params) }),
  });
});
vi.mock("react-native-gesture-handler", () => stub());
vi.mock("../../lib/avalonOnly", () => ({ AVALON_ONLY: true }));
vi.mock("react-native-keyboard-controller", () =>
  stub({
    KeyboardController: { isVisible: () => false },
    KeyboardEvents: {
      addListener: (event: string, listener: () => void) => {
        if (event === "keyboardDidShow") phone.keyboardShown.add(listener);
        return { remove: () => void phone.keyboardShown.delete(listener) };
      },
    },
    KeyboardStickyView: box,
  }),
);
vi.mock("react-native-reanimated", () => {
  const fade = { duration: () => fade, reduceMotion: () => fade };
  return stub({ default: { View: box }, FadeIn: fade, FadeOut: fade, ReduceMotion: {} });
});
vi.mock("react-native-safe-area-context", () => stub());
vi.mock("uniwind", () => stub());
vi.mock("expo-haptics", () => stub());
vi.mock("expo-clipboard", () => stub());
vi.mock("expo-image", () => stub());
vi.mock("../../components/ui/AppBar", () => stub());
vi.mock("../../components/ui/AppSymbol", () => stub());
vi.mock("../../components/ui/AppText", () => stub());
vi.mock("../../components/ui/Menu", () => stub());
vi.mock("./components/AvalonUndoToast", () => stub());
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/Chip", () => stub());
vi.mock("../../components/ui/ControlPill", () => stub());
vi.mock("../../components/ui/Dialog", () => stub());
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title, detail, action, actionLabel, onAction }: Props) => (
    <section data-empty-state="true">
      <h2>{String(title)}</h2>
      <p>{String(detail)}</p>
      {(action as ReactNode) ??
        (actionLabel && onAction ? (
          <button type="button" onClick={onAction as () => void}>
            {String(actionLabel)}
          </button>
        ) : null)}
    </section>
  ),
}));
vi.mock("../../components/ui/ErrorBanner", () => stub());
vi.mock("../../components/ui/FilePreviewGallery", () => stub());
vi.mock("../../components/ui/FilePreviewModal", () => stub());
vi.mock("../../components/ui/LoadingStrip", () => stub());
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: box }));
vi.mock("../../components/ui/useBarInset", () => stub({ useContentTopInset: () => 100 }));
vi.mock("../../lib/appState", async () => {
  const { useSyncExternalStore } = await import("react");
  const isAppActive = () => phone.active;
  return stub({
    isAppActive,
    useAppActive: () => useSyncExternalStore(phone.subscribe, isAppActive),
  });
});
vi.mock("../../lib/copyTextWithHaptic", () => stub());
vi.mock("../../lib/root-stack-reset", () => stub());
vi.mock("../../lib/sentImageHandoff", () => stub());
vi.mock("../../native/NativeScrollViewMarker", () => stub());
vi.mock("../../native/StackHeader", () => stub());
vi.mock("../../native/header-items-width", () => stub());
vi.mock("../../native/useOpenPullRequest", () => stub());
vi.mock("../../state/session", async () => {
  const { Atom } = await import("effect/reactivity");
  const none = Atom.make(null);
  return { environmentSession: { sessionStateValueAtom: () => none } };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => (input: unknown) => phone.command(input),
}));
vi.mock("../files/FileMarkdownPreview", () => {
  const styles = { nativeTextStyle: {} };
  return { useMarkdownPreviewStyles: () => styles };
});
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => stub());
vi.mock("../settings/appearance/useScaledTextRole", () => stub());
vi.mock("../threads/ThreadFeed", () => stub());
vi.mock("../../components/ui/GlassSurface", () => ({ GlassSurface: box }));
vi.mock("../threads/messageImageGallery", () => stub());
vi.mock("./components/AvalonAgentFace", () => stub());
vi.mock("./components/AvalonAnswerWaiting", () => stub());
vi.mock("./components/AvalonAskSheet", () => stub());
vi.mock("./components/AvalonAttachmentImage", () => stub());
vi.mock("./components/AvalonAvatar", () => stub());
vi.mock("./components/AvalonChatPins", () => stub());
vi.mock("./components/AvalonChatTaskPin", () => stub());
vi.mock("./components/AvalonChatTitle", () => stub());
vi.mock("./components/AvalonComposer", () => ({
  AVALON_COMPOSER_COLLAPSED_HEIGHT: 54,
  AVALON_COMPOSER_GUTTER: 12,
  AvalonComposer: ({ editing }: { readonly editing?: AvalonComposerEditing | null }) => {
    phone.editing = editing ?? null;
    return null;
  },
}));
vi.mock("./components/AvalonDocRefs", () => stub());
vi.mock("./components/AvalonEmptyChat", () => stub());
vi.mock("./components/AvalonFoldLine", () => stub());
vi.mock("./components/AvalonIntro", () => stub());
vi.mock("./components/AvalonMessageText", () => stub());
vi.mock("./components/AvalonMessageSheet", () => stub());
vi.mock("./components/AvalonPausedLine", () => stub());
vi.mock("./components/AvalonPresenceLine", () => stub());
vi.mock("./components/AvalonScreenState", async () => {
  const { useNavigation } = await import("@react-navigation/native");
  const { useMessages } = await import("gt-react-native");
  const { EmptyState } = await import("../../components/ui/EmptyState");
  const { Button } = await import("../../components/ui/Button");
  const { avalonSignedOutView } = await import("./components/avalonSignedOutState");
  return stub({
    AvalonMessageMissing: () => <p>missing</p>,
    AvalonMessageSeeking: ({ state, onRetry }: Props) => (
      <button type="button" onClick={onRetry as () => void}>
        {String(state)}
      </button>
    ),
    AvalonSignedOutEmptyState: ({
      reason,
    }: {
      readonly reason: Parameters<typeof avalonSignedOutView>[0];
    }) => {
      const navigation = useNavigation() as unknown as { navigate: (name: string) => void };
      const m = useMessages();
      const view = avalonSignedOutView(reason, m);
      return (
        <EmptyState
          variant="plain"
          title={view.title}
          detail={view.detail}
          action={
            <div>
              <Button
                tone="primary"
                label={view.primaryLabel}
                onPress={() => navigation.navigate(view.primaryRoute)}
              />
              {view.recoveryLabel !== null && view.recoveryRoute !== null ? (
                <Button
                  tone="text"
                  label={view.recoveryLabel}
                  onPress={() => navigation.navigate(view.recoveryRoute!)}
                />
              ) : null}
            </div>
          }
        />
      );
    },
  });
});
vi.mock("./components/AvalonTurnReceiptSheet", () => stub());
vi.mock("./components/avalonTaskDiscussWords", () => stub());
vi.mock("./components/avalonTextGrows", () => stub());
vi.mock("./notifications/AvalonChatPushWatch", () => stub());
vi.mock("./notifications/installAvalonNotifications", () => stub());
vi.mock("./state/avalonChatOnly", () =>
  stub({
    useAvalonRevoked: () => chatEnv.revoked,
    useAvalonAccessEnded: () => chatEnv.accessEnded,
    useAvalonAppShell: () => chatEnv.shell,
    useAvalonOwnerLevel: () => chatEnv.shell !== "chatOnly",
  }),
);
vi.mock("@t3tools/client-runtime/avalon/react/avalonWaitingHooks", () => ({
  useAvalonWaiting: () => ({ rows: [], stopped: () => {}, offered: false, count: 0 }),
}));
// The shared chat hooks read the mocked client and registry above, never the app's runtime.
vi.mock("./state/avalonHookApp", async () => {
  const { avalonClient } = await import("./state/avalonClient");
  const { appAtomRegistry } = await import("../../state/atom-registry");
  return {
    avalonHookApp: {
      avalonClient,
      avalonReads: {},
      registry: appAtomRegistry,
      runtime: {},
      useAtomCommand: () => async () => ({}),
      avalonHostConnected: () => true,
      newId: () => "id",
      useLiveActive: () => true,
    },
  };
});
vi.mock("./state/avalonChatStack", () => stub());
vi.mock("./state/avalonHome", () => stub());
vi.mock("./engine/importCalls", () => ({ useEngineMayImport: () => false }));
vi.mock("./state/avalonRescueDraft", () => stub());
vi.mock("./state/avalonWaiting", () => stub());
vi.mock("./state/avalonWaitingWatcher", () => stub());
vi.mock("./state/useAvalonAgentRetire", () => stub());
vi.mock("./state/useAvalonReconnect", () => stub());
vi.mock("./state/useLocalDayStartMs", () => ({ useLocalDayStartMs: () => 0 }));
vi.mock("./widgets/AvalonAskBlocks", () => stub());
vi.mock("./widgets/AvalonCardGroup", () => stub());
vi.mock("./widgets/AvalonVisual", () => stub());
vi.mock("./widgets/AvalonWidgetView", () => stub());
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: box }));
vi.mock("./components/avalonFeedReveal", () => ({
  AvalonFeedReveal: ({ children, value }: Props) => {
    phone.reveal = value as typeof phone.reveal;
    return children;
  },
}));
vi.mock("./state/useAvalonStop", () => ({
  useAvalonPauseNow: () => null,
  useAvalonStopLine: () => null,
}));
vi.mock("./state/avalonOutboxDelivery", async () => {
  const { Atom } = await import("effect/reactivity");
  const none = Atom.make([]);
  return { avalonOutbox: { chatAtom: () => none, forgetEchoed: () => {} } };
});

import { AvalonChatScreen } from "./AvalonChatScreen";
import type { AvalonComposerEditing } from "./components/AvalonComposerEdit";

const AT = "2026-12-08T10:00:00.000Z";
const CHAT = AvalonChatId.make("chat-open");
const summary = (chatId: string, lastSeq: number) =>
  ({
    orgId: AvalonOrgId.make("org-1"),
    chatId: AvalonChatId.make(chatId),
    kind: "direct",
    title: chatId,
    teamId: null,
    members: [],
    lastSeq,
    unreadCount: 0,
    archivedAt: null,
  }) as unknown as AvalonChatSummary;
const synced = <T,>(value: T) => AsyncResult.success({ value, live: true, savedAt: AT });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("what an open chat counts as read", () => {
  const seqs = (from: number, to: number) =>
    makeAvalonFixtureMessages(to)
      .slice(from - 1)
      .map((message) => ({ ...message, chatId: CHAT, orgId: AvalonOrgId.make("org-1") }));
  type Messages = ReturnType<typeof seqs>;

  beforeEach(() => {
    Object.assign(phone, {
      active: true,
      atEnd: false,
      lastRow: 100,
      settled: () => Promise.resolve(),
      params: {},
      markRead: () => Effect.succeed({}),
      readPage: () => new Promise(() => {}),
    });
    phone.listeners.clear();
    for (const list of [phone.scrolledTo, phone.marked, phone.pages]) list.length = 0;
    phone.quotes.clear();
  });

  async function openChat(messages: Messages, readSeq: number | null = null) {
    const registry = source.registry as AtomRegistry.AtomRegistry;
    const show = (next: Messages) => {
      registry.set(
        source.chat as Atom.Writable<unknown>,
        synced({ ...emptyAvalonChat, messages: next, readSeq, contiguousSeq: next.at(-1)!.seq }),
      );
      registry.set(
        source.inbox as Atom.Writable<unknown>,
        synced({ chats: [{ ...summary(CHAT, next.at(-1)!.seq), unread: 2 }], waiting: [] }),
      );
    };
    show(messages);
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <AvalonChatScreen
            route={{ params: { environmentId: "env-1", orgId: "org-1", chatId: CHAT } }}
          />
        </RegistryContext>,
      ),
    );
    return {
      host,
      arrive: (next: Messages) => act(async () => show(next)),
      front: (active: boolean) =>
        act(async () => {
          phone.active = active;
          for (const listener of phone.listeners) listener();
        }),
      [Symbol.asyncDispose]: () => act(async () => root.unmount()),
    };
  }

  it("nothing while the phone is away, even as an earlier mark settles", async () => {
    phone.active = false;
    await using chat = await openChat(seqs(1, 6));
    await chat.arrive(seqs(1, 7));
    expect(phone.marked).toEqual([]);

    let settle = (_answer: object) => {};
    const settled = new Promise<object>((resolve) => (settle = resolve));
    phone.markRead = () => Effect.promise(() => settled);
    await chat.front(true);
    expect(phone.marked).toEqual([7]);

    await chat.front(false);
    await chat.arrive(seqs(1, 8));
    phone.markRead = () => Effect.succeed({});
    await act(async () => settle({}));
    expect(phone.marked).toEqual([7]);

    await chat.front(true);
    expect(phone.marked).toEqual([7, 8]);
  });

  it("not the newer messages when it opens on an older one, but all when it opens on the newest", async () => {
    phone.params = { message: "fixture-1" };
    {
      await using chat = await openChat(seqs(1, 9));
      await chat.arrive(seqs(1, 10));
      expect(phone.scrolledTo).toHaveLength(1);
      expect(phone.marked).toEqual([]);
    }
    phone.atEnd = true;
    // Newest in a long chat, one that fills most of the screen, and one in a chat that fits it.
    for (const [newest, lastRow] of [
      [9, 100],
      [9, 280],
      [2, 50],
    ] as const) {
      Object.assign(phone, { params: { message: `fixture-${newest}` }, lastRow });
      phone.marked.length = 0;
      await using _newest = await openChat(seqs(1, newest));
      expect(phone.marked).toEqual([newest]);
    }
  });

  // Three rows from the end and placed 0.45 down, or six unread rows: the end is out of sight.
  it.each([
    ["an older message", { message: "fixture-7" }, null],
    ["the New line", {}, 3],
  ])("not the end when it opens on %s and the list still says it is there", async (...opened) => {
    const [, params, readSeq] = opened;
    Object.assign(phone, { atEnd: true, params });
    await using _chat = await openChat(seqs(1, 9), readSeq);
    expect(phone.scrolledTo).toHaveLength(1);
    expect(phone.pinned).toBe(false);
    expect(phone.marked).toEqual([]);
  });

  it.each([
    ["read back for", "fixture-3", [30]],
    ["loaded", "fixture-31", []],
  ])("keeps to a tapped quote, %s, when the opening scroll settles late", async (...tapped) => {
    const [, replyTo, pages] = tapped;
    let settle = () => {};
    const late = new Promise<void>((resolve) => (settle = resolve));
    Object.assign(phone, { atEnd: true, params: { message: "fixture-36" }, settled: () => late });
    const messages = seqs(30, 36).map((message, at) =>
      at === 6 ? { ...message, replyTo: replyTo as typeof message.messageId } : message,
    );
    await using _chat = await openChat(messages);
    await act(async () => phone.quotes.get("fixture-36")!());
    expect(phone.pages).toEqual(pages);
    await act(async () => settle());
    expect(phone.pinned).toBe(false);
    expect(phone.marked).toEqual([]);
  });

  it("scrolls to a card's field while it has the cursor, never back to one that was left", async () => {
    Object.assign(phone, { atEnd: true, focused: { field: "To" } });
    await using _chat = await openChat(seqs(1, 9));
    const keyboard = () => act(async () => phone.keyboardShown.forEach((shown) => shown()));
    // Under the header, which ends at 100.
    const to = {
      measureInWindow: (say: (...at: ReadonlyArray<number>) => void) => say(0, 40, 300, 44),
    };
    phone.offsets.length = 0;
    await act(async () => phone.reveal!(to));
    await keyboard();
    expect(phone.offsets).toEqual([1000 - 72]);
    // The keyboard opens again, for Search or a field in a sheet.
    phone.focused = { field: "Search" };
    await keyboard();
    expect(phone.offsets).toEqual([1000 - 72]);
  });

  it("nothing while a tapped quote is read back for, and says when it is gone", async () => {
    const messages = seqs(30, 36).map((message, at) =>
      at === 6 ? { ...message, replyTo: "fixture-3" as typeof message.messageId } : message,
    );
    await using chat = await openChat(messages);
    phone.marked.length = 0;
    let fail = (_exit: unknown) => {};
    phone.readPage = () => new Promise((resolve) => (fail = resolve));
    await act(async () => phone.quotes.get("fixture-36")?.());
    expect(phone.pages).toEqual([30]);
    expect(chat.host.textContent).toContain("reading");
    await chat.arrive([...messages, ...seqs(37, 37)]);
    expect(phone.marked).toEqual([]);

    await act(async () => fail(Exit.fail("offline")));
    expect(chat.host.textContent).toContain("failed");

    phone.readPage = async () =>
      Exit.succeed({ messages: seqs(1, 29).slice(4), widgets: [], hasMore: false });
    await act(async () => chat.host.querySelector("button")!.click());
    expect(phone.pages).toEqual([30, 30]);
    expect(chat.host.textContent).toContain("missing");
    expect(phone.scrolledTo).toEqual([]);
  });

  it("goes to a loaded quote from where it is now, not from where it was when its row drew", async () => {
    const messages = seqs(30, 36).map((message, at) =>
      at === 6 ? { ...message, replyTo: "fixture-10" as typeof message.messageId } : message,
    );
    await using chat = await openChat(messages);
    const tap = phone.quotes.get("fixture-36")!;
    phone.readPage = async () =>
      Exit.succeed({ messages: seqs(1, 29), widgets: [], hasMore: false });
    await act(async () => tap());
    expect(phone.scrolledTo).toHaveLength(1);
    await act(async () => tap());
    expect(phone.scrolledTo).toEqual([phone.scrolledTo[0], phone.scrolledTo[0]]);
    expect(phone.pages).toEqual([30]);
    expect(chat.host.textContent).not.toContain("missing");
  });
});

it("edits a message in the composer over the dimmed feed, and keeps the words when a save fails", async () => {
  const registry = source.registry as AtomRegistry.AtomRegistry;
  const [first] = makeAvalonFixtureMessages(1);
  const message = {
    ...first!,
    chatId: CHAT,
    orgId: AvalonOrgId.make("org-1"),
    author: { _tag: "human", personId: "cole" },
    kind: "text",
    status: "posted",
    widgetId: null,
    body: "Still have one free burrito",
  } as unknown as typeof first & {};
  registry.set(
    source.chat as Atom.Writable<unknown>,
    synced({ ...emptyAvalonChat, messages: [message], contiguousSeq: message.seq }),
  );
  registry.set(
    source.inbox as Atom.Writable<unknown>,
    synced({ chats: [summary(CHAT, message.seq)], waiting: [] }),
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <AvalonChatScreen
          route={{ params: { environmentId: "env-1", orgId: "org-1", chatId: CHAT } }}
        />
      </RegistryContext>,
    ),
  );
  const scrim = () => host.querySelector<HTMLButtonElement>("button[class~='bg-black/35']");
  const edit = () => act(async () => phone.edits.get(message.messageId)!());
  expect([phone.editing, scrim(), phone.back]).toEqual([null, null, null]);

  await edit();
  expect(phone.editing).toMatchObject({ body: message.body, saving: false, error: null });
  await act(async () => scrim()!.click());
  expect([phone.editing, scrim()]).toEqual([null, null]);

  await edit();
  await act(async () => expect(phone.back!()).toBe(true));
  expect([phone.editing, phone.back]).toEqual([null, null]);

  await edit();
  let settle = (_result: unknown) => {};
  const sent: Array<unknown> = [];
  phone.command = (input) => {
    sent.push(input);
    return new Promise((resolve) => (settle = resolve));
  };
  await act(async () => phone.editing!.onSave("Two free burritos"));
  expect(phone.editing).toMatchObject({ saving: true });
  // Nothing closes it while it saves.
  await act(async () => void phone.back!());
  await act(async () => scrim()!.click());
  expect(phone.editing).toMatchObject({ saving: true });
  await act(async () => settle(AsyncResult.fail(new Error("offline"))));
  expect(phone.editing).toMatchObject({ messageId: message.messageId, saving: false });
  expect(phone.editing!.error).not.toBeNull();

  await act(async () => phone.editing!.onSave("Two free burritos"));
  await act(async () => settle(AsyncResult.success({})));
  expect([phone.editing, scrim()]).toEqual([null, null]);
  const input = { chatId: CHAT, messageId: message.messageId, body: "Two free burritos" };
  expect(sent).toEqual([
    { environmentId: "env-1", input },
    { environmentId: "env-1", input },
  ]);
  await act(async () => root.unmount());
});

it("ignores other chats' inbox news", async () => {
  const registry = source.registry as AtomRegistry.AtomRegistry;
  const chatAtom = source.chat as Atom.Writable<unknown>;
  const inboxAtom = source.inbox as Atom.Writable<unknown>;
  const chat: AvalonChatState = {
    ...emptyAvalonChat,
    messages: makeAvalonFixtureMessages(6).map((message) => ({
      ...message,
      chatId: CHAT,
      orgId: AvalonOrgId.make("org-1"),
    })),
    contiguousSeq: 6,
  };
  const inbox: AvalonInboxState = {
    chats: [summary("chat-open", 6), summary("chat-other", 1)],
    waiting: [],
  };
  registry.set(chatAtom, synced(chat));
  registry.set(inboxAtom, synced(inbox));

  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <AvalonChatScreen
          route={{ params: { environmentId: "env-1", orgId: "org-1", chatId: CHAT } }}
        />
      </RegistryContext>,
    ),
  );
  expect(drawn.messages).toBeGreaterThan(0);

  Object.assign(drawn, { screen: 0, list: 0, messages: 0, draft: 0 });
  await act(async () =>
    registry.set(
      inboxAtom,
      synced(
        applyAvalonInboxEvent(inbox, {
          _tag: "chat",
          chat: summary("chat-other", 9),
          cursor: null,
        }),
      ),
    ),
  );
  expect(drawn).toEqual({ screen: 0, list: 0, messages: 0, draft: 0 });

  await act(async () => root.unmount());
});

it("routes signed-out, unauthorized, unpaired, and noHost open chats to AvalonJoin and AvalonRecover", async () => {
  const registry = source.registry as AtomRegistry.AtomRegistry;
  const host = document.createElement("div");
  const root = createRoot(host);

  let renderSeq = 0;
  const renderOpenChat = async () => {
    chatEnv.navigated.length = 0;
    renderSeq += 1;
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <AvalonChatScreen
            key={renderSeq}
            route={{ params: { environmentId: "env-1", orgId: "org-1", chatId: CHAT } }}
          />
        </RegistryContext>,
      ),
    );
  };
  const buttons = () => [...host.querySelectorAll("button")];

  // 1. Owner signed out (revoked)
  chatEnv.hostMode = "ready";
  chatEnv.shell = "full";
  chatEnv.revoked = ["env-1"];
  chatEnv.accessEnded = [];
  await renderOpenChat();
  expect(host.textContent).toContain("This phone was signed out");
  expect(host.textContent).not.toMatch(/ask the owner/i);
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Sign in again")
      ?.click(),
  );
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Use a recovery code")
      ?.click(),
  );
  expect(chatEnv.navigated).toEqual(["AvalonJoin", "AvalonRecover"]);

  // 2. Teammate access ended
  chatEnv.shell = "chatOnly";
  chatEnv.revoked = ["env-1"];
  chatEnv.accessEnded = ["env-1"];
  await renderOpenChat();
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Use a recovery code")
      ?.click(),
  );
  expect(chatEnv.navigated).toEqual(["AvalonRecover"]);

  // 3. Unauthorized owner (no dead end; resolves copy cleanly and exposes both buttons)
  chatEnv.shell = "full";
  chatEnv.revoked = [];
  chatEnv.accessEnded = [];
  chatEnv.hostMode = "unauthorized";
  await renderOpenChat();
  expect(host.textContent).toContain("Sign in again with a device link or recovery code.");
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Sign in again")
      ?.click(),
  );
  await act(async () =>
    buttons()
      .find((b) => b.textContent === "Use a recovery code")
      ?.click(),
  );
  expect(chatEnv.navigated).toEqual(["AvalonJoin", "AvalonRecover"]);

  // 4. Unpaired and noHost in Avalon-only mode route to AvalonJoin + AvalonRecover, never SettingsEnvironmentNew
  for (const mode of ["unpaired", "noHost"] as const) {
    chatEnv.hostMode = mode;
    await renderOpenChat();
    await act(async () =>
      buttons()
        .find((b) => b.textContent === "Enter a link")
        ?.click(),
    );
    await act(async () =>
      buttons()
        .find((b) => b.textContent === "Use a recovery code")
        ?.click(),
    );
    expect(chatEnv.navigated).toEqual(["AvalonJoin", "AvalonRecover"]);
    expect(chatEnv.navigated).not.toContain("SettingsEnvironmentNew");
  }

  // Restore defaults
  chatEnv.hostMode = "ready";
  chatEnv.shell = "full";
  chatEnv.revoked = [];
  chatEnv.accessEnded = [];
  await act(async () => root.unmount());
});
