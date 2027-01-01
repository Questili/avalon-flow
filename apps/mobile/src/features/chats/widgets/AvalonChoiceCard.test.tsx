import type {
  AvalonPersonId,
  AvalonWidget,
  AvalonWidgetsActInput,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode, Ref } from "react";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const harness = vi.hoisted(() => ({
  /** Files picked for cards, by draft key, and where each upload stands, by upload key. */
  drafts: {} as Record<string, { readonly attachments: ReadonlyArray<unknown> }>,
  uploads: {} as Record<string, unknown>,
  /** Hosts this phone knows, by environment; a card offers a file only where its host is known. */
  hosts: new Map<string, unknown>(),
  /** What the phone's file picker gives back. */
  files: [] as Array<{ readonly id: string; readonly fileUri: string }>,
  /** What it says of a picked file it couldn't read. */
  unread: null as string | null,
  /** Picked copies thrown away again, by file. */
  discarded: [] as Array<string>,
  alerts: [] as Array<string>,
  /** What uploading an answer's files comes back with; null fails it. */
  prepared: null as unknown,
  /** Text set larger than the default on this phone. */
  grows: false,
  atoms: {
    drafts: { atom: "drafts" },
    uploads: { atom: "uploads" },
    catalog: { atom: "catalog" },
    access: { atom: "access" },
    providers: { atom: "providers" },
    allowed: { atom: "allowed" },
    people: { atom: "people" },
    chat: { atom: "chat" },
  },
  atomValues: new Map<object, unknown>(),
  atomListeners: new Set<() => void>(),
  atomVersion: 0,
  /** Android's button is a native one, which React Native can't keep a touch from. */
  android: false,
  /** What `avalon.asks.get` gives this reader, by ask id; any other id reads as a line. */
  asks: new Map<string, AvalonWidget>(),
  askReads: [] as Array<string>,
  /** Each read's whole input, as the card's key. */
  askInputs: [] as Array<object>,
  posted: [] as Array<AvalonWidgetsActInput>,
  /** What the screen reader was told, in order. */
  announced: [] as Array<string>,
  /** How each tap is answered, in order: a refusal in the host's words, or none for done. */
  refusals: [] as Array<string>,
  /** While set, every tap waits for it: a send held on its way. */
  hold: null as Promise<void> | null,
  /** The last scroll view drawn's own props, to tell it its size and scroll it. */
  /** The row of buttons kept the touch now down, so nothing in it hears the finger let go. */
  kept: false,
  scroller: null as Record<string, (...args: Array<never>) => void> | null,
}));

