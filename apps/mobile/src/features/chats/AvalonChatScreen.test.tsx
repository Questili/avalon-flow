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

const { drawn, source, stub, box, chatEnv } = vi.hoisted(() => {
  const nothing = () => null;
  const hook = () => ({});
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
vi.mock("@react-navigation/native", () =>
  stub({
    useNavigation: () => ({
      goBack: () => {},
      navigate: (name: string) => chatEnv.navigated.push(name),
    }),
  }),
);
vi.mock("../../lib/avalonOnly", () => ({ AVALON_ONLY: true }));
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
vi.mock("./components/AvalonScreenState", async () => {
  const { useNavigation } = await import("@react-navigation/native");
  const { useMessages } = await import("gt-react-native");
  const { EmptyState } = await import("../../components/ui/EmptyState");
  const { Button } = await import("../../components/ui/Button");
  const { avalonSignedOutView } = await import("./components/avalonSignedOutState");
  return stub({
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
  expect(host.textContent).toContain(
    "Sign in again with a pairing link, pairing code, or recovery code.",
  );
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
        .find((b) => b.textContent === "Enter pairing code")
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
