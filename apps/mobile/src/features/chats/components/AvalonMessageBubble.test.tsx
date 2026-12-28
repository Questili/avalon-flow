import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, STORED_ID, type AvalonMessageId } from "@t3tools/contracts";
import type { AvalonOutboxEntry } from "@t3tools/client-runtime/avalon/avalonOutbox";
import {
  AVALON_WAITING_EMPTY,
  avalonWaitingRows,
  type AvalonWaitingItem,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import { createAvalonWaiting } from "@t3tools/client-runtime/avalon/avalonWaitingStore";
import { createAvalonWaitingWatcher } from "@t3tools/client-runtime/avalon/avalonWaitingWatcher";
import {
  makeAvalonComposerHooks,
  type AvalonReplyTarget,
} from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import type { AvalonWaitingControls } from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { asked, alert, nothing, announce, copy, deliver, spoken, held, pan, impact } = vi.hoisted(
  () => ({
    /** The last drawn element that carries VoiceOver actions. */
    spoken: {} as {
      label?: string;
      actions?: ReadonlyArray<{ readonly name: string; readonly label?: string }>;
      act?: (event: { nativeEvent: { actionName: string } }) => void;
    },
    /** The last built pan: what it was told, and what it runs. */
    pan: {} as Record<string, unknown>,
    /** What a native touch and hold on the last drawn file runs. */
    held: { start: (): void => {} },
    asked: [] as Array<{ title: string; onConfirm: () => void }>,
    announce: vi.fn(),
    impact: vi.fn(async () => {}),
    copy: vi.fn(async (_text: string) => true),
    deliver: vi.fn(async (_environmentId: string) => {}),
    alert: vi.fn(),
    nothing: () => null,
  }),
);

vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: announce },
  // A tap is a click; a touch-and-hold is a double click here.
  Pressable: ({
    children,
    onPress,
    onLongPress,
    disabled,
    accessibilityLabel,
    className,
  }: Props) => (
    <button
      type="button"
      className={className as string | undefined}
      aria-label={accessibilityLabel as string | undefined}
      disabled={disabled === true}
      onClick={onPress as (() => void) | undefined}
      onDoubleClick={onLongPress as (() => void) | undefined}
    >
      {children}
    </button>
  ),
  StyleSheet: { create: <T,>(styles: T) => styles, flatten: () => undefined, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  View: ({
    children,
    accessible,
    accessibilityElementsHidden,
    importantForAccessibility,
    className,
    ...said
  }: Props) => {
    if (accessible === true && said.accessibilityActions !== undefined)
      Object.assign(spoken, {
        label: said.accessibilityLabel,
        actions: said.accessibilityActions,
        act: said.onAccessibilityAction,
      });
    return (
      <div
        className={className as string | undefined}
        aria-hidden={
          accessible === true ||
          accessibilityElementsHidden === true ||
          importantForAccessibility === "no-hide-descendants"
        }
      >
        {children}
      </div>
    );
  },
}));
vi.mock("react-native-gesture-handler", () => {
  const gesture = {
    minDuration: () => gesture,
    runOnJS: () => gesture,
    onStart: (start: () => void) => {
      held.start = start;
      return gesture;
    },
  };
  return {
    Gesture: {
      LongPress: () => gesture,
      // Keeps every setting and callback it is given, for `swipe` to play a touch against.
      Pan: () => {
        const told = new Proxy(pan, {
          get: (_, key) => (value: unknown) => {
            pan[String(key)] = value;
            return told;
          },
        });
        return told;
      },
    },
    GestureDetector: ({ children }: Props) => <>{children}</>,
  };
});
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Props) => <div>{children}</div> },
  Extrapolation: {},
  interpolate: () => 0,
  runOnJS: (run: unknown) => run,
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: (start: unknown) => {
    const [held] = useState(() => ({ value: start }));
    return {
      get: () => held.value,
      set: (next: unknown) => {
        held.value = next;
      },
    };
  },
  withSpring: (to: unknown) => to,
}));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: ({
    children,
    actions,
    shouldOpenOnLongPress,
    onPressAction,
  }: {
    children: ReactNode;
    actions: { id: string; title: string }[];
    shouldOpenOnLongPress: boolean;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) => {
    const [open, setOpen] = useState(false);
    return (
      <div onDoubleClick={() => setOpen(shouldOpenOnLongPress)}>
        {children}
        {open && (
          <div role="menu">
            {actions.map(({ id, title }) => (
              <button
                type="button"
                key={id}
                onClick={() => onPressAction({ nativeEvent: { event: id } })}
              >
                {title}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  },
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Dialog", () => ({
  alert,
  confirm: (ask: (typeof asked)[number]) => asked.push(ask),
}));
vi.mock("../../../components/ui/FilePreviewGallery", () => ({
  FilePreviewGallery: ({ children }: Props) => <>{children}</>,
}));
vi.mock("../../../components/ui/Button", () => ({ Button: nothing }));
vi.mock("../../../components/ui/Chip", () => ({ Chip: nothing }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: nothing }));
vi.mock("expo-haptics", () => ({ impactAsync: impact, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("expo-image", () => ({ Image: nothing }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("@legendapp/list/react-native", () => ({ useViewabilityAmount: () => {} }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({
  copyTextWithHaptic: () => {},
  tryCopyTextWithHaptic: copy,
}));
vi.mock("../../../lib/sentImageHandoff", () => ({ sentImageHandoff: {} }));
vi.mock("../../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: nothing }));
vi.mock("../../threads/ThreadFeed", () => ({
  AgentMessageFoldHeader: nothing,
  // Each file a tap that opens its preview, as the thread feed's list is.
  MessageAttachmentList: (props: {
    attachments: ReadonlyArray<{ id: string; name: string }>;
    onPressPreview: (source: { id: string }) => void;
  }) =>
    props.attachments.map((file) => (
      <button key={file.id} type="button" onClick={() => props.onPressPreview({ id: file.id })}>
        {file.name}
      </button>
    )),
}));
vi.mock("../state/avalonOutboxDelivery", async () => {
  const { Atom } = await import("effect/reactivity");
  const count = Atom.make(2);
  return { avalonOutbox: { deliver, retryCountAtom: () => count } };
});
vi.mock("../widgets/AvalonVisual", () => ({ AvalonVisualInView: nothing }));
vi.mock("../widgets/AvalonWidgetView", () => ({ AvalonWidgetView: nothing }));
vi.mock("../widgets/AvalonAskBlocks", () => ({ AVALON_ASK_PHONE_COPY: {} }));
vi.mock("../widgets/AvalonCardGroup", () => ({ AvalonCardGroup: nothing }));
vi.mock("./AvalonAskSheet", () => ({ AvalonAskSheet: nothing }));
vi.mock("./AvalonAttachmentImage", () => ({ AvalonAttachmentImage: nothing }));
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: nothing }));
vi.mock("./AvalonDocRefs", () => ({ AvalonDocRefs: () => <p>doc link</p> }));
vi.mock("./AvalonMessagePage", () => ({
  AvalonLinkedText: nothing,
  AvalonMessagePage: () => <article />,
  useAvalonInlineImages: () => nothing,
  useAvalonOpenTarget: () => () => {},
}));

import { buildAvalonFeedRows } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { makeAvalonFixtureMessages } from "@t3tools/client-runtime/avalon/avalonChatFixtures";
import type { AvalonMessage } from "@t3tools/contracts";

import { mSource } from "gt-react-native";

import {
  AvalonDraftBubble,
  AvalonMessageBubble,
  AvalonPendingBubble,
  AvalonRelayBubble,
  avalonOutboxAnnouncement,
} from "./AvalonMessageBubble";

const refused = (extra: Partial<AvalonOutboxEntry> = {}) =>
  ({
    environmentId: "env-1",
    chatId: "chat-1",
    clientMessageId: "m-1",
    body: "Send the proofs to the north desk.",
    createdAt: "2026-12-08T09:00:00.000Z",
    error: "Couldn't send that.",
    state: "failed",
    sent: null,
    ...extra,
  }) as unknown as AvalonOutboxEntry;

let unmount: (() => Promise<void>) | null = null;
const cleanupMounted = async () => {
  const fn = unmount;
  unmount = null;
  await fn?.();
};
afterEach(cleanupMounted);

async function bubble(
  entry: AvalonOutboxEntry,
  extra?: {
    readonly replyQuote?: {
      readonly author: string;
      readonly line: string;
      readonly onOpen: null;
    } | null;
  },
) {
  const said = { edited: 0, deleted: 0 };
  asked.length = 0;
  announce.mockClear();
  alert.mockClear();
  copy.mockClear();
  deliver.mockClear();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <AvalonPendingBubble
        entry={entry}
        environmentId={"env-1" as never}
        orgId="org-1"
        onPressPreview={() => {}}
        connected={false}
        queueHead
        continues={false}
        replyQuote={extra?.replyQuote ?? null}
        onEdit={() => (said.edited += 1)}
        onDiscard={() => (said.deleted += 1)}
      />,
    ),
  );
  unmount = () => act(async () => root.unmount());
  const find = (text: string) =>
    [...container.querySelectorAll("button")].find(
      (one) => one.getAttribute("aria-label") === text,
    ) ?? [...container.querySelectorAll("button")].find((one) => one.textContent === text);
  const tap = (text: string) => act(async () => find(text)?.click());
  const hold = () =>
    act(async () => {
      container
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
  return { said, find, tap, hold, container };
}

describe("an unsent message on the phone", () => {
  it("tells a screen reader once when one fails or is sent, never for one there on opening", () => {
    const sending = (id: string) => refused({ clientMessageId: id, state: "sending", error: null });
    const step = (
      heard: Parameters<typeof avalonOutboxAnnouncement>[0],
      outbox: ReadonlyArray<AvalonOutboxEntry>,
      echoed: ReadonlyArray<string> = [],
    ) => avalonOutboxAnnouncement(heard, outbox, echoed, mSource);
    const opened = step(null, [refused({ clientMessageId: "old" })]);
    expect(opened.say).toBeNull();
    const queued = step(opened.heard, [sending("old"), sending("a"), sending("b")]);
    expect(queued.say).toBeNull();
    const failed = step(queued.heard, [
      refused({ clientMessageId: "old" }),
      refused(),
      sending("b"),
    ]);
    expect(failed.say).toBe("Not sent: Couldn't send that.");
    expect(step(failed.heard, [refused(), sending("b")]).say).toBeNull();
    const stopped = refused({ clientMessageId: "b", state: "waiting", stopped: true });
    expect(step(queued.heard, [stopped]).say).toBe(
      "Not sent after 3 tries. Check your connection to the server and try again.",
    );
    const refusedTry = refused({ clientMessageId: "b", state: "waiting", refusal: "too long" });
    expect(step(queued.heard, [refusedTry]).say).toBe("Not sent: too long. Try again.");
    expect(step(queued.heard, [refused({ clientMessageId: "b", state: "sent" })]).say).toBe(
      "Message sent.",
    );
    expect(step(queued.heard, [sending("b")], ["b"]).say).toBe("Message sent.");
    expect(step(opened.heard, [sending("old")], ["old"]).say).toBeNull();
  });

  it.each(["failed", "waiting"] as const)(
    "a hold offers actions without discarding %s text",
    async (state) => {
      const { said, tap, hold, container } = await bubble(refused({ state, attempted: false }));
      await hold();
      expect(said).toEqual({ edited: 0, deleted: 0 });
      expect(asked).toEqual([]);
      expect(container.querySelector('[role="menu"]')?.textContent).toBe("EditCopyDelete");
      await tap("Send the proofs to the north desk.");
      expect(said).toEqual({ edited: 1, deleted: 0 });
      await tap("Delete");
      expect(asked).toEqual([]);
      expect(said).toEqual({ edited: 1, deleted: 1 });
    },
  );

  it("keeps recovery accessible but never retracts a send that may already have posted", async () => {
    const entry = refused({ state: "waiting", attempted: true, stopped: true });
    const { find, tap, hold, said } = await bubble(entry);
    await hold();
    expect(find("Edit")).toBeUndefined();
    expect(find("Delete")).toBeUndefined();
    expect(said).toEqual({ edited: 0, deleted: 0 });
    for (const label of ["Copy", "Retry pending messages (2)"]) {
      const action = find(label);
      expect(action?.closest('[aria-hidden="true"]')).toBeNull();
      expect(action?.getAttribute("aria-label")).toBe(label);
      await tap(label);
    }
    expect(copy).toHaveBeenCalledWith(entry.body, { target: "avalon-message" });
    expect(deliver).toHaveBeenCalledWith("env-1");
    expect(announce.mock.calls.map(([line]) => line)).toEqual(["Copied", "Retry requested."]);
    copy.mockResolvedValueOnce(false);
    await tap("Copy");
    expect(alert).toHaveBeenCalledWith("Couldn't copy the text.");
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it("lays out a long one folded while it sends", async () => {
    const body = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`).join("\n");
    const { container, hold, said, find } = await bubble(
      refused({ body, state: "sending", error: null }),
    );
    await hold();
    expect(said).toEqual({ edited: 0, deleted: 0 });
    expect(find("Delete")).toBeUndefined();
    expect(find("Edit")).toBeUndefined();
    expect(container.textContent).toContain("Invented site note 40.");
    expect(container.textContent).not.toContain("Invented site note 60.");
  });

  it("edits a refused one with a doc link, and asks before Delete drops it", async () => {
    const entry = refused({ refs: [{ docId: "doc-1" }] as never });
    const { said, tap } = await bubble(entry);
    await tap("Send the proofs to the north desk.");
    expect(said).toEqual({ edited: 1, deleted: 0 });
    expect(asked).toEqual([]);
    await tap("Delete");
    expect(asked.map((ask) => ask.title)).toEqual(["Delete this message?"]);
    expect(said.deleted).toBe(0);
  });

  it("edits a waiting or refused one with a single doc link, and restricts multi-ref or unresolvable quotes to Copy and confirmed Delete", async () => {
    const waitingSingleRef = refused({
      state: "waiting",
      attempted: false,
      error: null,
      refs: [{ docId: "doc-1" }] as never,
    });
    const single = await bubble(waitingSingleRef);
    expect(single.find("Edit")).toBeDefined();
    await single.tap("Send the proofs to the north desk.");
    expect(single.said).toEqual({ edited: 1, deleted: 0 });
    await cleanupMounted();

    const multiRef = refused({
      state: "waiting",
      attempted: false,
      error: null,
      refs: [{ docId: "doc-1" }, { docId: "doc-2" }] as never,
    });
    const multi = await bubble(multiRef);
    expect(multi.find("Edit")).toBeUndefined();
    expect(multi.find("Copy")).toBeDefined();
    await cleanupMounted();

    const missingQuote = refused({
      state: "waiting",
      attempted: false,
      error: null,
      replyTo: "msg-missing" as never,
    });
    const unquoted = await bubble(missingQuote);
    expect(unquoted.find("Edit")).toBeUndefined();
    expect(unquoted.find("Copy")).toBeDefined();
    await unquoted.tap("Delete");
    expect(asked.map((ask) => ask.title)).toEqual(["Delete this message?"]);
    await cleanupMounted();

    const quoted = await bubble(missingQuote, {
      replyQuote: { author: "Ada", line: "Original line", onOpen: null },
    });
    expect(quoted.find("Edit")).toBeDefined();
    await quoted.tap("Edit");
    expect(quoted.said).toEqual({ edited: 1, deleted: 0 });
  });

  it("keeps retry and confirmed deletion reachable for a file without a text bubble", async () => {
    const { find, tap, said } = await bubble(
      refused({
        state: "waiting",
        attempted: false,
        body: "",
        createdAt: "2020-01-01T00:00:00Z",
        attachments: [
          {
            type: "file",
            id: "proof",
            name: "Proof.pdf",
            mimeType: "application/pdf",
            sizeBytes: 2048,
          },
        ],
      }),
    );
    expect(find("Edit")).toBeUndefined();
    expect(find("Copy")).toBeUndefined();
    expect(find("Retry pending messages (2)")?.closest('[aria-hidden="true"]')).toBeNull();
    expect(find("Delete")?.closest('[aria-hidden="true"]')).toBeNull();
    await tap("Delete");
    expect(said.deleted).toBe(0);
    asked[0]?.onConfirm();
    expect(said.deleted).toBe(1);
  });
});

describe("an agent's message it put new words in after reading a mail, on the phone", () => {
  const read = "mail from Lena Rao <lena@brightwell.example>: New terms";
  const drawn = async (afterReading?: string) => {
    const message = {
      ...makeAvalonFixtureMessages(1)[0]!,
      author: {
        _tag: "agent",
        agentId: "lead",
        memberId: "member-lead",
        ownerPersonId: "zoya",
        threadId: "thread-lead",
      },
      kind: "text",
      status: "posted",
      body: "Harbourline's terms are now 45 days.",
      editedAt: "2026-11-16T04:30:00.000Z",
      ...(afterReading === undefined ? {} : { afterReading }),
    } as unknown as AvalonMessage;
    const [row] = buildAvalonFeedRows([message], {
      personId: "zoya" as never,
      agentNames: new Map(),
    }).filter((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <AvalonMessageBubble
          row={row}
          markdownStyle={{} as never}
          ownMarkdownStyle={{} as never}
          updateMarkdownStyle={{} as never}
          onLinkPress={() => {}}
          widget={undefined}
          environmentId={"env-1" as never}
          viewerPersonId={"zoya" as never}
          reactions={[]}
          onReact={null}
          onOpenActions={null}
          direct
          onPressPreview={() => {}}
          onOpenReceipt={() => {}}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    return container.textContent ?? "";
  };

  it("says what it read under the new words, and nothing when it read nothing", async () => {
    expect(await drawn(read)).toContain(`Changed after reading: ${read}`);
    await unmount?.();
    unmount = null;
    expect(await drawn()).not.toContain("after reading");
  });
});

describe("a long message read by VoiceOver", () => {
  const notes = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`).join("\n");
  const draw = async (own: boolean, body: string, files: ReadonlyArray<string> = []) => {
    for (const key of Object.keys(spoken)) delete spoken[key as keyof typeof spoken];
    const author = own
      ? { _tag: "human", personId: "zoya", memberId: "member-zoya" }
      : {
          _tag: "agent",
          agentId: "lead",
          memberId: "member-lead",
          ownerPersonId: "zoya",
          threadId: "thread-lead",
        };
    const message = {
      ...makeAvalonFixtureMessages(1)[0]!,
      author,
      kind: "text",
      status: "posted",
      body,
      ...(files.length === 0
        ? {}
        : {
            attachments: files.map((name) => ({
              type: "file",
              id: name,
              name,
              mimeType: "application/pdf",
              sizeBytes: 1024,
            })),
          }),
    } as unknown as AvalonMessage;
    const row = buildAvalonFeedRows([message], {
      personId: "zoya" as never,
      agentNames: new Map([["lead" as never, "Tech lead"]]),
    }).find((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    const did = { opened: 0, reacted: [] as Array<string>, previewed: 0 };
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <AvalonMessageBubble
          row={row}
          markdownStyle={{} as never}
          ownMarkdownStyle={{} as never}
          updateMarkdownStyle={{} as never}
          onLinkPress={() => {}}
          widget={undefined}
          environmentId={"env-1" as never}
          viewerPersonId={"zoya" as never}
          reactions={[]}
          onReact={(emoji) => did.reacted.push(emoji)}
          onOpenActions={() => (did.opened += 1)}
          direct
          onPressPreview={() => (did.previewed += 1)}
          onOpenReceipt={() => {}}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    const run = (name: string) =>
      act(async () => spoken.act?.({ nativeEvent: { actionName: name } }));
    return { did, run, container, names: () => spoken.actions?.map((one) => one.name) ?? [] };
  };

  it("offers a page-style reply's actions from one element before its text", async () => {
    const { did, run, names } = await draw(false, `# Site notes\n\n## North\n\n${notes}`);
    expect(spoken.label).toMatch(/^Tech lead, agent\. \d/);
    expect(names()).toEqual(expect.arrayContaining(["react-👍", "copy", "activate"]));
    await run("react-👍");
    await run("activate");
    expect(did).toMatchObject({ reacted: ["👍"], opened: 1 });
  });

  it("opens the menu of a file sent without words, and a tap still opens the file", async () => {
    const { did, run, container } = await draw(false, "", ["Kiln log.pdf"]);
    expect(spoken.label).toContain("Kiln log.pdf");
    await run("activate");
    await act(async () => held.start());
    expect(did).toMatchObject({ opened: 2, previewed: 0 });
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((one) => one.textContent === "Kiln log.pdf")
        ?.click(),
    );
    expect(did).toMatchObject({ opened: 2, previewed: 1 });
  });

  it("shows and reads the rest of a folded one, then folds it back", async () => {
    const { run, names } = await draw(true, notes);
    expect(spoken.label).not.toContain("Invented site note 60.");
    expect(names()).toContain("fold");
    await run("fold");
    expect(spoken.label).toContain("Invented site note 60.");
    expect(spoken.actions?.find((one) => one.name === "fold")?.label).toBe("Show less");
    await run("fold");
    expect(spoken.label).not.toContain("Invented site note 60.");
  });
});

describe("a file an agent passed on with someone's words, on the phone", () => {
  it("shows in Zoya's chat under the Sent by line and opens", async () => {
    const relayed = {
      ...makeAvalonFixtureMessages(1)[0]!,
      messageId: "avalon-relay-notes",
      author: {
        _tag: "agent",
        agentId: "chief",
        memberId: "member-chief",
        ownerPersonId: "rhea",
        threadId: "thread-chief",
      },
      kind: "text",
      status: "posted",
      body: "Here are the Lumen call notes for tomorrow.",
      relay: { kind: "sent_by", agentId: "chief", personId: "rhea", personName: "Rhea Kapoor" },
      attachments: [
        {
          type: "file",
          id: `${STORED_ID.attachmentDash}notes-md`,
          name: "Call notes.md",
          mimeType: "text/markdown",
          sizeBytes: 1024,
        },
      ],
    } as unknown as AvalonMessage;
    const row = buildAvalonFeedRows([relayed], {
      personId: "zoya" as never,
      agentNames: new Map([["chief" as never, "Chief of staff"]]),
    }).find((one) => one.type === "relay");
    if (row?.type !== "relay") throw new Error("no relay row");
    const opened: Array<unknown> = [];
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <AvalonRelayBubble
          row={row}
          environmentId={"env-1" as never}
          markdownStyle={{} as never}
          onLinkPress={() => {}}
          onPressPreview={(source) => opened.push(source)}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    expect(container.textContent).toContain("Sent by Rhea Kapoor");
    const file = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Call notes.md",
    );
    await act(async () => file?.click());
    expect(opened).toEqual([{ id: `${STORED_ID.attachmentDash}notes-md` }]);
  });
});

describe("a swipe that answers a message, on the phone", () => {
  type Drag = ReadonlyArray<readonly [x: number, y: number]>;
  type Range = number | readonly [number, number] | undefined;
  /** Outside `range` as the native recognizer reads it: one number is the end on its own side. */
  const beyond = (range: Range, at: number) => {
    if (range === undefined) return false;
    if (typeof range === "number") return range < 0 ? at < range : at > range;
    return at < range[0] || at > range[1];
  };
  /** Plays a touch against the last drawn row's pan; false when the feed keeps the touch. */
  const swipe = (drag: Drag) => {
    const call = (name: string, ...args: ReadonlyArray<unknown>) =>
      (pan[name] as ((...given: ReadonlyArray<unknown>) => void) | undefined)?.(...args);
    call("onBegin", { y: 0 });
    let from: number | null = null;
    for (const [x, y] of drag) {
      if (from === null) {
        if (beyond(pan.failOffsetX as Range, x) || beyond(pan.failOffsetY as Range, y)) break;
        if (!beyond(pan.activeOffsetX as Range, x)) continue;
        from = x;
      }
      call("onUpdate", { translationX: x - from });
    }
    if (from !== null) call("onEnd", {}, true);
    call("onFinalize", {}, from !== null);
    return from !== null;
  };
  const along = (...xs: ReadonlyArray<number>): Drag => xs.map((x) => [x, 0]);

  async function draw(own: boolean, extra: Partial<AvalonMessage> = {}) {
    for (const key of Object.keys(pan)) delete pan[key];
    impact.mockClear();
    const onReply = vi.fn();
    const message = {
      ...makeAvalonFixtureMessages(1)[0]!,
      author: own ? { _tag: "human", personId: "zoya" } : { _tag: "agent", agentId: "lead" },
      kind: "text",
      status: "posted",
      body: "Peace",
      ...extra,
    } as unknown as AvalonMessage;
    const row = buildAvalonFeedRows([message], {
      personId: "zoya" as never,
      agentNames: new Map([["lead" as never, "Tech lead"]]),
    }).find((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    expect(row.own).toBe(own);
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <AvalonMessageBubble
          row={row}
          markdownStyle={{} as never}
          ownMarkdownStyle={{} as never}
          updateMarkdownStyle={{} as never}
          onLinkPress={() => {}}
          widget={undefined}
          environmentId={"env-1" as never}
          viewerPersonId={"zoya" as never}
          reactions={[]}
          onReact={null}
          onOpenActions={() => {}}
          onReply={onReply}
          direct
          onPressPreview={() => {}}
          onOpenReceipt={() => {}}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    return onReply;
  }

  it.each([
    ["the viewer's own", true],
    ["an agent's", false],
  ])("answers %s message once it is dragged far enough to the right", async (_whose, own) => {
    const onReply = await draw(own);
    expect(swipe(along(6, 14, 40, 55))).toBe(true);
    expect(onReply).not.toHaveBeenCalled();
    expect(impact).not.toHaveBeenCalled();
    expect(swipe(along(14, 40, 70, 120))).toBe(true);
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(impact).toHaveBeenCalledTimes(1);
  });

  it("changes its mind when the drag comes back, and ticks again only on a new crossing", async () => {
    const onReply = await draw(false);
    swipe(along(14, 80, 30));
    expect(onReply).not.toHaveBeenCalled();
    swipe(along(14, 80, 90, 30, 80));
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(impact).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      "down",
      [
        [2, 6],
        [4, 13],
        [40, 20],
        [90, 30],
      ],
    ],
    [
      "up",
      [
        [0, -13],
        [80, -14],
      ],
    ],
    ["to the left", along(-4, -14, -60)],
  ] as ReadonlyArray<readonly [string, Drag]>)(
    "leaves a drag %s to the feed",
    async (_way, drag) => {
      const onReply = await draw(true);
      expect(swipe(drag)).toBe(false);
      expect(onReply).not.toHaveBeenCalled();
    },
  );

  it("is not offered on a deleted message", async () => {
    await draw(false, { status: "deleted", body: "" });
    expect(pan).toEqual({});
  });
});

// The owner wants agents' replies in bubbles; a redesign has dropped them before.
describe("an agent's short reply is a bubble, its structured one a page, on the phone", () => {
  const PAGE = "# Launch plan\n\nTwo things moved.\n\n## Proofs\n\nReady.";
  const agent = {
    _tag: "agent",
    agentId: "lead",
    memberId: "member-lead",
    ownerPersonId: "zoya",
    threadId: "thread-lead",
  };
  const draw = async (
    body: string,
    { direct = true, held = false, streaming = false, author = agent as object },
  ) => {
    const message = {
      ...makeAvalonFixtureMessages(1)[0]!,
      author,
      kind: "text",
      status: "posted",
      body,
    } as unknown as AvalonMessage;
    const row = buildAvalonFeedRows([message], {
      personId: "zoya" as never,
      agentNames: new Map([["lead" as never, "Tech lead"]]),
    }).find((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        streaming ? (
          <AvalonDraftBubble
            row={{
              type: "draft",
              key: "draft-look",
              draft: { draftId: "draft-look", agentId: "lead", text: body } as never,
              continues: false,
              showAuthor: true,
              authorLabel: "Tech lead",
            }}
            markdownStyle={{} as never}
            onLinkPress={() => {}}
            direct={direct}
          />
        ) : (
          <AvalonMessageBubble
            row={row}
            markdownStyle={{} as never}
            ownMarkdownStyle={{} as never}
            updateMarkdownStyle={{} as never}
            onLinkPress={() => {}}
            widget={undefined}
            environmentId={"env-1" as never}
            viewerPersonId={"zoya" as never}
            reactions={[]}
            onReact={null}
            onOpenActions={held ? () => {} : null}
            direct={direct}
            onPressPreview={() => {}}
            onOpenReceipt={() => {}}
          />
        ),
      ),
    );
    const fill = container.querySelector(".bg-grouped-card");
    const seen = {
      // The bubble with whatever caps its width: itself while streaming, its wrapper once posted.
      bubble: fill === null ? null : `${fill.parentElement?.className} ${fill.className}`,
      page: container.querySelector("article")?.parentElement?.className ?? null,
      named: container.textContent?.includes("Tech lead"),
    };
    await act(async () => root.unmount());
    return seen;
  };

  it.each([
    ["a direct chat", { direct: true }],
    ["a group", { direct: false }],
    ["a direct chat, with a touch and hold", { direct: true, held: true }],
    ["a group, with a touch and hold", { direct: false, held: true }],
    ["a direct chat, still streaming", { direct: true, streaming: true }],
    ["a group, still streaming", { direct: false, streaming: true }],
  ])("in %s", async (_where, how) => {
    const short = await draw("The proofs are ready.", how);
    expect(short.page).toBeNull();
    expect(short.bubble).toContain("rounded-[20px]");
    expect(short.bubble).toContain("max-w-[88%]");
    expect(short.bubble?.split(" ")).not.toContain("w-full");
    // A direct chat still names nobody over a reply.
    expect(short.named).toBe(!how.direct);

    const page = await draw(PAGE, how);
    expect(page.bubble).toBeNull();
    expect(page.page?.split(" ")).toContain("w-full");
  });

  it("is the bubble a person's message has", async () => {
    const person = { _tag: "human", personId: "arjun", memberId: "member-arjun" };
    const theirs = await draw("The proofs are ready.", { direct: false, author: person });
    expect(theirs.bubble).not.toBeNull();
    expect((await draw("The proofs are ready.", { direct: false })).bubble).toBe(theirs.bubble);
  });
});

describe("composer reply preservation on queued and late sends", () => {
  const env = EnvironmentId.make("6f1d2c3b-0000-4000-8000-00000000a11e");
  const replyA: AvalonReplyTarget = {
    messageId: "msg-a" as AvalonMessageId,
    author: "Ada",
    line: "First message",
  };
  const replyB: AvalonReplyTarget = {
    messageId: "msg-b" as AvalonMessageId,
    author: "Ben",
    line: "Second message",
  };

  async function mountComposer(options: {
    readonly initialText?: string;
    readonly waiting?: AvalonWaitingControls | null;
    readonly onSend?: (message: {
      readonly body: string;
      readonly replyTo: AvalonMessageId | null;
    }) => Promise<boolean>;
  }) {
    const registry = AtomRegistry.make();
    const full = Atom.make(false);
    const { useAvalonComposerState } = makeAvalonComposerHooks({ registry } as never, {
      fullAtom: () => full,
    });
    let draftText = options.initialText ?? "";
    let latest!: ReturnType<typeof useAvalonComposerState>;
    function Harness() {
      latest = useAvalonComposerState({
        environmentId: env,
        draft: {
          text: draftText,
          read: () => draftText,
          write: (next) => {
            draftText = next;
          },
        },
        pendingRefKey: "env:chat-1",
        mentionable: [],
        files: { count: 0, blockReason: null, refusal: null },
        waiting: options.waiting ?? null,
        stop: null,
        sentAt: null,
        onSend: options.onSend ?? (async () => true),
      });
      return null;
    }
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(RegistryContext, { value: registry }, createElement(Harness)));
    });
    unmount = () => act(async () => root.unmount());
    return {
      get state() {
        return latest;
      },
      get text() {
        return draftText;
      },
    };
  }

  it("queueing a reply delivers the quoted target and clears only the accepted reply", async () => {
    const queued: Array<{ readonly body: string; readonly reply: unknown }> = [];
    let finishAdd!: (outcome: "added" | "notOffered" | "notSaved") => void;
    const waiting: AvalonWaitingControls = {
      offered: true,
      rows: [],
      count: null,
      add: (body, reply) => {
        queued.push({ body, reply });
        return new Promise<"added" | "notOffered" | "notSaved">((resolve) => {
          finishAdd = resolve;
        });
      },
      stopped: () => {},
      sendNow: async () => {},
      sendAll: async () => {},
      remove: async () => {},
      take: async () => null,
    };
    const harness = await mountComposer({ initialText: "Following up", waiting });

    await act(async () => {
      harness.state.setReplyTo(replyA);
    });
    let sendPromise!: Promise<string>;
    await act(async () => {
      sendPromise = harness.state.send("wait");
      await Promise.resolve();
    });
    expect(queued).toEqual([{ body: "Following up", reply: replyA }]);
    await act(async () => {
      finishAdd("added");
      expect(await sendPromise).toBe("waiting");
    });
    expect(harness.state.replyTo).toBeNull();
  });

  it("queueing a reply keeps a newly selected reply B if changed while saving", async () => {
    let finishAdd!: (outcome: "added" | "notOffered" | "notSaved") => void;
    const waiting: AvalonWaitingControls = {
      offered: true,
      rows: [],
      count: null,
      add: () =>
        new Promise<"added" | "notOffered" | "notSaved">((resolve) => {
          finishAdd = resolve;
        }),
      stopped: () => {},
      sendNow: async () => {},
      sendAll: async () => {},
      remove: async () => {},
      take: async () => null,
    };
    const harness = await mountComposer({ initialText: "First queued", waiting });

    await act(async () => {
      harness.state.setReplyTo(replyA);
    });
    let sendPromise!: Promise<string>;
    await act(async () => {
      sendPromise = harness.state.send("wait");
      await Promise.resolve();
    });
    await act(async () => {
      harness.state.setReplyTo(replyB);
    });
    await act(async () => {
      finishAdd("added");
      expect(await sendPromise).toBe("waiting");
    });
    expect(harness.state.replyTo).toBe(replyB);
  });

  it("late send completion does not clear a newly selected reply B", async () => {
    let finishSend!: (kept: boolean) => void;
    const sent: Array<{ readonly body: string; readonly replyTo: AvalonMessageId | null }> = [];
    const harness = await mountComposer({
      initialText: "Answering A",
      onSend: (message) => {
        sent.push(message);
        return new Promise<boolean>((resolve) => {
          finishSend = resolve;
        });
      },
    });

    await act(async () => {
      harness.state.setReplyTo(replyA);
    });
    let sendPromise!: Promise<string>;
    await act(async () => {
      sendPromise = harness.state.send("now");
      await Promise.resolve();
    });
    expect(sent).toEqual([{ body: "Answering A", refs: [], replyTo: replyA.messageId }]);

    await act(async () => {
      harness.state.setReplyTo(replyB);
    });
    await act(async () => {
      finishSend(true);
      expect(await sendPromise).toBe("sent");
    });
    expect(harness.state.replyTo).toBe(replyB);

    await act(async () => {
      harness.state.clearReplyToIf(replyA);
    });
    expect(harness.state.replyTo).toBe(replyB);
    await act(async () => {
      harness.state.clearReplyToIf(replyB);
    });
    expect(harness.state.replyTo).toBeNull();
  });

  it("queue edit refuses without removing the item when replying to another message or holding an unrelated draft", async () => {
    const takenIds: Array<string> = [];
    const queuedReplyItem = {
      id: "q-reply-a",
      body: "Answer for A",
      createdAt: "2026-12-01T09:00:00.000Z",
      replyTo: replyA.messageId,
      replyQuote: { author: replyA.author, line: replyA.line },
      session: "s-1",
      held: null,
      error: null,
    };
    const waiting: AvalonWaitingControls = {
      offered: true,
      rows: [
        {
          id: queuedReplyItem.id,
          line: queuedReplyItem.body,
          body: queuedReplyItem.body,
          replyTo: queuedReplyItem.replyTo,
          replyQuote: queuedReplyItem.replyQuote,
          waiting: true,
          elsewhere: false,
          status: "Waiting",
          error: null,
        },
      ],
      count: "1 waiting",
      add: async () => "added",
      stopped: () => {},
      sendNow: async () => {},
      sendAll: async () => {},
      remove: async () => {},
      take: async () => null,
      takeItem: async (id) => {
        takenIds.push(id);
        return id === queuedReplyItem.id ? queuedReplyItem : null;
      },
    };

    // Case 1: Active draft replying to B must NOT absorb queued reply to A.
    const withReplyB = await mountComposer({ initialText: "Draft for B", waiting });
    await act(async () => {
      withReplyB.state.setReplyTo(replyB);
    });
    expect(withReplyB.state.queue.editPlan(queuedReplyItem.id)).toBe("conflict");
    let edited!: boolean;
    await act(async () => {
      edited = await withReplyB.state.queue.edit(queuedReplyItem.id);
    });
    expect(edited).toBe(false);
    expect(takenIds).toEqual([]);
    expect(withReplyB.text).toBe("Draft for B");
    expect(withReplyB.state.replyTo).toBe(replyB);
    expect(withReplyB.state.notice).toContain("Clear or send your current draft");

    // Explicit replace confirmation takes the queued item and switches to A's reply target.
    await act(async () => {
      edited = await withReplyB.state.queue.edit(queuedReplyItem.id, { replace: true });
    });
    expect(edited).toBe(true);
    expect(takenIds).toEqual([queuedReplyItem.id]);
    expect(withReplyB.text).toBe("Answer for A");
    expect(withReplyB.state.replyTo).toEqual(replyA);
    await cleanupMounted();

    // Case 2: Active unrelated plain-text draft must NOT be sent as a reply to A.
    takenIds.length = 0;
    const withPlainDraft = await mountComposer({ initialText: "Unrelated draft", waiting });
    expect(withPlainDraft.state.queue.editPlan(queuedReplyItem.id)).toBe("conflict");
    await act(async () => {
      edited = await withPlainDraft.state.queue.edit(queuedReplyItem.id);
    });
    expect(edited).toBe(false);
    expect(takenIds).toEqual([]);
    expect(withPlainDraft.text).toBe("Unrelated draft");
    expect(withPlainDraft.state.replyTo).toBeNull();
    await cleanupMounted();

    // Case 3: Empty composer cleanly restores queued reply A.
    takenIds.length = 0;
    const emptyComposer = await mountComposer({ initialText: "", waiting });
    expect(emptyComposer.state.queue.editPlan(queuedReplyItem.id)).toBe("replace");
    await act(async () => {
      edited = await emptyComposer.state.queue.edit(queuedReplyItem.id);
    });
    expect(edited).toBe(true);
    expect(takenIds).toEqual([queuedReplyItem.id]);
    expect(emptyComposer.text).toBe("Answer for A");
    expect(emptyComposer.state.replyTo).toEqual(replyA);
  });

  it("mid-take conflicts preserve held and queued items at their original id and index, and clearing reply clears notice", async () => {
    const key = { environmentId: env, personId: "p-1", chatId: "chat-1" };
    const makeRealWaiting = async (options: {
      readonly offered: boolean;
      readonly items: ReadonlyArray<AvalonWaitingItem>;
    }) => {
      let payload: string | null = null;
      let gate: Promise<void> | null = null;
      let releaseGate = () => {};
      const holdWrites = () => {
        gate = new Promise<void>((resolve) => {
          releaseGate = resolve;
        });
      };
      const releaseWrites = () => {
        gate = null;
        releaseGate();
      };
      const storeRegistry = AtomRegistry.make();
      const store = createAvalonWaiting({
        registry: storeRegistry,
        session: "s-1",
        makeId: () => "new-id",
        storage: {
          load: async () => payload,
          save: async (next) => {
            if (gate !== null) await gate;
            payload = next;
          },
        },
      });
      const inboxAtom = Atom.make(AsyncResult.initial() as never);
      const connectedAtom = Atom.make(true);
      const watcher = createAvalonWaitingWatcher({
        store,
        registry: storeRegistry,
        inbox: () => inboxAtom as never,
        connected: () => connectedAtom,
        send: async () => "queued",
      });
      store.write(key, { ...AVALON_WAITING_EMPTY, items: options.items });
      await store.flushWrites();
      const controls: AvalonWaitingControls = {
        offered: options.offered,
        get rows() {
          return avalonWaitingRows(store.read(key).items, "s-1");
        },
        count: null,
        add: async () => "notOffered",
        stopped: () => {},
        sendNow: async () => {},
        sendAll: async () => {},
        remove: async () => {},
        take: (id) => watcher.take(key, id),
        takeItem: (id, accept) => watcher.takeItem(key, id, accept),
      };
      return { store, controls, holdWrites, releaseWrites };
    };

    // Case 1: Held item with offered: false and a competing reply B selected mid-takeItem.
    const heldA: AvalonWaitingItem = {
      id: "held-a",
      body: "Held reply for A",
      createdAt: "2026-12-01T09:00:00.000Z",
      replyTo: replyA.messageId,
      replyQuote: { author: replyA.author, line: replyA.line },
      session: "s-1",
      held: "stopped",
      error: null,
    };
    const heldSecond: AvalonWaitingItem = {
      id: "held-second",
      body: "Second held",
      createdAt: "2026-12-01T09:00:01.000Z",
      session: "s-1",
      held: "stopped",
      error: null,
    };
    const heldEnv = await makeRealWaiting({ offered: false, items: [heldA, heldSecond] });
    const heldHarness = await mountComposer({ initialText: "", waiting: heldEnv.controls });
    heldEnv.holdWrites();
    let heldOutcome!: Promise<"edited" | "conflict" | "missing">;
    await act(async () => {
      heldOutcome = heldHarness.state.queue.editWithOutcome("held-a");
      await Promise.resolve();
    });
    // User picks reply B while takeItem is awaiting the storage claim.
    await act(async () => {
      heldHarness.state.setReplyTo(replyB);
    });
    await act(async () => {
      heldEnv.releaseWrites();
      expect(await heldOutcome).toBe("conflict");
    });
    await heldEnv.store.flushWrites();
    expect(heldEnv.store.read(key).items).toEqual([heldA, heldSecond]);
    expect(heldHarness.state.replyTo).toBe(replyB);
    expect(heldHarness.state.notice).toContain("Clear or send your current draft");
    // Clearing replyTo immediately clears the reply-only conflict notice.
    await act(async () => {
      heldHarness.state.clearReplyTo();
    });
    expect(heldHarness.state.notice).toBeNull();
    await cleanupMounted();

    // Case 2: Active queued item with offered: true where a competing draft arrives mid-takeItem.
    const queuedA: AvalonWaitingItem = {
      id: "queued-a",
      body: "Queued reply for A",
      createdAt: "2026-12-01T09:00:02.000Z",
      replyTo: replyA.messageId,
      replyQuote: { author: replyA.author, line: replyA.line },
      session: "s-1",
      held: null,
      error: null,
    };
    const queuedSecond: AvalonWaitingItem = {
      id: "queued-second",
      body: "Queued second",
      createdAt: "2026-12-01T09:00:03.000Z",
      session: "s-1",
      held: null,
      error: null,
    };
    const queuedEnv = await makeRealWaiting({ offered: true, items: [queuedA, queuedSecond] });
    const queuedHarness = await mountComposer({ initialText: "", waiting: queuedEnv.controls });
    queuedEnv.holdWrites();
    let queuedOutcome!: Promise<"edited" | "conflict" | "missing">;
    await act(async () => {
      queuedOutcome = queuedHarness.state.queue.editWithOutcome("queued-a");
      await Promise.resolve();
    });
    // Competing draft arrives while takeItem is pending.
    await act(async () => {
      queuedHarness.state.setText("New competing draft");
    });
    await act(async () => {
      queuedEnv.releaseWrites();
      expect(await queuedOutcome).toBe("conflict");
    });
    await queuedEnv.store.flushWrites();
    expect(queuedEnv.store.read(key).items).toEqual([queuedA, queuedSecond]);
    expect(queuedHarness.text).toBe("New competing draft");
    expect(queuedHarness.state.replyTo).toBeNull();

    // Confirming replace afterwards claims queued-a cleanly and restores its body + reply target.
    await act(async () => {
      expect(await queuedHarness.state.queue.editWithOutcome("queued-a", { replace: true })).toBe(
        "edited",
      );
    });
    expect(queuedEnv.store.read(key).items).toEqual([queuedSecond]);
    expect(queuedHarness.text).toBe("Queued reply for A");
    expect(queuedHarness.state.replyTo).toEqual(replyA);
    await cleanupMounted();

    // Case 3: Typing or changing reply during the second storage write (after accept runs) is never overwritten.
    let saveCalls = 0;
    let releaseSettle = () => {};
    let settleStarted = () => {};
    const settleWaiting = new Promise<void>((resolve) => {
      settleStarted = resolve;
    });
    const settleGate = new Promise<void>((resolve) => {
      releaseSettle = resolve;
    });
    let payload: string | null = null;
    const raceRegistry = AtomRegistry.make();
    const raceStore = createAvalonWaiting({
      registry: raceRegistry,
      session: "s-1",
      makeId: () => "new-id",
      storage: {
        load: async () => payload,
        save: async (next) => {
          saveCalls += 1;
          // 1st save = initial write, 2nd save = claim, 3rd save = settle after accept.
          if (saveCalls === 3) {
            settleStarted();
            await settleGate;
          }
          payload = next;
        },
      },
    });
    const raceInbox = Atom.make(AsyncResult.initial() as never);
    const raceConnected = Atom.make(true);
    const raceWatcher = createAvalonWaitingWatcher({
      store: raceStore,
      registry: raceRegistry,
      inbox: () => raceInbox as never,
      connected: () => raceConnected,
      send: async () => "queued",
    });
    raceStore.write(key, { ...AVALON_WAITING_EMPTY, items: [queuedA] });
    await raceStore.flushWrites();
    const raceControls: AvalonWaitingControls = {
      offered: true,
      get rows() {
        return avalonWaitingRows(raceStore.read(key).items, "s-1");
      },
      count: null,
      add: async () => "notOffered",
      stopped: () => {},
      sendNow: async () => {},
      sendAll: async () => {},
      remove: async () => {},
      take: (id) => raceWatcher.take(key, id),
      takeItem: (id, accept) => raceWatcher.takeItem(key, id, accept),
    };
    const raceHarness = await mountComposer({ initialText: "", waiting: raceControls });
    let raceOutcome!: Promise<"edited" | "conflict" | "missing">;
    await act(async () => {
      raceOutcome = raceHarness.state.queue.editWithOutcome("queued-a");
      await settleWaiting;
    });
    // Composer already received queued-a synchronously inside accept; user now edits text & switches reply before settle finishes.
    expect(raceHarness.text).toBe("Queued reply for A");
    expect(raceHarness.state.replyTo).toEqual(replyA);
    await act(async () => {
      raceHarness.state.setText("Queued reply for A plus user edit");
      raceHarness.state.setReplyTo(replyB);
    });
    await act(async () => {
      releaseSettle();
      expect(await raceOutcome).toBe("edited");
    });
    expect(raceHarness.text).toBe("Queued reply for A plus user edit");
    expect(raceHarness.state.replyTo).toBe(replyB);
  });
});