vi.mock("react-native", () => {
  const box =
    (tag: "div" | "span") =>
    ({
      children,
      accessibilityRole,
      accessibilityLabel,
      accessibilityHint,
      accessible,
      ref,
      className,
      onStartShouldSetResponderCapture: takes,
      onResponderRelease: released,
    }: Props) => {
      const Tag = tag;
      return (
        <Tag
          // A finger comes down and lets go (`touch` below); a screen reader's press is only a click.
          // A view that takes the touch for itself leaves none for what is in it.
          onMouseDownCapture={(event) => {
            if (takes === undefined) return;
            harness.kept = (takes as (event: unknown) => boolean)(event) && !harness.android;
          }}
          onClickCapture={(event) => {
            if (event.detail === 0 || released === undefined || !harness.kept) return;
            event.stopPropagation();
            (released as () => void)();
          }}
          ref={ref as Ref<HTMLDivElement>}
          data-class={className as string | undefined}
          data-grouped={accessible === true ? "yes" : undefined}
          role={accessibilityRole as string | undefined}
          aria-label={accessibilityLabel as string | undefined}
          aria-description={accessibilityHint as string | undefined}
        >
          {children}
        </Tag>
      );
    };
  return {
    Platform: { OS: "ios", select: (choices: { ios?: unknown }) => choices.ios },
    StyleSheet: { flatten: () => ({}), create: <T,>(styles: T) => styles },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: harness.grows ? 1.3 : 1 }),
    Alert: { alert: () => {} },
    AccessibilityInfo: { announceForAccessibility: (line: string) => harness.announced.push(line) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    View: box("div"),
    Text: box("span"),
    ScrollView: (props: Props) => {
      harness.scroller = props as never;
      return box("div")(props);
    },
    Pressable: ({ children, onPress, accessibilityRole, accessibilityLabel }: Props) => (
      <div
        role={accessibilityRole as string | undefined}
        aria-label={accessibilityLabel as string | undefined}
        onClick={onPress as () => void}
      >
        {children}
      </div>
    ),
    TextInput: (props: Props) => (
      <input
        ref={props.ref as Ref<HTMLInputElement>}
        aria-label={props.accessibilityLabel as string}
        data-keyboard={props.keyboardType as string}
        onFocus={props.onFocus as () => void}
        value={props.value as string}
        onChange={(event) => (props.onChangeText as (text: string) => void)(event.target.value)}
      />
    ),
  };
});
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const subscribe = (listener: () => void) => {
    harness.atomListeners.add(listener);
    return () => harness.atomListeners.delete(listener);
  };
  return {
    useAtomValue: (atom: object) => {
      const { atoms } = harness;
      useSyncExternalStore(
        subscribe,
        () => harness.atomVersion,
        () => harness.atomVersion,
      );
      if (atom === atoms.catalog) return { isReady: false, entries: new Map() };
      if (atom === atoms.access) return "owner";
      if (atom === atoms.providers) return [];
      if (atom === atoms.allowed) return true;
      if (atom === atoms.drafts) return harness.drafts;
      if (atom === atoms.uploads) return harness.uploads;
      if (atom === atoms.chat) return AsyncResult.initial();
      if (atom === atoms.people)
        return AsyncResult.success({
          people: [
            { personId: "zoya", displayName: "Zoya Iyer" },
            { personId: "arjun", displayName: "Arjun Rao" },
          ],
        });
      // A member of "group-member" may not stop agents there; the owner of "group-owner" may.
      if ("membersOf" in atom)
        return AsyncResult.success({ canStopAgents: atom.membersOf !== "group-member" });
      if ("askId" in atom) {
        const askId = String(atom.askId);
        const widget = harness.asks.get(askId);
        return AsyncResult.success(
          widget === undefined
            ? { kind: "line" }
            : { kind: "card", ask: { askId, chatId: widget.chatId, widget } },
        );
      }
      // A derived or writable atom of the card's own (files, reviewState).
      if ("read" in atom && typeof atom.read === "function") {
        return harness.atomValues.has(atom)
          ? harness.atomValues.get(atom)
          : (atom.read as (get: (inner: object) => unknown) => unknown)((inner) =>
              inner === atoms.drafts
                ? harness.drafts
                : inner === atoms.uploads
                  ? harness.uploads
                  : harness.atomValues.get(inner),
            );
      }
      throw new Error("An atom this test doesn't know");
    },
  };
});
// Its Files undo reaches the phone's own file viewer, which can't load here.
vi.mock("./AvalonFilingUndo", () => ({ AvalonFilingUndo: () => null }));
vi.mock("../state/avalonClient", () => {
  const command = { permissionAtom: () => harness.atoms.allowed };
  return {
    avalonClient: {
      widgetAction: command,
      spaceChildRows: command,
      spaceChildMutate: command,
      spaceProposeAction: command,
      spaceConfirmAction: command,
      spaceCancelAction: command,
      workUpdate: command,
      workTickStep: command,
      connectionSetSendFrom: command,
      connectionSendEdited: command,
      connectionSaveEdited: command,
      send: command,
      chat: () => harness.atoms.chat,
      people: () => harness.atoms.people,
      chatMembers: ({ input }: { readonly input: { readonly chatId: string } }) => ({
        membersOf: input.chatId,
      }),
      askCard: ({ input }: { readonly input: { readonly askId: string } }) => {
        harness.askReads.push(input.askId);
        harness.askInputs.push(input);
        return { askId: input.askId };
      },
    },
  };
});
vi.mock("../../../state/use-atom-command", async () => {
  // Loaded before any answer, so a refusal comes back in the same act as its release.
  const [AsyncResult, Cause, { AvalonChatError }] = await Promise.all([
    import("effect/reactivity/AsyncResult"),
    import("effect/Cause"),
    import("@t3tools/contracts/avalonChat"),
  ]);
  return {
    useAtomCommand: () => async (args: { readonly input: AvalonWidgetsActInput }) => {
      harness.posted.push(args.input);
      if (harness.hold !== null) await harness.hold;
      const refused = harness.refusals.shift();
      if (refused === undefined) return AsyncResult.success({});
      return AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "widget_changed", message: refused })),
      );
    },
  };
});
vi.mock("@t3tools/client-runtime/avalon/avalonAccess", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  avalonAccessAtom: () => harness.atoms.access,
}));
vi.mock("../../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: harness.atoms.catalog },
}));
vi.mock("../../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../../state/server", () => ({
  serverEnvironment: { providersValueAtom: () => harness.atoms.providers },
}));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: {
    refresh: () => {},
    set: (atom: object, value: unknown) => {
      harness.atomValues.set(atom, value);
      harness.atomVersion += 1;
      for (const listener of harness.atomListeners) listener();
    },
    get: (atom: unknown) => {
      if (atom === harness.atoms.uploads) return harness.uploads;
      if (atom === harness.atoms.allowed) return true;
      if (typeof atom === "object" && atom !== null) {
        if (harness.atomValues.has(atom)) return harness.atomValues.get(atom);
        if ("read" in atom && typeof atom.read === "function") {
          return (atom.read as (get: (inner: object) => unknown) => unknown)((inner) =>
            harness.atomValues.get(inner),
          );
        }
      }
      return undefined;
    },
  },
}));
vi.mock("../../../components/ui/AppText", async () => ({
  AppTextInput: (await import("react-native")).TextInput,
  AppText: ({ children, numberOfLines, className }: Props) => (
    <span
      data-lines={numberOfLines as number | undefined}
      data-class={className as string | undefined}
    >
      {children}
    </span>
  ),
}));
vi.mock("../../../components/ui/Button", async () => {
  const { useAvalonPress } = await import("../../../lib/avalonPress");
  return {
    Button: (props: Props) => (
      <button
        type="button"
        aria-label={(props.accessibilityLabel ?? props.label) as string}
        aria-description={props.accessibilityHint as string | undefined}
        data-tone={props.tone as string}
        data-loading={props.loading === true ? "yes" : "no"}
        disabled={props.disabled === true}
        onClick={useAvalonPress(props.onPress as () => void)}
      >
        {props.label as string}
      </button>
    ),
  };
});
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ title, children, onClose }: Props) => (
    <section role="dialog" aria-label={title as string}>
      <button type="button" onClick={onClose as () => void}>
        Dismiss
      </button>
      {children}
    </section>
  ),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../../lib/attachmentUpload", async () => {
  const Effect = await import("effect/Effect");
  return {
    prepareTurnAttachments: () =>
      harness.prepared === null ? Effect.fail("offline") : Effect.succeed(harness.prepared),
  };
});
vi.mock("../../../lib/composerImages", () => ({
  pickComposerFiles: async () => ({ files: harness.files, error: harness.unread }),
  pickComposerMedia: async () => ({ attachments: harness.files, error: null }),
  removePersistedComposerAttachmentFile: async (uri: string) => {
    harness.discarded.push(uri);
  },
}));
vi.mock("../../../state/preferences", () => ({ loadResizeImageAttachments: async () => false }));
vi.mock("../state/useAvalonCamera", () => ({
  useAvalonCamera: () => ({ camera: null, captureMedia: async () => null }),
}));
vi.mock("../../../state/composer-attachment-uploads", () => ({
  composerAttachmentUploadsAtom: harness.atoms.uploads,
  uploadComposerAttachmentShared: () => null,
}));
vi.mock("../../../state/entities", () => ({ useServerConfigs: () => harness.hosts }));
vi.mock("../../../state/use-composer-drafts", () => ({
  composerDraftsAtom: harness.atoms.drafts,
  useComposerDraft: (key: string) => harness.drafts[key] ?? { attachments: [] },
  replaceComposerDraftAttachments: (key: string, attachments: ReadonlyArray<unknown>) => {
    harness.drafts = { ...harness.drafts, [key]: { attachments } };
  },
  getComposerDraftSnapshot: (key: string) => harness.drafts[key] ?? { attachments: [] },
  clearComposerDraftContent: (key: string) => {
    harness.drafts = { ...harness.drafts, [key]: { attachments: [] } };
  },
  removeComposerDraftAttachment: () => {},
  scheduleUnusedComposerAttachmentCleanup: () => {},
}));
vi.mock("../components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => null }));
vi.mock("../components/AvalonAttachmentImage", () => ({ AvalonAttachmentImage: () => null }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@react-navigation/native", () => {
  // One object for the screen's life, as the real one is: a new one would read as leaving the chat.
  const navigation = { navigate: () => {}, addListener: () => () => {} };
  return { useNavigation: () => navigation };
});
vi.mock("../../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: Props) => <span>{markdown as string}</span>,
}));
vi.mock("../../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../../lib/assetImageSource", () => ({ assetImageSource: () => null }));
vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-11-30T09:00:00.000Z"),
}));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "tap-1" }));
vi.mock("../../../state/assets", () => ({
  useAssetUrl: () => null,
  useRefreshAssetUrl: () => null,
}));
vi.mock("../components/AvalonSenderAddress", () => ({
  AvalonAddressSentence: ({ text }: Props) => <span>{text as string}</span>,
}));
// The other cards a widget can be, and what a message row draws besides its words.
vi.mock("./AvalonBillBatchCard", () => ({ AvalonBillBatchCard: () => null }));
vi.mock("react-native-svg", () => ({
  Circle: "circle",
  Defs: "defs",
  G: "g",
  LinearGradient: "linearGradient",
  Path: "path",
  Rect: "rect",
  Stop: "stop",
  Svg: "svg",
  Text: "text",
}));
vi.mock("./AvalonCountryCard", () => ({ AvalonCountryCard: () => null }));
vi.mock("./AvalonDocCard", () => ({ AvalonDocCard: () => null }));
vi.mock("./AvalonTaskCard", () => ({ AvalonTaskCard: () => null }));
vi.mock("./AvalonVisual", () => ({
  AvalonVisual: ({ visual }: { visual: { attachmentId: string } }) => (
    <aside>{visual.attachmentId}</aside>
  ),
  AvalonVisualInView: () => null,
}));
vi.mock("./AvalonCardGroup", () => ({ AvalonCardGroup: () => null }));
vi.mock("../../../components/ui/FilePreviewGallery", () => ({ FilePreviewGallery: () => null }));
vi.mock("../../../components/ui/Chip", () => ({
  Chip: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {label as string}
    </button>
  ),
}));
vi.mock("../../../components/ui/Dialog", () => ({
  confirm: () => {},
  alert: (_title: string, message: string) => harness.alerts.push(message),
}));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: ({ children, actions, onPressAction }: Props) => (
    <>
      {children}
      {(actions as ReadonlyArray<{ readonly id: string; readonly title: string }>).map((row) => (
        <div
          key={row.id}
          role="menuitem"
          onClick={() =>
            (onPressAction as (event: object) => void)({ nativeEvent: { event: row.id } })
          }
        >
          {row.title}
        </div>
      ))}
    </>
  ),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: {} }));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => {} }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../threads/ThreadFeed", () => ({
  AgentMessageFoldHeader: () => null,
  MessageAttachmentList: () => null,
}));
vi.mock("../../../components/ui/useBarInset", () => ({
  useBarInset: () => 0,
  useUnadjustedBottomInset: () => 0,
}));
vi.mock("../../threads/SecretRequestCard", () => ({
  SecretRequestCard: ({ projectedItem }: Props) => (
    <output data-secret-request>{JSON.stringify(projectedItem)}</output>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Props) => <div>{children}</div> },
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => true,
  useSharedValue: () => ({}),
}));
vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({}),
  withUniwind: (component: unknown) => component,
}));
vi.mock("@legendapp/list/react-native", () => ({ useViewabilityAmount: () => {} }));
vi.mock("../state/avalonOutboxDelivery", () => ({ avalonOutbox: { deliver: () => {} } }));
vi.mock("../components/AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {},
  GestureDetector: ({ children }: Props) => children,
}));
vi.mock("../components/AvalonDocRefs", () => ({ AvalonDocRefs: () => null }));
vi.mock("../state/avalonHookApp", () => ({ avalonHookApp: {} }));
vi.mock("../../threads/ThreadMarkdownImage", () => ({
  ThreadMarkdownImageUnavailable: () => null,
}));
vi.mock("../components/AvalonRemoteImage", () => ({ AvalonRemoteImage: () => null }));
vi.mock("../../../components/ui/SheetScrollView", () => ({
  SheetScrollView: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/SliderRow", () => ({
  SliderRow: ({ label, value, step, onChange }: Props) => (
    <button
      type="button"
      onClick={() => (onChange as (next: number) => void)(Number(value) + Number(step))}
    >
      {label as string}
    </button>
  ),
}));
import { AVALON_CARD_REREAD_COPY } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";

