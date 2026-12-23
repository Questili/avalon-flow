// Keep the vi.mock stubs below aligned with AvalonChatScreen's imports: any new hook or component
// imported by the screen should be stubbed intentionally rather than falling through to `{}`.
import { RegistryContext } from "@effect/atom-react";
import { makeAvalonFixtureMessages } from "@t3tools/client-runtime/avalon/avalonChatFixtures";
import {
  applyAvalonChatEvent,
  applyAvalonInboxEvent,
  emptyAvalonChat,
  type AvalonChatState,
  type AvalonInboxState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWakeupId,
  type AvalonChatSummary,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;
type Row = { readonly key: string };

const { drawn, source, stub, box } = vi.hoisted(() => {
  const nothing = () => null;
  const hook = () => ({});
  return {
    /** How often each part of the open chat drew. */
    drawn: { screen: 0, list: 0, messages: 0, draft: 0 },
    source: { chat: null as unknown, inbox: null as unknown, registry: null as unknown },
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

vi.mock("react-native", () =>
  stub({
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Platform: { OS: "ios", select: (choices: Record<string, unknown>) => choices.ios },
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten: <T,>(style: T) => style,
      hairlineWidth: 1,
    },
    View: box,
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  }),
);
vi.mock("@legendapp/list/keyboard", () => ({
  KeyboardAwareLegendList: (props: {
    readonly data: ReadonlyArray<Row>;
    readonly renderItem: (row: { readonly item: Row; readonly index: number }) => ReactNode;
  }) => {
    drawn.list += 1;
    return props.data.map((item, index) => (
      <div key={item.key}>{props.renderItem({ item, index })}</div>
    ));
  },
}));
vi.mock("./components/AvalonMessageBubble", async (importOriginal) => {
  const real = await importOriginal<typeof import("./components/AvalonMessageBubble")>();
  return {
    ...real,
    AvalonMessageBubble: () => {
      drawn.messages += 1;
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
      { chat: () => source.chat, inbox: () => source.inbox },
      { get: (target, key) => (typeof key === "string" && key in target ? target[key] : read) },
    ),
  };
});
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: new Proxy({}, { get: (_, key) => Reflect.get(source.registry as object, key) }),
}));
vi.mock("./state/useAvalonHost", () => ({
  avalonHostConnected: () => true,
  useAvalonHostAt: (environmentId: string) => {
    // Read once each time the screen itself draws.
    drawn.screen += 1;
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
vi.mock("@react-navigation/native", () => stub());
vi.mock("react-native-keyboard-controller", () =>
  stub({ KeyboardEvents: { addListener: () => ({ remove: () => {} }) } }),
);
vi.mock("react-native-reanimated", () => stub());
vi.mock("react-native-safe-area-context", () => stub());
vi.mock("uniwind", () => stub());
vi.mock("expo-haptics", () => stub());
vi.mock("expo-clipboard", () => stub());
vi.mock("expo-image", () => stub());
vi.mock("../../components/ui/AppBar", () => stub());
vi.mock("../../components/ui/AppSymbol", () => stub());
vi.mock("../../components/ui/AppText", () => stub());
vi.mock("../../components/ui/Menu", () => stub());
vi.mock("./components/AvalonFilesUndoToast", () => stub());
vi.mock("../../components/ui/Button", () => stub());
vi.mock("../../components/ui/Chip", () => stub());
vi.mock("../../components/ui/ControlPill", () => stub());
vi.mock("../../components/ui/Dialog", () => stub());
vi.mock("../../components/ui/EmptyState", () => stub());
vi.mock("../../components/ui/ErrorBanner", () => stub());
vi.mock("../../components/ui/FilePreviewGallery", () => stub());
vi.mock("../../components/ui/FilePreviewModal", () => stub());
vi.mock("../../components/ui/LoadingStrip", () => stub());
vi.mock("../../components/ui/ScreenScrollView", () => stub());
vi.mock("../../components/ui/useBarInset", () => stub());
vi.mock("../../lib/appState", () => stub());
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
vi.mock("../../state/use-atom-command", () => stub());
vi.mock("../files/FileMarkdownPreview", () => {
  const styles = { nativeTextStyle: {} };
  return { useMarkdownPreviewStyles: () => styles };
});
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => stub());
vi.mock("../settings/appearance/useScaledTextRole", () => stub());
vi.mock("../threads/ThreadFeed", () => stub());
vi.mock("../threads/floating-working-control", () => stub());
vi.mock("../threads/messageImageGallery", () => stub());
vi.mock("./components/AvalonAgentFace", () => stub());
vi.mock("./components/AvalonAnswerWaiting", () => stub());
vi.mock("./components/AvalonAskSheet", () => stub());
vi.mock("./components/AvalonAttachmentImage", () => stub());
vi.mock("./components/AvalonAvatar", () => stub());
vi.mock("./components/AvalonChatPins", () => stub());
vi.mock("./components/AvalonChatTaskPin", () => stub());
vi.mock("./components/AvalonChatTitle", () => stub());
vi.mock("./components/AvalonComposer", () => stub());
vi.mock("./components/AvalonDocRefs", () => stub());
vi.mock("./components/AvalonEmptyChat", () => stub());
vi.mock("./components/AvalonFoldLine", () => stub());
vi.mock("./components/AvalonIntro", () => stub());
vi.mock("./components/AvalonMessagePage", () => stub());
vi.mock("./components/AvalonMessageSheet", () => stub());
vi.mock("./components/AvalonPausedLine", () => stub());
vi.mock("./components/AvalonPresenceLine", () => stub());
vi.mock("./components/AvalonScreenState", () => stub());
vi.mock("./components/AvalonTurnReceiptSheet", () => stub());
vi.mock("./components/avalonTaskDiscussWords", () => stub());
vi.mock("./components/avalonTextGrows", () => stub());
vi.mock("./notifications/AvalonChatPushWatch", () => stub());
vi.mock("./notifications/installAvalonNotifications", () => stub());
vi.mock("./state/avalonChatOnly", () =>
  stub({ useAvalonRevoked: () => [], useAvalonOwnerLevel: () => true }),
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
vi.mock("./components/avalonFeedReveal", () => ({ AvalonFeedReveal: box }));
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

it("draws a streaming reply in its own row and ignores other chats' inbox news", async () => {
  const registry = source.registry as AtomRegistry.AtomRegistry;
  const chatAtom = source.chat as Atom.Writable<unknown>;
  const inboxAtom = source.inbox as Atom.Writable<unknown>;
  let chat: AvalonChatState = {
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

  const stream = async (text: string, offset: number) => {
    chat = applyAvalonChatEvent(
      chat,
      {
        _tag: "draft",
        draftId: "draft-1",
        sourceWakeupId: AvalonWakeupId.make("wake-1"),
        agentId: AvalonAgentId.make("agent-ada"),
        offset,
        text,
      },
      AT,
    );
    await act(async () => registry.set(chatAtom, synced(chat)));
  };
  await stream("Working on it", 0);
  expect(host.textContent).toContain("Working on it");

  Object.assign(drawn, { screen: 0, list: 0, messages: 0, draft: 0 });
  let offset = "Working on it".length;
  for (let token = 1; token <= 10; token++) {
    await stream(` token-${token}`, offset);
    offset += ` token-${token}`.length;
  }
  expect(host.textContent).toContain("token-10");
  expect(drawn).toEqual({ screen: 0, list: 0, messages: 0, draft: 10 });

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
  expect(drawn).toEqual({ screen: 0, list: 0, messages: 0, draft: 10 });

  await act(async () => root.unmount());
});
