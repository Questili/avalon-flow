import { STORED_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as AtomReact from "@effect/atom-react";
import { environmentId, input, mixed, proposal, ready, target } from "./AvalonUiBlock.fixture";
import { AvalonMessagePage } from "../components/AvalonMessagePage";
import AvalonRecordExtras from "../AvalonRecordExtras";
import { mSource } from "gt-react-native";
import { avalonHookApp } from "../state/avalonHookApp";
import type {
  EnvironmentId,
  AvalonPersonId,
  AvalonUiSnapshot,
  AvalonWidget,
  AvalonWidgetsActInput,
} from "@t3tools/contracts";
import type { ReactNode, Ref } from "react";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const harness = vi.hoisted(() => ({
  /** Files picked for cards, by draft key, and where each upload stands, by upload key. */
  drafts: {} as Record<string, { readonly attachments: ReadonlyArray<unknown> }>,
  uploads: {} as Record<string, unknown>,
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
      ref,
      className,
    }: Props) => {
      const Tag = tag;
      return (
        <Tag
          ref={ref as Ref<HTMLDivElement>}
          data-class={className as string | undefined}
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
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    Alert: { alert: () => {} },
    AccessibilityInfo: { announceForAccessibility: (line: string) => harness.announced.push(line) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    View: box("div"),
    Text: box("span"),
    ScrollView: (props: Props) => {
      harness.scroller = props as never;
      return box("div")(props);
    },
    Pressable: ({ children, onPress, accessibilityRole }: Props) => (
      <div role={accessibilityRole as string | undefined} onClick={onPress as () => void}>
        {children}
      </div>
    ),
    TextInput: (props: Props) => (
      <input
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
      workDiscuss: command,
      workUpdate: command,
      workTickStep: command,
      connectionSetSendFrom: command,
      connectionSendEdited: command,
      connectionSaveEdited: command,
      send: command,
      instructionsAppendLine: command,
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
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: () => async (args: { readonly input: AvalonWidgetsActInput }) => {
      harness.posted.push(args.input);
      if (harness.hold !== null) await harness.hold;
      const refused = harness.refusals.shift();
      if (refused === undefined) return AsyncResult.success({});
      const { Cause } = await import("effect");
      const { AvalonChatError } = await import("@t3tools/contracts");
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
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: Props) => (
    <button
      type="button"
      aria-label={(props.accessibilityLabel ?? props.label) as string}
      aria-description={props.accessibilityHint as string | undefined}
      data-tone={props.tone as string}
      data-loading={props.loading === true ? "yes" : "no"}
      disabled={props.disabled === true}
      onClick={props.onPress as () => void}
    >
      {props.label as string}
    </button>
  ),
}));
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
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../threads/ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));
vi.mock("../../../lib/attachmentUpload", () => ({ prepareTurnAttachments: () => null }));
vi.mock("../../../state/composer-attachment-uploads", () => ({
  composerAttachmentUploadsAtom: harness.atoms.uploads,
  uploadComposerAttachmentShared: () => null,
}));
vi.mock("../../../state/entities", () => ({ useServerConfigs: () => new Map() }));
vi.mock("../../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({}),
}));
vi.mock("../../../state/use-composer-drafts", () => ({
  composerDraftsAtom: harness.atoms.drafts,
  useComposerDraft: () => ({ attachments: [] }),
  getComposerDraftSnapshot: (key: string) => harness.drafts[key] ?? { attachments: [] },
  clearComposerDraftContent: () => {},
  removeComposerDraftAttachment: () => {},
  scheduleUnusedComposerAttachmentCleanup: () => {},
}));
vi.mock("../components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => null }));
vi.mock("../components/AvalonAttachmentImage", () => ({ AvalonAttachmentImage: () => null }));
vi.mock("../state/avalonAttachmentFailure", () => ({
  avalonAttachmentFailure: () => ({ message: "" }),
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: () => {}, addListener: () => () => {} }),
}));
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
vi.mock("./AvalonMailRuleCard", () => ({ AvalonMailRuleCard: () => null }));
vi.mock("./AvalonMemoryChangesCard", () => ({ AvalonMemoryChangesCard: () => null }));
vi.mock("./AvalonStatementCards", () => ({
  AvalonStatementPasswordCard: () => null,
  AvalonStatementReviewCard: () => null,
}));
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
vi.mock("../../../components/ui/Dialog", () => ({ confirm: () => {} }));
vi.mock("../../../components/ui/Menu", () => ({ Menu: ({ children }: Props) => children }));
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
vi.mock("../../threads/messageImageGallery", () => ({ attachmentImageGallery: () => [] }));
vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({}),
  withUniwind: (component: unknown) => component,
}));
vi.mock("@legendapp/list/react-native", () => ({ useViewabilityAmount: () => {} }));
vi.mock("../state/avalonOutboxDelivery", () => ({ avalonOutbox: { deliver: () => {} } }));
vi.mock("../components/AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("../components/avalonTextGrows", () => ({
  avalonLines: (lines: number) => (harness.grows ? undefined : lines),
  useAvalonTextGrows: () => harness.grows,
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
import { AvalonAskWordsBox, avalonAskFiles, uploadAvalonAskFiles } from "./AvalonAskBlocks";
import { avalonDraftKey } from "../state/avalonDraftKey";
import { composerAttachmentUploadKey } from "../../../lib/composerAttachmentUploadQueue";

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
    text: (text: string) =>
      [...container.querySelectorAll("span")].find((one) => one.textContent === text) ?? null,
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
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
  const detail = Array.from({ length: 30 }, (_, at) => `Invented term ${at + 1}.`).join("\n");
  screen.render(card(oneAsk(null, { detail })));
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
  screen.render(card(oneAsk(fill, { addressedTo: { kind: "person", personId: "rhea" } }), "rhea"));

  const amount = screen.container.querySelector<HTMLInputElement>(
    'input[aria-label="Amount received"]',
  )!;
  expect(amount.dataset.keyboard).toBe("decimal-pad");
  expect(amount.value).toBe("1,18,000");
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

const proof = {
  v: 1,
  show: [],
  ask: [{ type: "attach", id: "proof", label: "Approved cover proof", fallback: "A file" }],
  buttons: [{ id: "use", label: "Use this proof", does: "submit", main: true }],
};
const proofKey = avalonDraftKey(ENV, "org-1", "ask-choice:a1-proof");
const picked = (id: string) => ({ id, type: "image", name: `${id}.png` });

it("an ask's file holds its answers only while it is really uploading", () => {
  using screen = setup();
  const asked = oneAsk(proof, { addressedTo: { kind: "person", personId: "rhea" } });
  const show = (revision: number) => screen.render(card({ ...asked, revision } as never, "rhea"));
  const said = (text: string) => screen.container.textContent?.includes(text) ?? false;
  harness.drafts = { [proofKey]: { attachments: [picked("cover")] } };
  try {
    // At 0%: the answer waits, and says why.
    harness.uploads = {
      [composerAttachmentUploadKey(ENV, "cover")]: { status: "uploading", progress: 0 },
    };
    show(2);
    expect(screen.button("Use this proof").disabled).toBe(true);
    expect(said("Uploading the file. You can answer once it's done.")).toBe(true);
    // Uploaded: nothing to wait for.
    harness.uploads = { [composerAttachmentUploadKey(ENV, "cover")]: { status: "ready" } };
    show(3);
    expect(screen.button("Use this proof").disabled).toBe(false);
    expect(said("Uploading the file")).toBe(false);
    // Failed: says why; answering uploads it again.
    harness.uploads = {
      [composerAttachmentUploadKey(ENV, "cover")]: {
        status: "failed",
        reason: "The file is too big.",
      },
    };
    show(4);
    expect(screen.button("Use this proof").disabled).toBe(false);
    expect(said("The file didn't upload: The file is too big. Answering tries it again.")).toBe(
      true,
    );
    // Never queued ahead (a chat-only session can't upload early): not "uploading" for ever.
    harness.uploads = {};
    show(5);
    expect(screen.button("Use this proof").disabled).toBe(false);
    expect(said("Uploading the file")).toBe(false);
  } finally {
    harness.drafts = {};
    harness.uploads = {};
  }
});

it("with two files, one still uploading holds the answer even when the other is done", () => {
  expect(
    avalonAskFiles({
      environmentId: ENV,
      attachments: [picked("a"), picked("b")] as never,
      states: {
        [composerAttachmentUploadKey(ENV, "a")]: { status: "ready" },
        [composerAttachmentUploadKey(ENV, "b")]: { status: "uploading", progress: 40 },
      },
    }),
  ).toBe("uploading");
});

it("where the answer goes, a file still uploading holds it whatever the card drew", async () => {
  harness.drafts = { [proofKey]: { attachments: [picked("cover")] } };
  harness.uploads = {
    [composerAttachmentUploadKey(ENV, "cover")]: { status: "uploading", progress: 10 },
  };
  try {
    const sent = await uploadAvalonAskFiles({
      ask: [{ kind: "attach", id: "proof", label: "Approved cover proof" }] as never,
      environmentId: ENV,
      orgId: "org-1" as never,
      widgetId: "choice:a1" as never,
    });
    expect(sent).toEqual({ ok: false, text: "Uploading the file. You can answer once it's done." });
  } finally {
    harness.drafts = {};
    harness.uploads = {};
  }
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

it("an edited mail morphs Confirm to Send with edits and keeps its fields above the button while it sends", async () => {
  using screen = setup();
  const typed = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const mail = oneAsk(undefined, {
    question: "Send the invoice to Orbit Dental?",
    options: [
      { optionId: "send", label: "Send", kind: "yes" },
      { optionId: "hold", label: "Not now" },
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
    expect(before(screen.button("Send with edits"), screen.button("Discard edits"))).toBe(true);
  } finally {
    harness.hold = null;
    await act(async () => release());
  }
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
  // A long value shows two lines until pressed.
  const value = [...screen.container.querySelectorAll<HTMLElement>('[role="button"]')].find(
    (one) => plain(one.textContent) === memo,
  );
  expect(value?.querySelector("span")?.dataset.lines).toBe("2");
  act(() => value!.click());
  expect(value?.querySelector("span")?.dataset.lines).toBeUndefined();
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
  // How many there are, and what a group holds.
  expect(text).toContain("14 details");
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

it("Dismiss closes the card's own stack of buttons, after its last one", () => {
  using screen = setup();
  const asked = oneAsk(somethingElse, { addressedTo: { kind: "person", personId: "rhea" } });
  screen.render(card({ ...asked, awaiting: ["rhea" as AvalonPersonId] }, "rhea"));
  const dismiss = screen.button("Dismiss this question without choosing");
  expect(screen.buttons().at(-1)).toBe(dismiss);
  expect(dismiss.dataset.tone).toBe("text");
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

it("an ended ask keeps what was asked and says who chose it; words keep the person's own", () => {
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
  expect(screen.text("Correct the Juniper Cold Chain payment?")).not.toBeNull();
  expect(
    screen.text("Meera Shah chose “Record correction”. Recorded ₹1,16,820 with the fee."),
  ).not.toBeNull();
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
  expect(screen.text("Correct the Juniper Cold Chain payment?")).not.toBeNull();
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
  expect(screen.text("Correct the Juniper Cold Chain payment?")).not.toBeNull();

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
  expect(screen.text("You answered: “₹1,16,820”")!.dataset.lines).toBeUndefined();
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
          title: null,
          text: "Finance asked the owners a question.",
          openAgents: false,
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
      onOpenAgents={() => {}}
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
  expect(screen.buttons().map((b) => b.textContent)).not.toContain("Don't send");
  expect(screen.buttons().map((b) => b.textContent)).not.toContain("Edit");

  // Zoya (whose mail it is) sees Send and Don't send without the owner-only notice.
  screen.render(card(zoyaMail, "zoya", false));
  expect(screen.buttons().map((b) => b.textContent)).toContain("Send");
  expect(screen.buttons().map((b) => b.textContent)).toContain("Don't send");
  expect(screen.container.textContent).not.toContain("Only Zoya Iyer can confirm this.");
});

it("a mail card's Send is its main button beside Don't send without a separate legend", () => {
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
  expect(screen.button("Don't send").dataset.tone).toBe("outline");
  expect(before(screen.button("Send"), screen.button("Don't send"))).toBe(true);
});

async function setupUi() {
  // The figure hook reads a real stream and compares it to the registry at action time.
  const { RegistryContext, useAtomValue } =
    await vi.importActual<typeof AtomReact>("@effect/atom-react");
  const realAtoms = vi.spyOn(AtomReact, "useAtomValue").mockImplementation(useAtomValue);
  const registry = AtomRegistry.make();
  const screen = setup();
  const { container } = screen;
  const source = Atom.make<AvalonUiSnapshot | null | undefined>(ready);
  const starts = vi.fn();
  const live = Atom.make((get) => {
    starts();
    return get(source);
  });
  const permission = Atom.make(true);
  const subscribe = vi.fn(() => live);
  const propose = vi.fn(() => Effect.succeed(proposal));
  const confirm = vi.fn(() => Effect.succeed({ _tag: "done" }));
  const cancel = vi.fn(() => Effect.void);
  const send = vi.fn();
  Object.assign(avalonHookApp, {
    registry,
    newId: () => "request",
    avalonClient: {
      uiSubscribe: subscribe,
      uiPropose: { permissionAtom: () => permission, run: propose },
      uiConfirm: { run: confirm },
      uiCancel: { run: cancel },
      send: { run: send },
    },
  });
  const draft = vi.fn();
  screen.render(
    <RegistryContext.Provider value={registry}>
      <AvalonMessagePage
        head={null}
        {...mixed}
        uiTarget={target}
        where={{ environmentId, orgId: input.orgId }}
        links={undefined}
        textStyle={{} as never}
        onLinkPress={() => {}}
        onOpenTarget={() => {}}
        onUiReply={draft}
      />
    </RegistryContext.Provider>,
  );
  const find = (name: string) => {
    const found = [
      ...container.querySelectorAll<HTMLButtonElement>('button, [role="button"]'),
    ].find((one) => one.textContent === name);
    if (!found) throw new Error("Missing button: " + name);
    return found;
  };
  return {
    container,
    subscribe,
    starts,
    propose,
    confirm,
    cancel,
    send,
    draft,
    find,
    text: () => container.textContent,
    tap: (name: string) => act(async () => find(name).click()),
    type: (name: string, value: string) =>
      act(() => {
        const field = container.querySelector(`input[aria-label="${name}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          field,
          value,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    publish: (snapshot: AvalonUiSnapshot | null | undefined) =>
      act(() => registry.set(source, snapshot)),
    revoke: () => act(() => registry.set(permission, false)),
    [Symbol.dispose]() {
      screen[Symbol.dispose]();
      realAtoms.mockRestore();
      registry.dispose();
    },
  };
}

it("keeps the visual in source order and all figure interactions local until a review", async () => {
  using page = await setupUi();
  const frame = page.container.querySelector("aside");
  expect(page.text()).toMatch(/delivery-frame.*Forecast.*Studio capacity.*Capacity12Requests2/s);

  await page.tap("Designers");
  expect(page.text()).toContain("Capacity18");
  await page.tap("Client ↕");
  expect(page.text()).toContain("LumenOrbit");
  await page.tap("Client ↑");
  expect(page.text()).toContain("OrbitLumen");
  page.type("Find", "orb");
  expect(page.text()).not.toContain("Lumen");
  expect(page.text()).toContain("Requests1");
  await page.tap("History");
  expect(page.text()).toContain("Last month");
  page.type("Team size", "7");
  expect(page.text()).toContain("Capacity21");
  await page.tap("Draft reply");
  expect(page.draft).toHaveBeenCalledWith("Team size: 7");
  expect(page.container.querySelector("aside")).toBe(frame);
  expect(page.subscribe).toHaveBeenCalledWith({ environmentId, input });
  expect(page.starts).toHaveBeenCalledTimes(1);

  for (const command of [page.propose, page.confirm, page.cancel, page.send])
    expect(command).not.toHaveBeenCalled();
});

it("requires selection, reviews server values, and only confirms the sealed proposal explicitly", async () => {
  using page = await setupUi();
  expect(page.text()).toContain("Only the rows shown here are included.");
  expect(page.find("Change staffing").disabled).toBe(true);
  await page.tap("Select");
  await page.tap("Change staffing");
  expect(page.propose).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: {
      ...input,
      actionId: "save",
      selection: "t1",
      revision: 7,
      clientRequestId: "request",
      values: proposal.payload.values,
    },
  });
  const dialog = () => page.container.querySelector('[role="dialog"]');
  expect(dialog()?.textContent).toContain("Authorized brochureheadcountBefore2After4");
  await page.tap("Cancel");
  expect(dialog()).toBeNull();
  expect(page.cancel).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: { ...input, opId: "op1" },
  });
  await page.tap("Change staffing");
  await page.tap("Dismiss");
  expect(page.cancel).toHaveBeenCalledTimes(2);
  expect(page.confirm).not.toHaveBeenCalled();
  await page.tap("Change staffing");
  await page.tap("Confirm");
  expect(page.confirm).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: {
      ...input,
      opId: "op1",
      payload: proposal.payload,
      expectedPayloadHash: proposal.payloadHash,
    },
  });
  expect(dialog()).toBeNull();
  expect(page.text()).toContain("Saved");
});

it("drops the review and local state when the source disappears, and respects read-only access", async () => {
  using page = await setupUi();
  await page.tap("Designers");
  await page.tap("Select");
  await page.tap("Change staffing");
  expect(page.text()).toContain("Authorized brochure");
  page.publish({ _tag: "unavailable", figureId: input.figureId });
  expect(page.text()).toContain("Studio capacityUnavailable");
  expect(page.text()).not.toContain("Authorized brochure");
  expect(page.text()).not.toContain("Proofs");
  page.publish(undefined);
  expect(page.text()).toContain("Weekly estimate");
  page.revoke();
  page.publish(ready);
  expect(page.text()).toContain("Capacity12");
  expect(page.find("Change staffing").disabled).toBe(true);
  expect(page.text()).not.toContain("Select");
  expect(page.confirm).not.toHaveBeenCalled();
});

it("does not report a pending confirmation as a saved edit", async () => {
  using page = await setupUi();
  page.confirm.mockReturnValueOnce(Effect.succeed({ _tag: "pending" }));
  await page.tap("Select");
  await page.tap("Change staffing");
  await page.tap("Confirm");
  expect(page.text()).toContain("Check the record before making another change.");
  expect(page.text()).not.toContain("Saved");
  expect(page.confirm).toHaveBeenCalledTimes(1);
});

it("reviews a new Space entry without picking a row and confirms the host proposal", async () => {
  using page = await setupUi();
  const payload = { ...proposal.payload, key: "new", rev: 0 };
  page.propose.mockReturnValueOnce(
    Effect.succeed({
      ...proposal,
      record: "Create in Staffing",
      payload,
      changes: [{ field: "headcount", before: null, after: 4 }],
    }),
  );
  await page.publish({
    ...ready,
    root: "save",
    nodes: [
      {
        kind: "actionButton",
        id: "save",
        label: "Add shift",
        action: {
          kind: "spaceCreate",
          data: "shifts",
          fields: [{ field: "headcount", bind: "staff" }],
        },
      },
    ],
    data: [{ _tag: "rows", id: "shifts", columns: ["headcount"], rows: [] }],
  });
  await page.tap("Add shift");
  expect(page.propose).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: {
      ...input,
      actionId: "save",
      selection: "new",
      revision: 0,
      clientRequestId: "request",
      values: payload.values,
    },
  });
  const review = page.container.querySelector('[role="dialog"]');
  expect(review?.textContent).toContain("Create in Staffingheadcount4");
  expect(review?.textContent).not.toContain("Before");
  expect(page.confirm).not.toHaveBeenCalled();
  await page.tap("Confirm");
  expect(page.confirm).toHaveBeenCalledWith(expect.anything(), {
    environmentId,
    input: { ...input, opId: proposal.opId, payload, expectedPayloadHash: proposal.payloadHash },
  });
});

it("opens child entries and reviews the held register action in the same native sheet", async () => {
  using screen = setup();
  const registry = AtomRegistry.make();
  const { RegistryContext, useAtomValue } =
    await vi.importActual<typeof AtomReact>("@effect/atom-react");
  const atoms = vi.spyOn(AtomReact, "useAtomValue").mockImplementation(useAtomValue);
  const permitted = Atom.make(true);
  const cancel = vi.fn(() => Effect.void);
  const confirm = vi.fn(() =>
    Effect.succeed({ _tag: "done", opId: "finish-1", value: { key: "O-1", rev: 5 } }),
  );
  Object.assign(avalonHookApp, {
    registry,
    avalonHostConnected: () => true,
    avalonClient: {
      spaceProposeAction: {
        permissionAtom: () => permitted,
        run: () =>
          Effect.succeed({
            _tag: "held",
            opId: "finish-1",
            payloadHash: "seal",
            label: "Finish order",
            patch: { state: "Delivered" },
          }),
      },
      spaceCancelAction: { run: cancel },
      spaceConfirmAction: { run: confirm },
      spaceChildRows: {
        permissionAtom: () => permitted,
        run: () =>
          Effect.succeed({
            rows: [],
            total: 0,
            nextCursor: null,
            can: { add: false, edit: false, remove: false },
            editableFields: [],
          }),
      },
      spaceChildMutate: {
        permissionAtom: () => permitted,
        run: () => Effect.succeed({ key: "I-1", rev: 1 }),
      },
    },
  });
  const open = vi.fn();
  const link = vi.fn(() => open);
  const record = {
    orgId: input.orgId,
    space: "orders",
    list: "list:orders",
    key: "O-1",
    rev: 4,
  } as const;
  const row = {
    key: record.key,
    rev: 4,
    can: { edit: true, remove: false },
    values: { title: "Spring delivery", state: "Packing" },
  };
  try {
    screen.render(
      <RegistryContext.Provider value={registry}>
        <AvalonRecordExtras
          kit={{
            target: { environmentId, orgId: input.orgId },
            now: 0,
            param: row.key,
            settling: false,
            openKey: row.key,
            m: mSource,
            link,
            text: (_, value) => String(value),
            amount: (minor) => String(minor),
            reshape: () => {},
            send: {
              change: async () => ({ ok: true as const, value: { key: row.key, rev: row.rev } }),
              shape: async () => ({
                ok: true as const,
                value: { ok: true as const, rev: 1, receipt: "" },
              }),
              rows: async () => ({
                ok: true as const,
                value: { rows: [], total: 0, nextCursor: null, seq: 0, asOf: "" },
              }),
            },
            open: () => {},
            owner: null,
            narrowTo: () => {},
            view: {
              space: "orders",
              me: "reader",
              rev: 1,
              from: "starter",
              history: [],
              people: [],
              can: { add: [] },
              body: { name: "Orders", version: 1, pages: [] },
              lists: [],
            },
          }}
          record={null}
          commands={{
            scope: "orders",
            environmentId,
            input: record,
            row,
            actions: [{ id: "finish", label: "Finish order", requiresConfirm: true }],
          }}
          tables={[
            {
              list: "list:items",
              via: "order",
              label: "Line items",
              fields: [{ name: "title", label: "Product", kind: "text", writes: false }],
              total: 1,
              rows: [{ ...row, key: "I-1", values: { title: "Blue mug", extra: "Not projected" } }],
            },
          ]}
        />
      </RegistryContext.Provider>,
    );
    expect(screen.container.textContent).not.toContain("Not projected");
    await act(async () => screen.text("Blue mug")!.click());
    expect(link).toHaveBeenCalledWith("list:items", "I-1");
    expect(open).toHaveBeenCalledOnce();
    const tap = (name: string) => act(async () => screen.button(name).click());
    await tap("Finish order");
    expect(screen.container.querySelector('[role="dialog"]')?.textContent).toContain(
      "stateBeforePackingAfterDelivered",
    );
    await tap("Cancel");
    expect(cancel).toHaveBeenCalledWith(expect.anything(), {
      environmentId,
      input: { orgId: input.orgId, opId: "finish-1" },
    });
    expect(confirm).not.toHaveBeenCalled();
    await tap("Finish order");
    await tap("Confirm");
    expect(confirm).toHaveBeenCalledWith(expect.anything(), {
      environmentId,
      input: { ...record, actionId: "finish", opId: "finish-1", expectedPayloadHash: "seal" },
    });
    expect(screen.container.textContent).toContain("Saved");
    await act(() => registry.set(permitted, false));
    expect(screen.container.textContent).not.toContain("Finish order");
  } finally {
    atoms.mockRestore();
    registry.dispose();
  }
});