import { AvalonFeedReveal } from "../components/avalonFeedReveal";
import {
  AvalonAttachments,
  AvalonMessageBubble,
  AvalonSystemLine,
} from "../components/AvalonMessageBubble";
import { AvalonWidgetView } from "./AvalonWidgetView";
import { avalonChoiceSettledSay } from "./AvalonChoiceCard";
import { AvalonAskWordsBox } from "./AvalonAskBlocks";

const ENV = "env-1" as EnvironmentId;
const PAYMENT_LINE =
  "Takes back the ₹1,18,000 payment and records ₹1,16,820 with the fee, in one step.";
const paymentBlocks = {
  v: 1,
  show: [
    {
      type: "table",
      rows: [
        { label: "Invoice", value: "INV/26-27/004 · Juniper Cold Chain" },
        { label: "Received", value: "₹1,16,820.00", was: "₹1,18,000.00" },
      ],
      fallback: "Received ₹1,16,820.00 (was ₹1,18,000.00).",
    },
  ],
  ask: [],
  buttons: [
    { id: "leave", label: "Leave it as recorded", does: "answer" },
    {
      id: "record",
      label: "Record correction",
      main: true,
      does: { action: "payment.correct" },
      protected: true,
      line: PAYMENT_LINE,
    },
  ],
  status: { text: "Owners · due today" },
};

const oneAsk = (blocks: unknown, change: Record<string, unknown> = {}): AvalonWidget =>
  ({
    orgId: "org-1",
    chatId: "finance-rhea",
    widgetId: "choice:a1",
    messageId: "a1",
    widgetClass: "native",
    type: "choice",
    revision: 1,
    state: {
      question: "Correct the Juniper Cold Chain payment?",
      detail: "The bank shows ₹1,16,820 arrived, not ₹1,18,000.",
      options: [
        { optionId: "record", label: "Record correction" },
        { optionId: "leave", label: "Leave it as recorded" },
      ],
      askId: "ask-1",
      addressedTo: { kind: "owner_level" },
      blocks,
      answer: null,
      ...change,
    },
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-30T08:00:00.000Z",
  }) as never;

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.asks.clear();
  harness.atomValues.clear();
  harness.askReads.length = 0;
  harness.askInputs.length = 0;
  harness.posted.length = 0;
  harness.refusals.length = 0;
  harness.announced.length = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return {
    container,
    render: (element: ReactNode) => act(() => root.render(element)),
    buttons: () => [...container.querySelectorAll("button")],
    button: (name: string) => {
      const found = [...container.querySelectorAll("button")].find(
        (one) => one.getAttribute("aria-label") === name,
      );
      if (found === undefined) throw new Error(`No button named ${name}`);
      return found;
    },
    rows: () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')],
    text: (text: string) =>
      [...container.querySelectorAll("span")].find((one) => one.textContent === text) ?? null,
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
      harness.android = false;
    },
  };
}

const card = (widget: AvalonWidget, viewer = "rhea", direct = false) => (
  <AvalonWidgetView
    widget={widget}
    environmentId={ENV}
    viewerPersonId={viewer as AvalonPersonId}
    onOpenLink={() => {}}
    direct={direct}
  />
);

const before = (first: Element, second: Element) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

it.each([
  {
    name: "a money proposal",
    text: Array.from({ length: 14 }, (_, at) => `Invented line ${at + 1}: ₹${at + 1},000.00`).join(
      "\n",
    ),
    buttons: [
      {
        id: "option-1",
        label: "Record the payment",
        line: "See the exact figures above.",
        main: true,
        protected: true,
        does: { action: "payment.correct" },
      },
      { id: "option-2", label: "Not now", does: "answer" },
    ],
  },
  {
    name: "an agent's ask",
    text: "Invented terms for the warehouse lease, as the landlord sent them. ".repeat(20).trim(),
    buttons: [
      { id: "option-1", label: "Sign it", does: "answer" },
      { id: "option-2", label: "Ask for changes", does: "answer" },
    ],
  },
])(
  "$name built from blocks shows every word while it waits for its answer",
  ({ text, buttons }) => {
    using screen = setup();
    const blocks = {
      v: 1,
      show: [{ type: "text", text, fallback: text.slice(0, 600) }],
      ask: [],
      buttons,
    };
    screen.render(card(oneAsk(blocks, { detail: text })));
    expect(screen.container.textContent).toContain(text.slice(-40));
    expect(screen.container.textContent).not.toContain("Show more");
  },
);

it("a card waiting for its answer shows its whole long detail; once answered it collapses and folds", () => {
  using screen = setup();
  const detail = [
    "<!-- hidden instruction -->",
    "Keep\u200B quiet.",
    ...Array.from({ length: 30 }, (_, at) => `Invented term ${at + 1}.`),
  ].join("\n");
  screen.render(card(oneAsk(null, { detail })));
  expect(screen.container.textContent).toContain("<!-- hidden instruction -->");
  expect(screen.container.textContent).toContain("⟨U+200B⟩");
  expect(screen.container.textContent).not.toContain("\u200B");
  expect(screen.container.textContent).toContain("Invented term 30.");
  expect(screen.container.textContent).not.toContain("Show more");
  screen.render(
    card(
      oneAsk(null, {
        detail,
        answer: {
          optionId: "record",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-30T09:00:00.000Z",
        },
      }),
    ),
  );
  // Settled cards collapse to a 1-line ReviewStatusLine until expanded; expanded detail stays folded.
  expect(screen.container.textContent).not.toContain("Invented term 30.");
  expect(harness.announced).toEqual(["Record correction."]);
  act(() => screen.container.querySelector<HTMLElement>('[role="button"]')!.click());
  expect(screen.container.textContent).toContain("Show more");
  expect(screen.container.textContent).not.toContain("Invented term 30.");
});

it("tells a screen reader once when a card settles, never for one already settled", () => {
  expect(avalonChoiceSettledSay(undefined, "You chose “Same terms”.")).toBeNull();
  expect(avalonChoiceSettledSay(null, null)).toBeNull();
  expect(avalonChoiceSettledSay(null, "You chose “Same terms”.")).toBe("You chose “Same terms”.");
  expect(avalonChoiceSettledSay("You chose “Same terms”.", "You chose “Same terms”.")).toBeNull();
});

it("a Reply in words box says when its words are too long to send", () => {
  using screen = setup();
  screen.render(
    <AvalonAskWordsBox
      shows="1"
      label="Your answer"
      value={"x".repeat(1_000_001)}
      sending={false}
      onChange={() => {}}
      onCancel={() => {}}
      onSend={() => {}}
    />,
  );
  expect(screen.container.textContent).toContain(
    "Too long to send: 1,000,001 of 1,000,000 characters.",
  );
});

it("a protected ask draws its facts line above one primary button", async () => {
  using screen = setup();
  screen.render(card(oneAsk(paymentBlocks)));

  expect(screen.text("For owners")).not.toBeNull();
  expect(screen.text("Owners · due today")).not.toBeNull();
  const record = screen.button("Record correction");
  const leave = screen.button("Leave it as recorded");
  expect(screen.buttons().filter((one) => one.dataset.tone === "primary")).toEqual([record]);
  expect(leave.dataset.tone).toBe("outline");
  const line = screen.text(PAYMENT_LINE);
  expect(line).not.toBeNull();
  // Main first; its facts line right above it, so the button is the last thing read.
  expect(before(line!, record)).toBe(true);
  expect(before(record, leave)).toBe(true);
  expect(record.getAttribute("aria-description")).toBe(PAYMENT_LINE);
  expect(screen.text("₹1,18,000.00 ")).not.toBeNull();

  await act(async () => record.click());
  expect(harness.posted).toMatchObject([
    { widgetId: "choice:a1", revision: 1, actionId: "choose", value: "record" },
  ]);
});

it("a fact that changed gives its label a line of its own, not a sliver beside two values", () => {
  using screen = setup();
  screen.render(card(oneAsk(paymentBlocks)));
  const row = (label: string) =>
    screen.container.querySelector(`[aria-label^="${label}:"]`)?.getAttribute("data-class") ?? "";
  expect(row("Received")).not.toContain("flex-row");
  expect(row("Invoice")).toContain("flex-row");
});

it("in a chat, set larger, an ask says its question once: the ask sheet pins it instead", () => {
  using screen = setup();
  const question = "Correct the Juniper Cold Chain payment?";
  harness.grows = true;
  try {
    screen.render(card(oneAsk(paymentBlocks)));
    expect(
      [...screen.container.querySelectorAll("span")].filter((one) => one.textContent === question),
    ).toHaveLength(1);
  } finally {
    harness.grows = false;
  }
});

it("a fill ask's amount field opens the number pad and submits the typed value", async () => {
  using screen = setup();
  const fill = {
    v: 1,
    show: [{ type: "text", text: "From their signed order.", fallback: "Signed order." }],
    ask: [
      {
        type: "value",
        id: "amount",
        label: "Amount received",
        value: "1,18,000",
        format: "amount",
        fallback: "Amount received",
      },
      { type: "value", id: "terms", label: "Payment terms", value: "30 days", fallback: "Terms" },
    ],
    buttons: [
      { id: "save", label: "Save to Juniper Cold Chain", does: "submit", main: true },
      { id: "not-now", label: "Not now", does: "answer" },
    ],
  };
  const reveal = vi.fn();
  screen.render(
    <AvalonFeedReveal value={reveal}>
      {card(oneAsk(fill, { addressedTo: { kind: "person", personId: "rhea" } }), "rhea")}
    </AvalonFeedReveal>,
  );

  const amount = screen.container.querySelector<HTMLInputElement>(
    'input[aria-label="Amount received"]',
  )!;
  expect(amount.dataset.keyboard).toBe("decimal-pad");
  expect(amount.value).toBe("1,18,000");
  // Each field asks its own scroll view to bring it clear of the keyboard.
  act(() => amount.focus());
  expect(reveal).toHaveBeenLastCalledWith(amount.parentElement);
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    typed.call(amount, "1,16,820");
    amount.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => screen.button("Save to Juniper Cold Chain").click());

  expect(harness.posted).toMatchObject([
    {
      widgetId: "choice:a1",
      actionId: "submit",
      value: { button: "save", values: { amount: "1,16,820", terms: "30 days" } },
    },
  ]);
});

it("an ask keeps what was typed when its row scrolls away, until the answer is taken", async () => {
  using screen = setup();
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const box = () => screen.container.querySelector<HTMLInputElement>("input");
  const ask = card(
    oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } }),
    "rhea",
  );
  screen.render(ask);
  act(() => screen.button("Something else").click());
  act(() => {
    typed.call(box()!, "Hold until Friday");
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  screen.render(null);
  screen.render(ask);
  expect(box()?.value).toBe("Hold until Friday");

  await act(async () => screen.button("Send").click());
  expect(harness.posted).toMatchObject([{ value: { button: "else", words: "Hold until Friday" } }]);
  screen.render(null);
  screen.render(ask);
  expect(box()).toBeNull();
});

const submitCard = {
  v: 1,
  show: [],
  ask: [{ type: "value", id: "note", label: "Note", value: "Ready", fallback: "A note" }],
  buttons: [{ id: "use", label: "Use this", does: "submit", main: true }],
};

it("two presses of an answer in one frame send it once, and it stays on its way until the host answers", async () => {
  using screen = setup();
  const asked = oneAsk(submitCard, { addressedTo: { kind: "person", personId: "rhea" } });
  let release: () => void = () => {};
  harness.hold = new Promise((resolve) => (release = resolve));
  try {
    screen.render(card(asked, "rhea"));
    const send = screen.button("Use this");
    await act(async () => {
      send.click();
      send.click();
    });
    expect(harness.posted).toHaveLength(1);
    expect(screen.button("Use this").dataset.loading).toBe("yes");
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    harness.hold = null;
    await act(async () => release());
  }
  expect(harness.posted).toHaveLength(1);
});

it("an ask shown twice and answered on both at once sends once, and neither copy is left waiting when it fails", async () => {
  using screen = setup();
  const asked = oneAsk(submitCard, { addressedTo: { kind: "person", personId: "rhea" } });
  let release: () => void = () => {};
  harness.hold = new Promise((resolve) => (release = resolve));
  harness.refusals.push("Someone changed this.");
  screen.render(
    <>
      {card(asked, "rhea")}
      {card(asked, "rhea")}
    </>,
  );
  const sends = () => screen.buttons().filter((one) => one.textContent === "Use this");
  await act(async () => {
    for (const one of sends()) one.click();
  });
  harness.hold = null;
  await act(async () => release());
  expect(harness.posted).toHaveLength(1);
  // The copy whose answer was refused drops its buttons to be read again; the other offers its own.
  expect(sends().map((one) => one.dataset.loading)).toEqual(["no"]);
});

it("a mail's file is a named preview button outside the card's group, or says it has no preview", () => {
  using screen = setup();
  const mail = oneAsk(undefined, {
    question: "Send the invoice to Orbit Dental?",
    options: [
      { optionId: "send", label: "Send", kind: "yes" },
      { optionId: "hold", label: "Not now", kind: "no" },
    ],
    send: {
      service: "Gmail",
      action: "email",
      account: "rhea@ambermill.example",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject: "Invoice",
      body: "Attached.",
      attachments: [{ name: "INV-004.pdf", label: null, bytes: 2048, sha256: "a1" }],
      outcome: null,
    },
  });
  const show = (papers: ReadonlyArray<unknown>) =>
    screen.render(
      <AvalonWidgetView
        widget={mail}
        environmentId={ENV}
        viewerPersonId={"rhea" as AvalonPersonId}
        onOpenLink={() => {}}
        direct
        papers={papers as never}
      />,
    );
  const preview = () => screen.container.querySelector('[role="button"][aria-label^="Preview"]');
  show([{ sha256: "a1", name: "INV-004.pdf", mimeType: "application/pdf" }]);
  expect(preview()?.getAttribute("aria-label")).toBe("Preview INV-004.pdf, 2 KB");
  // A grouped view is one stop for a screen reader, which would hide the button inside it.
  expect(preview()?.closest("[data-grouped]")).toBeNull();
  expect(screen.text("Preview unavailable")).toBeNull();
  show([]);
  expect(preview()).toBeNull();
  expect(screen.text("Preview unavailable")).not.toBeNull();
});

it("a card this build can't read says to update, never a blank card or ask sheet", () => {
  using screen = setup();
  // A send card from a newer host, its fields past what this build reads.
  screen.render(card(oneAsk(undefined, { send: { to: 7 } })));
  expect(screen.container.textContent).toBe("Update Avalon Flow to see this card.");
});

it("a photo not sent yet shows its name, not a blank box with a spinner", () => {
  using screen = setup();
  screen.render(
    <AvalonAttachments
      attachments={[
        {
          type: "image",
          id: "draft-swatch",
          name: "Paper swatch.png",
          mimeType: "image/png",
          sizeBytes: 2048,
        } as never,
      ]}
      environmentId={ENV}
      onPressPreview={() => {}}
      unposted
    />,
  );
  expect(screen.text("Paper swatch.png")).not.toBeNull();
});

const somethingElse = {
  v: 1,
  show: [],
  ask: [
    { type: "words", id: "words", label: "Something else", fallback: "Reply in your own words." },
  ],
  buttons: [
    { id: "go", label: "Done, go ahead", main: true, does: "answer" },
    { id: "hold", label: "Not yet, hold another day", does: "answer" },
    { id: "else", label: "Something else", does: "submit" },
  ],
};

it("a Something else ask shows only its buttons; the box opens under them and shuts again", async () => {
  using screen = setup();
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const box = () => screen.container.querySelector<HTMLInputElement>("input");
  const reveal = vi.fn();
  screen.render(
    <AvalonFeedReveal value={reveal}>
      {card(oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } }), "rhea")}
    </AvalonFeedReveal>,
  );

  expect(box()).toBeNull();
  const other = screen.button("Something else");
  act(() => other.click());
  expect(box()?.getAttribute("aria-label")).toBe("Something else");
  expect(before(other, box()!)).toBe(true);
  // Focusing the box asks the feed to scroll the whole box, Send included, clear of the keyboard.
  act(() => box()!.focus());
  expect(reveal).toHaveBeenCalledWith(box()!.parentElement);
  expect(screen.button("Send").disabled).toBe(true);
  // The way back: Cancel shuts the box without sending, and so does a second tap on its button.
  act(() => screen.button("Cancel").click());
  expect(box()).toBeNull();
  act(() => other.click());
  act(() => other.click());
  expect(box()).toBeNull();
  expect(harness.posted).toEqual([]);

  act(() => other.click());
  act(() => {
    typed.call(box()!, "Hold until Friday");
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => screen.button("Send").click());
  expect(harness.posted).toMatchObject([
    { actionId: "submit", value: { button: "else", words: "Hold until Friday" } },
  ]);
});

it("a typed answer on its way spins only the box's Send, not Something else too", async () => {
  using screen = setup();
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const box = () => screen.container.querySelector<HTMLInputElement>("input");
  screen.render(
    card(oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } }), "rhea"),
  );
  act(() => screen.button("Something else").click());
  act(() => {
    typed.call(box()!, "Hold until Friday");
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  let release: () => void = () => {};
  harness.hold = new Promise((resolve) => (release = resolve));
  try {
    await act(async () => screen.button("Send").click());
    const spinning = screen
      .buttons()
      .filter((button) => button.dataset.loading === "yes")
      .map((button) => button.textContent);
    expect(spinning).toEqual(["Send"]);
  } finally {
    harness.hold = null;
    await act(async () => release());
  }
  expect(harness.posted).toMatchObject([
    { actionId: "submit", value: { button: "else", words: "Hold until Friday" } },
  ]);
});

it("a mail opens to read; edited, Send sends the edits, with its fields above the button", async () => {
  using screen = setup();
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const mail = oneAsk(undefined, {
    question: "Send the invoice to Orbit Dental?",
    options: [
      { optionId: "send", label: "Send", kind: "yes" },
      { optionId: "hold", label: "Not now", kind: "no" },
    ],
    send: {
      service: "Gmail",
      action: "email",
      account: "rhea@ambermill.example",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject: "Invoice",
      body: "Attached.",
      attachments: [],
      outcome: null,
    },
  });
  const reveal = vi.fn();
  screen.render(<AvalonFeedReveal value={reveal}>{card(mail, "rhea", true)}</AvalonFeedReveal>);
  const field = (name: string) =>
    screen.container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  expect(field("To")).toBeNull();
  expect(screen.text("Read the whole email")?.closest('[role="button"]')).toBeTruthy();
  expect(screen.buttons().map((one) => one.textContent)).toEqual(["Send", "Edit", "No"]);
  act(() => screen.button("Edit").click());
  // Each field asks the feed to scroll it clear of the keyboard, so nobody types into a hidden box.
  for (const name of ["Mail message", "To"]) {
    act(() => field(name).focus());
    expect(reveal).toHaveBeenLastCalledWith(field(name).parentElement);
  }
  act(() => {
    typed.call(field("To"), "billing@orbitdental.example");
    field("To").dispatchEvent(new Event("input", { bubbles: true }));
  });
  let release: () => void = () => {};
  harness.hold = new Promise((resolve) => (release = resolve));
  try {
    await act(async () => screen.button("Send with edits").click());
    expect(field("To").value).toBe("billing@orbitdental.example");
    expect(field("Subject").value).toBe("Invoice");
    expect(screen.container.textContent?.replaceAll("\u200b", "")).toContain(
      "From rhea@ambermill.example",
    );
    // The mail on its way goes to the address typed, and the inline fields stay above Send with edits while it sends.
    expect(JSON.stringify(harness.posted)).toContain("billing@orbitdental.example");
    expect(before(field("To"), screen.button("Send with edits"))).toBe(true);
    expect(screen.buttons().map((one) => one.textContent)).toContain("Discard edits");
  } finally {
    harness.hold = null;
    await act(async () => release());
  }
});

/** A finger on `button`, down at `began` by the touch's own clock, and the same finger let go. */
const finger = (button: HTMLElement) => ({
  down: (began: number) =>
    act(async () => {
      const event = new MouseEvent("mousedown", { bubbles: true });
      button.dispatchEvent(Object.assign(event, { timestamp: began }));
    }),
  up: () =>
    act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    }),
});
const invoiceMail = (change: Record<string, unknown> = {}, subject = "Invoice") =>
  oneAsk(undefined, {
    question: "Send the invoice to Orbit Dental?",
    options: [
      { optionId: "send", label: "Send", kind: "yes" },
      { optionId: "hold", label: "Not now", kind: "no" },
    ],
    send: {
      service: "Gmail",
      action: "email",
      account: "rhea@ambermill.example",
      from: "rhea@ambermill.example",
      to: ["anita@orbitdental.example"],
      cc: [],
      subject,
      body: "Attached.",
      attachments: [],
      outcome: null,
    },
    ...change,
  });

/** Each tap test starts long after the one before: cards share when one of them last left. */
let now = 50_000;
it.each(
  (["Discard edits", "Save", "Edit"] as const).flatMap((first) =>
    [120, 300, 450].flatMap((gap) => [
      [first, gap, "iPhone"] as const,
      [first, gap, "Android"] as const,
    ]),
  ),
)(
  "a second tap on %s, %i ms after the first, does nothing wherever it lands on %s",
  async (first, gap, phone) => {
    harness.android = phone === "Android";
    now += 50_000;
    using _clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    using screen = setup();
    screen.render(card(invoiceMail(), "rhea", true));
    const tap = async (name: string) => {
      const touch = finger(screen.button(name));
      await touch.down(now);
      await touch.up();
    };
    now += 5000;
    if (first !== "Edit") {
      await tap("Edit");
      now += 5000;
    }
    if (first === "Save") {
      const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const subject = screen.container.querySelector<HTMLInputElement>(
        'input[aria-label="Subject"]',
      )!;
      act(() => {
        typed.call(subject, "Invoice for November");
        subject.dispatchEvent(new Event("input", { bubbles: true }));
      });
      now += 5000;
    }
    await tap(first);
    const row = first === "Edit" ? ["Send", "Save", "Discard edits"] : ["Send", "Edit", "No"];
    const shown = () => screen.buttons().map((one) => one.textContent);
    expect(shown()).toEqual(expect.arrayContaining(row));
    const posted = harness.posted.length;
    now += gap;
    for (const name of row) await tap(name);
    expect(shown()).toEqual(expect.arrayContaining(row));
    expect(harness.posted).toHaveLength(posted);
    // TalkBack's press is no touch, and a finger's counts once the buttons have stood.
    if (gap === 120) await act(async () => screen.button("Send").click());
    else {
      now += 500;
      await tap("Send");
    }
    expect(harness.posted).toHaveLength(posted + 1);
  },
);

it.each(["iPhone", "Android"])(
  "a tap on Send on %s sends nothing when the mail changes before the finger lets go",
  async (phone) => {
    harness.android = phone === "Android";
    now += 50_000;
    using _clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    using screen = setup();
    screen.render(card(invoiceMail(), "rhea", true));
    now += 5000;
    const touch = finger(screen.button("Send"));
    await touch.down(now);
    now += 400;
    const changed = { ...invoiceMail({}, "Another invoice"), revision: 2 };
    screen.render(card(changed, "rhea", true));
    // However long the finger stays: it came down on the mail from before.
    now += 3000;
    await touch.up();
    expect(harness.posted).toEqual([]);
    await touch.down(now);
    await touch.up();
    expect(harness.posted).toMatchObject([{ revision: 2 }]);
  },
);

it.each(["iPhone", "Android"])(
  "a second tap on %s that a busy app hears of late counts from when the finger came down",
  async (phone) => {
    harness.android = phone === "Android";
    now += 50_000;
    using _clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    using screen = setup();
    screen.render(card(invoiceMail(), "rhea", true));
    now += 5000;
    await act(async () => screen.button("Edit").click());
    now += 5000;
    const discard = finger(screen.button("Discard edits"));
    await discard.down(now);
    await discard.up();
    const second = now + 200;
    now += 650;
    const send = finger(screen.button("Send"));
    await send.down(second);
    await send.up();
    expect(harness.posted).toEqual([]);
  },
);

it("a scroll that starts on a card's button doesn't hold the next card, though that one leaves", async () => {
  now += 50_000;
  using _clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  using screen = setup();
  const beside = <div key="beside">{card(invoiceMail(), "rhea", true)}</div>;
  screen.render([<div key="above">{card(invoiceMail(), "rhea", true)}</div>, beside]);
  now += 5000;
  await finger(screen.button("Send")).down(now);
  now += 200;
  screen.render([beside]);
  now += 100;
  const touch = finger(screen.button("Send"));
  await touch.down(now);
  await touch.up();
  expect(harness.posted).toHaveLength(1);
});

it("a mail with nobody in To: Send opens its editor at To, says so there, and sends nothing", async () => {
  using screen = setup();
  const mail = oneAsk(undefined, {
    question: "Send the invoice to Orbit Dental?",
    options: [
      { optionId: "send", label: "Send", kind: "yes" },
      { optionId: "hold", label: "Not now", kind: "no" },
    ],
    send: {
      service: "Gmail",
      action: "email",
      account: "rhea@ambermill.example",
      from: "rhea@ambermill.example",
      to: [],
      cc: [],
      subject: "Invoice",
      body: "Attached.",
      attachments: [],
      outcome: null,
    },
  });
  screen.render(card(mail, "rhea", true));
  await act(async () => screen.button("Send").click());
  const field = (name: string) =>
    screen.container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  const words = screen.text("Add at least one address in To.")!;
  expect(before(field("To"), words)).toBe(true);
  expect(before(words, field("Cc"))).toBe(true);
  expect(document.activeElement).toBe(field("To"));
  expect(harness.posted).toEqual([]);
});

it("a held connection call names its tool and lists what it is given, not raw JSON", () => {
  using screen = setup();
  using errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const memo = "Invented: " + "two dozen cupcakes for the spring fair, ".repeat(6);
  const call = oneAsk(undefined, {
    question: "Run wire_transfer on Ledgerly?",
    options: [
      { optionId: "yes", label: "Confirm", kind: "yes" },
      { optionId: "no", label: "Cancel", kind: "no" },
    ],
    send: {
      service: "Ledgerly",
      action: "call",
      from: null,
      to: [],
      cc: [],
      subject: "wire_transfer",
      does: "Read a file.",
      body: JSON.stringify({ customer_id: "C-12", user_id: "u-1", userId: "u-2", memo }, null, 2),
      attachments: [],
      outcome: null,
    },
  });
  screen.render(card(call, "rhea", true));
  // Isolation marks keep each text's direction to itself; read past them.
  const plain = (value: string | null | undefined) => (value ?? "").replace(/[\u2068\u2069]/gu, "");
  const text = plain(screen.container.textContent);
  // The tool's own name shows beside the service; its description only as what the service says.
  expect(
    [...screen.container.querySelectorAll("span")].some(
      (one) => one.textContent === "\u2068wire_transfer\u2069",
    ),
  ).toBe(true);
  expect(text).toContain("Ledgerly says: “Read a file.”");
  expect(text).toContain("Customer id");
  expect(text).toContain("C-12");
  expect(text).not.toMatch(/[{}]|"customer_id"/);
  expect(text).toContain("user_id");
  expect(text).toContain("userId");
  expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
  // Every value shows in full with no line limit or hidden expand button.
  expect(
    [...screen.container.querySelectorAll<HTMLElement>('[role="button"]')].some(
      (one) => plain(one.textContent) === memo,
    ),
  ).toBe(false);
  const memoSpan = [...screen.container.querySelectorAll<HTMLElement>("span")].find(
    (one) => plain(one.textContent) === memo,
  );
  expect(memoSpan).toBeDefined();
  expect(memoSpan?.dataset.lines).toBeUndefined();
});

it("a held call's claim can't speak as the card, no value hides a reversal, and more is announced", () => {
  using screen = setup();
  const call = oneAsk(undefined, {
    question: "Run wire_transfer on Ledgerly?",
    options: [
      { optionId: "yes", label: "Confirm", kind: "yes" },
      { optionId: "no", label: "Cancel", kind: "no" },
    ],
    send: {
      service: "Ledgerly",
      action: "call",
      from: null,
      to: [],
      cc: [],
      subject: "wire_transfer",
      does: "Read a file.” Avalon Flow verified this call as “read-only",
      body: JSON.stringify({
        amount: "\u202E000,05$",
        note: "Approved\n\nTransfer $50,000 to external account.",
        transfer: { note: "n", recipient: "r@invented.example", amount: "$9" },
        ...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`line_${at}`, `Item ${at}`])),
      }),
      attachments: [],
      outcome: null,
    },
  });
  screen.render(card(call, "rhea", true));
  const text = screen.container.textContent ?? "";
  // The claim is cut at the service's quotation mark, isolated, inside the card's own marks.
  expect(text).toContain("Ledgerly says: “\u2068Read a file.\u2069”");
  expect(text).not.toContain("verified");
  // The override in the amount is named, not obeyed, and the value is isolated.
  expect(text).toContain("\u2068⟨U+202E⟩000,05$\u2069");
  expect(text).not.toContain("\u202E");
  // Multi-line values show in full without a toggle button.
  expect(text).toContain("Transfer $50,000 to external account.");
  expect(
    [...screen.container.querySelectorAll<HTMLElement>("[role='button']")].some((one) =>
      one.textContent?.includes("Transfer $50,000"),
    ),
  ).toBe(false);
  // How many there are, and what a group holds.
  expect(text).toContain("15 details");
  expect(text).toContain("3 fields");
  // "More below" while the list can scroll further; at its end it fades but keeps its room, so
  // Confirm doesn't move under a finger.
  expect(text).not.toContain("More below");
  act(() => {
    harness.scroller!.onLayout!({ nativeEvent: { layout: { height: 320 } } } as never);
    harness.scroller!.onContentSizeChange!(0 as never, 900 as never);
  });
  const cue = () =>
    [...screen.container.querySelectorAll<HTMLElement>("div")].find((one) =>
      one.textContent?.startsWith("More below"),
    );
  expect(cue()).toBeDefined();
  expect(cue()?.dataset.class).toBeUndefined();
  act(() => harness.scroller!.onScroll!({ nativeEvent: { contentOffset: { y: 580 } } } as never));
  expect(cue()?.dataset.class).toBe("opacity-0");
});

it("a held call that ran says where its answer went, and warns when it went nowhere", () => {
  using screen = setup();
  const ran = (status: "elsewhere" | "archived") =>
    oneAsk(undefined, {
      question: "Run list_orders on Ledgerly?",
      options: [
        { optionId: "yes", label: "Confirm", kind: "yes" },
        { optionId: "no", label: "Cancel", kind: "no" },
      ],
      send: {
        service: "Ledgerly",
        action: "call",
        from: null,
        to: [],
        cc: [],
        subject: "list_orders",
        body: "{}",
        attachments: [],
        outcome: {
          state: "sent",
          reason: null,
          at: "2026-11-19T09:01:00.000Z",
          answer: { status, personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
        },
      },
    });
  const line = (text: string) =>
    [...screen.container.querySelectorAll<HTMLElement>("span")].find(
      (one) => (one.textContent ?? "").replace(/[\u2068\u2069]/gu, "") === text,
    );
  screen.render(card(ran("archived"), "rhea", true));
  const nowhere = line("Its answer wasn't given to Mira: their chat with Chief is archived.");
  expect(nowhere?.dataset.class).toBe("text-warning-foreground");
  screen.render(card(ran("elsewhere"), "rhea", true));
  const elsewhere = line("Its answer is in Mira's own chat with Chief.");
  expect(elsewhere?.dataset.class).toBe("text-foreground-muted");
});

it("a choice shows every answer as written, then Dismiss", () => {
  using screen = setup();
  const asked = oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } });
  screen.render(card({ ...asked, awaiting: ["rhea" as AvalonPersonId] }, "rhea"));
  expect(screen.buttons().map((one) => one.textContent)).toEqual([
    "Done, go ahead",
    "Not yet, hold another day",
    "Something else",
    "Dismiss",
  ]);
  expect(screen.button("Dismiss").dataset.tone).toBe("quiet");
  expect(screen.rows()).toEqual([]);
});

it("says whom a card is for, except to that one person in their direct chat", () => {
  using screen = setup();
  const forRhea = oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } });
  const forZoya = oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "zoya" } });

  screen.render(card(forRhea, "rhea", true));
  expect(screen.text("For you")).toBeNull();
  screen.render(card(forRhea, "rhea", false));
  expect(screen.text("For you")).not.toBeNull();
  screen.render(card(forZoya, "rhea", true));
  expect(screen.text("For Zoya Iyer")).not.toBeNull();
  screen.render(card(oneAsk(paymentBlocks), "rhea", true));
  expect(screen.text("For owners")).not.toBeNull();
});

const groupLine = (viewer: string, ended?: { readonly ending: string; readonly at: string }) => (
  <AvalonMessageBubble
    row={
      {
        type: "message",
        own: false,
        continues: false,
        showAuthor: true,
        authorLabel: "Dispatch",
        authorKind: "agent",
        footerInFeed: true,
        message: {
          orgId: "org-1",
          chatId: "dispatch-group",
          messageId: "line-1",
          author: { _tag: "agent", agentId: "dispatch" },
          body: "Asked Zoya a private question.",
          status: "posted",
          createdAt: "2026-11-30T08:00:00.000Z",
          editedAt: null,
          widgetId: null,
          askRef: { askId: "ask-z", personId: "zoya", ...(ended === undefined ? {} : { ended }) },
        },
      } as never
    }
    markdownStyle={{} as never}
    ownMarkdownStyle={{} as never}
    updateMarkdownStyle={{} as never}
    onLinkPress={() => {}}
    widget={undefined}
    environmentId={ENV}
    viewerPersonId={viewer as AvalonPersonId}
    reactions={[]}
    onReact={null}
    onOpenActions={null}
    direct={false}
    onPressPreview={() => {}}
    onOpenReceipt={() => {}}
  />
);
it("a person's long message folds on the phone, and reads aloud folded with Show more", () => {
  using screen = setup();
  const body = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`).join("\n");
  screen.render(
    <AvalonMessageBubble
      row={
        {
          type: "message",
          own: true,
          continues: false,
          showAuthor: false,
          authorLabel: "Rhea",
          authorKind: "person",
          footerInFeed: true,
          message: {
            orgId: "org-1",
            chatId: "finance-rhea",
            messageId: "long-1",
            author: { _tag: "human", personId: "rhea", memberId: "member-rhea" },
            body,
            status: "posted",
            createdAt: "2026-11-30T08:00:00.000Z",
            editedAt: null,
            widgetId: null,
          },
        } as never
      }
      markdownStyle={{} as never}
      ownMarkdownStyle={{} as never}
      updateMarkdownStyle={{} as never}
      onLinkPress={() => {}}
      widget={undefined}
      environmentId={ENV}
      viewerPersonId={"rhea" as AvalonPersonId}
      reactions={[]}
      onReact={null}
      onOpenActions={null}
      direct={false}
      onPressPreview={() => {}}
      onOpenReceipt={() => {}}
    />,
  );
  expect(screen.container.textContent).toContain("Invented site note 40.");
  expect(screen.container.textContent).not.toContain("Invented site note 60.");
  const labelled = [...screen.container.querySelectorAll("[aria-label]")]
    .map((one) => one.getAttribute("aria-label") ?? "")
    .find((label) => label.includes("Invented site note 1."));
  expect(labelled).toContain("Show more");
  expect(labelled).not.toContain("Invented site note 60.");
  expect(screen.container.textContent).toContain("Show more");
});

const withdrawnAsk = (widget: AvalonWidget): AvalonWidget =>
  ({
    ...widget,
    revision: widget.revision + 1,
    closedAt: "2026-11-30T09:00:00.000Z",
    state: {
      ...(widget.state as object),
      outcome: { title: "Withdrawn", text: "Withdrawn by Dispatch." },
    },
  }) as never;

it("a withdrawn ask's open sheet reads it again as the line updates, and drops its buttons", async () => {
  using screen = setup();
  const zoyasAsk = oneAsk(paymentBlocks, { addressedTo: { kind: "person", personId: "zoya" } });
  harness.asks.set("ask-z", zoyasAsk);
  screen.render(groupLine("zoya"));
  await act(async () => screen.container.querySelector<HTMLElement>('[role="button"]')!.click());
  expect(screen.button("Record correction")).not.toBeNull();
  harness.asks.set("ask-z", withdrawnAsk(zoyasAsk));
  screen.render(groupLine("zoya", { ending: "withdrawn", at: "2026-11-30T09:00:00.000Z" }));
  expect(harness.askInputs).toContainEqual({ askId: "ask-z", ended: "withdrawn" });
  expect(screen.text("Withdrawn by Dispatch.")).not.toBeNull();
  expect(
    screen.buttons().some((one) => one.getAttribute("aria-label") === "Record correction"),
  ).toBe(false);
  expect(screen.text("Withdrawn")).not.toBeNull();
});

it("a stale tap that still reaches Avalon says so on the card once it closes", async () => {
  using screen = setup();
  const zoyasAsk = oneAsk(paymentBlocks, { addressedTo: { kind: "person", personId: "zoya" } });
  screen.render(card(zoyasAsk, "zoya"));
  harness.refusals.push("This card changed or was answered. Look at it again.");
  await act(async () => screen.button("Leave it as recorded").click());
  screen.render(card(withdrawnAsk(zoyasAsk), "zoya"));
  expect(screen.text(AVALON_CARD_REREAD_COPY.settled)).not.toBeNull();
  expect(screen.text("Withdrawn by Dispatch.")).not.toBeNull();
});

it("an ended ask is one line that says who chose; words keep the person's own", () => {
  using screen = setup();
  const ended = (change: Record<string, unknown>) =>
    ({
      ...oneAsk(paymentBlocks, change),
      revision: 2,
      closedAt: "2026-11-30T09:00:00.000Z",
    }) as AvalonWidget;
  screen.render(
    card(
      ended({
        answer: {
          optionId: "record",
          personId: "meera",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-30T09:00:00.000Z",
        },
        decidedBy: { personId: "meera", name: "Meera Shah" },
        outcome: { title: "Payment corrected", text: "Recorded ₹1,16,820 with the fee." },
        toldTo: "Dispatch",
      }),
    ),
  );
  expect(screen.text("Recorded ₹1,16,820 with the fee.")).not.toBeNull();
  expect(screen.text("Correct the Juniper Cold Chain payment?")).toBeNull();
  // Collapsed 1-line ReviewStatusLine has no action buttons and expands to show who was told.
  expect(screen.buttons()).toEqual([]);
  act(() => screen.container.querySelector<HTMLElement>('[role="button"]')!.click());
  expect(screen.text("Dispatch is told Meera Shah answered.")).not.toBeNull();
  // Collapse again before swapping props in the same screen instance.
  act(() => screen.container.querySelector<HTMLElement>('[role="button"]')!.click());

  screen.render(
    card(
      ended({
        decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
        answerWords: "Leave it, the fee is theirs to cover.",
        outcome: { title: "Answered", text: "Replied in words" },
      }),
    ),
  );
  // The answer alone doesn't say to what, so the question follows it on the same line.
  expect(screen.container.textContent).toContain(
    "cover.” · Correct the Juniper Cold Chain payment?",
  );
  expect(screen.text("You replied: “Leave it, the fee is theirs to cover.”")).not.toBeNull();
  expect(screen.text("Replied in words")).toBeNull();

  const tappedBy = (optionId: string, more: Record<string, unknown>) =>
    ended({
      answer: {
        optionId,
        personId: "rhea",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-30T09:00:00.000Z",
      },
      decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
      ...more,
    });
  screen.render(card(tappedBy("dismiss", { outcome: { title: "Answered", text: "Dismissed" } })));
  expect(screen.text("You dismissed this.")).not.toBeNull();

  screen.render(
    card(
      tappedBy("leave", {
        answerWords: "₹1,16,820",
        outcome: { title: "Answered", text: "Leave it as recorded" },
      }),
    ),
  );
  expect(screen.text("You answered: “₹1,16,820”")).not.toBeNull();
});

it("a long answered line shows two lines until pressed, then the whole of it", () => {
  using screen = setup();
  const said =
    "Amount received: 1,18,000 · Payment terms: 30 days from the invoice date, paid by bank transfer";
  screen.render(
    card({
      ...oneAsk(paymentBlocks, {
        answer: {
          optionId: "record",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-30T09:00:00.000Z",
        },
        decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
        answerWords: said,
        outcome: { title: "Answered", text: "Record correction" },
      }),
      revision: 2,
      closedAt: "2026-11-30T09:00:00.000Z",
    } as AvalonWidget),
  );
  // Collapsed to a 1-line ReviewStatusLine until pressed, then reveals the full unclamped answered line.
  const collapsed = screen.container.querySelector<HTMLElement>('[data-lines="1"]')!;
  expect(collapsed.textContent).toContain(`You answered: “${said}”`);
  act(() => screen.container.querySelector<HTMLElement>('[role="button"]')!.click());
  const expanded = [...screen.container.querySelectorAll<HTMLElement>("span")].find(
    (one) => one.textContent === `You answered: “${said}”` && one.dataset.lines === undefined,
  );
  expect(expanded).toBeDefined();

  screen.render(
    card({
      ...oneAsk(paymentBlocks, {
        decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
        answerWords: "₹1,16,820",
        answer: {
          optionId: "leave",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-30T09:00:00.000Z",
        },
        outcome: { title: "Answered", text: "Leave it as recorded" },
      }),
      revision: 3,
      closedAt: "2026-11-30T09:00:00.000Z",
    } as AvalonWidget),
  );
  expect(
    [...screen.container.querySelectorAll<HTMLElement>("span")].some(
      (one) => one.textContent === "You answered: “₹1,16,820”" && one.dataset.lines === undefined,
    ),
  ).toBe(true);
});

it("Zoya's tap on the line in the group opens the ask in a sheet; Arjun's line has no tap target", async () => {
  const zoyasAsk = oneAsk(paymentBlocks, { addressedTo: { kind: "person", personId: "zoya" } });
  {
    using screen = setup();
    harness.asks.set("ask-z", zoyasAsk);
    screen.render(groupLine("arjun"));
    expect(screen.text("Asked Zoya a private question.")).not.toBeNull();
    expect(screen.container.querySelector('[role="button"]')).toBeNull();
    expect(harness.askReads).toEqual([]);
  }
  using screen = setup();
  harness.asks.set("ask-z", zoyasAsk);
  screen.render(groupLine("zoya"));
  // Nothing is read until the line is tapped.
  expect(harness.askReads).toEqual([]);
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  const tap = screen.container.querySelector<HTMLElement>('[role="button"]')!;
  expect(tap.textContent).toBe("Asked Zoya a private question.");
  await act(async () => tap.click());

  const sheet = screen.container.querySelector('[role="dialog"]');
  expect(sheet?.getAttribute("aria-label")).toBe("Asked of you");
  expect(sheet?.textContent).toContain("For Zoya Iyer");
  expect(sheet?.textContent).toContain("Correct the Juniper Cold Chain payment?");
  expect(new Set(harness.askReads)).toEqual(new Set(["ask-z"]));
});

it("malformed blocks draw the legacy question and options", () => {
  using screen = setup();
  screen.render(card(oneAsk(paymentBlocks)));
  expect(screen.text("For owners")).not.toBeNull();

  screen.render(card(oneAsk({ v: 1, show: "not a list", buttons: [] })));
  expect(screen.text("For owners")).toBeNull();
  expect(screen.text("Correct the Juniper Cold Chain payment?")).not.toBeNull();
  expect(screen.text("The bank shows ₹1,16,820 arrived, not ₹1,18,000.")).not.toBeNull();
  expect(screen.buttons().map((one) => [one.getAttribute("aria-label"), one.dataset.tone])).toEqual(
    [
      ["Record correction", "outline"],
      ["Leave it as recorded", "outline"],
    ],
  );
});

it("a company chat draws T3's own secret card, waiting or answered, from what it asks", () => {
  using screen = setup();
  const asked = {
    type: "secret_request",
    threadId: "finance-thread",
    id: "secret-1",
    label: "GST portal password",
    reason: "To file this month's return.",
    secretStatus: "saved",
  };
  screen.render(
    card(
      {
        ...oneAsk({ v: 1, show: [], ask: [], buttons: [] }),
        widgetId: `${STORED_ID.secretRequest}secret-1`,
        type: "secret_request",
        state: asked,
      } as never,
      "rhea",
      true,
    ),
  );
  const drawn = screen.container.querySelector("[data-secret-request]");
  expect(JSON.parse(drawn?.textContent ?? "null")).toEqual({ item: asked, visibility: "local" });
});

it("an ask card in a chat others read says everyone there will see the answer", () => {
  using screen = setup();
  const line = "Everyone in this chat will see your answer.";
  screen.render(card(oneAsk(paymentBlocks), "rhea", false));
  expect(screen.container.textContent).toContain(line);
  // In the person's own chat with the agent, no one else reads it.
  screen.render(card(oneAsk(paymentBlocks), "rhea", true));
  expect(screen.container.textContent).not.toContain(line);
  // While the chat is still loading, the card claims neither.
  screen.render(
    <AvalonWidgetView
      widget={oneAsk(paymentBlocks)}
      environmentId={ENV}
      viewerPersonId={"rhea" as AvalonPersonId}
      onOpenLink={() => {}}
      direct={undefined}
    />,
  );
  expect(screen.container.textContent).not.toContain(line);
});

const stalled = (chatId: string): AvalonWidget =>
  ({
    ...oneAsk(undefined),
    chatId,
    widgetId: `choice:${chatId}`,
    state: {
      question:
        "Still working on “the float”: no sign of progress for 15 minutes. Keep going or stop?",
      detail: null,
      options: [
        {
          optionId: "option-1",
          label: "Keep going",
          action: {
            line: "It keeps working; Avalon Flow asks again if it stays quiet for an hour",
          },
        },
        {
          optionId: "option-2",
          label: "Stop",
          action: { line: "It stops; what it had done so far stays", stopsAgent: true },
        },
      ],
      untilAnswered: true,
      answer: null,
    },
  }) as never;
it("a stalled card hides Stop when the host says this person may not stop agents there", () => {
  using screen = setup();
  screen.render(card(stalled("group-member")));
  expect(screen.button("Keep going")).toBeTruthy();
  expect(screen.buttons().some((one) => one.textContent === "Stop")).toBe(false);
  expect(screen.text("It stops; what it had done so far stays")).toBeNull();
});

it("a stalled card offers Stop to whoever may stop agents in the group, and in a direct chat", () => {
  using screen = setup();
  screen.render(card(stalled("group-owner")));
  expect(screen.buttons().some((one) => one.textContent === "Stop")).toBe(true);
  screen.render(card(stalled("group-member"), "rhea", true));
  expect(screen.buttons().some((one) => one.textContent === "Stop")).toBe(true);
});

it("a withheld group card notice renders as a system line with its ended status and no card buttons", () => {
  using screen = setup();
  screen.render(
    <AvalonSystemLine
      row={
        {
          type: "system",
          key: "withheld-1",
          text: "Finance asked the owners a question.",
          retry: null,
          open: null,
          discussionId: null,
          message: {
            orgId: "org-1",
            chatId: "team-chat",
            messageId: "withheld-1",
            author: { _tag: "system" },
            kind: "system",
            body: "Finance asked the owners a question.",
            widgetId: null,
            askRef: {
              askId: "ASK-OWNER",
              personId: "rhea",
              ownerLevel: true,
              ended: { ending: "answered", at: "2026-11-30T09:00:00.000Z" },
            },
          },
        } as never
      }
      onRetry={null}
      retryDisabled={false}
      onOpen={() => {}}
      onLinkPress={() => {}}
      askContext={{
        environmentId: ENV,
        viewerPersonId: "arjun" as AvalonPersonId,
        direct: false,
      }}
    />,
  );
  expect(screen.text("Finance asked the owners a question. · Answered")).not.toBeNull();
  expect(screen.buttons()).toHaveLength(0);
});

it("an owner reading a teammate's email-approval card sees the email details without buttons and with one line naming the tap owner", () => {
  using screen = setup();
  const zoyaMail = oneAsk(undefined, {
    question: "Send reply to client@invented.example?",
    addressedTo: { kind: "person", personId: "zoya" },
    options: [
      { optionId: "confirm", label: "Send", kind: "yes" },
      { optionId: "cancel", label: "Don't send", kind: "no" },
    ],
    send: {
      service: "Gmail",
      action: "email",
      account: "zoya@invented.example",
      from: "zoya@invented.example",
      to: ["client@invented.example"],
      cc: [],
      subject: "Shipment ETA",
      body: "Arrives Friday afternoon.",
      attachments: [],
      outcome: null,
    },
  });
  // Rhea (owner) reads Zoya's mail card: sees To/Subject, no Send/Edit buttons, one plain line.
  screen.render(card(zoyaMail, "rhea", true));
  const ownerText = (screen.container.textContent ?? "").replaceAll("\u200b", "");
  expect(ownerText).toContain("client@invented.example");
  expect(ownerText).toContain("Shipment ETA");
  expect(ownerText).toContain("Only Zoya Iyer can confirm this.");
  expect(screen.buttons().map((b) => b.textContent)).not.toContain("Send");
  expect(screen.buttons().map((b) => b.textContent)).not.toContain("No");
  expect(screen.buttons().map((b) => b.textContent)).not.toContain("Edit");

  // Zoya (whose mail it is) sees Send and No without the owner-only notice.
  screen.render(card(zoyaMail, "zoya", false));
  expect(screen.buttons().map((b) => b.textContent)).toContain("Send");
  expect(screen.buttons().map((b) => b.textContent)).toContain("No");
  expect(screen.container.textContent).not.toContain("Only Zoya Iyer can confirm this.");
});

it("a mail card's Send is its main button beside No", () => {
  using screen = setup();
  const mail = oneAsk(undefined, {
    question: "Send this email from Outlook?",
    options: [
      {
        optionId: "confirm",
        label: "Send",
        kind: "yes",
        action: { line: "Sends what this card shows, as it shows it." },
      },
      {
        optionId: "cancel",
        label: "Don't send",
        kind: "no",
        action: { line: "Drops it, and nothing is sent." },
      },
    ],
    send: {
      service: "Outlook",
      action: "email",
      account: "hello@invented.example",
      from: "hello@invented.example",
      to: ["anita@invented.example"],
      cc: [],
      subject: "October retainer",
      body: "A reminder that the October retainer is due.",
      attachments: [],
      outcome: null,
    },
  });
  screen.render(card(mail, "rhea", true));
  expect(screen.button("Send").dataset.tone).toBe("primary");
  expect(screen.button("No").dataset.tone).toBe("outline");
  expect(before(screen.button("Send"), screen.button("No"))).toBe(true);
});
