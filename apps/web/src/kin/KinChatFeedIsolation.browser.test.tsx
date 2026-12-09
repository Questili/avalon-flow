import { buildKinFeedRows } from "@t3tools/client-runtime/kin/kinChatFeed";
import { makeKinFixtureMessages } from "@t3tools/client-runtime/kin/kinChatFixtures";
import {
  applyKinChatEvent,
  applyKinInboxEvent,
  type KinChatState,
  type KinInboxState,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinWakeupId,
  KinWidgetId,
  type KinChatSummary,
  type KinMessage,
  type KinWidget,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const BASE_TIME_MS = Date.parse("2026-12-08T10:00:00.000Z");

const tracker = vi.hoisted(() => ({
  feedRowsCalls: 0,
  messageRowRenders: 0,
  messageLabelCalls: 0,
  rendersById: new Map<string, number>(),
  chatAtom: null as Atom.Writable<unknown> | null,
  inboxAtom: null as Atom.Writable<unknown> | null,
  initialChat: null as KinChatState | null,
  initialInbox: null as KinInboxState | null,
}));

vi.mock(import("@t3tools/client-runtime/kin/kinChatFeed"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    kinMessageLabel: (...args: Parameters<typeof real.kinMessageLabel>) => {
      tracker.messageLabelCalls += 1;
      return real.kinMessageLabel(...args);
    },
  };
});

vi.mock(import("@t3tools/client-runtime/kin/kinChatScreen"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    kinChatFeedRows: (...args: Parameters<typeof real.kinChatFeedRows>) => {
      tracker.feedRowsCalls += 1;
      return real.kinChatFeedRows(...args);
    },
  };
});

vi.mock(import("./KinMessageRows"), async (importOriginal) => {
  const real = await importOriginal();
  const Row = real.KinMessageRow;
  return {
    ...real,
    KinMessageRow: ((props: Parameters<typeof Row>[0]) => {
      tracker.messageRowRenders += 1;
      const id = props.row.message.messageId;
      tracker.rendersById.set(id, (tracker.rendersById.get(id) ?? 0) + 1);
      return <Row {...props} />;
    }) as typeof Row,
  };
});

vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHostAt: (() => ({
    _tag: "host",
    environmentId: "env-1",
    connected: true,
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [
          {
            orgId: "org-1",
            agents: [{ agentId: "agent-ada", displayName: "Ada", retired: false }],
          },
        ],
        me: [{ orgId: "org-1", personId: "p-1", displayName: "Nish" }],
      },
    },
  })) as never,
  kinHostConnected: () => true,
}));

vi.mock(import("../state/presentation"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const connected = A.make(new Map([["env-1", { connection: { phase: "connected" } }]]));
  return {
    ...real,
    environmentPresentations: { ...real.environmentPresentations, presentationsAtom: connected },
  } as never;
});

vi.mock(import("./KinComposerAttachments"), async (importOriginal) => ({
  ...(await importOriginal()),
  KinComposerAttachmentStrip: () => null,
  useKinComposerAttachments: (() => ({
    count: 0,
    refusal: null,
    blockReason: null,
    canAttach: false,
    add: async () => false,
    settle: async () => ({ _tag: "ready", attachments: [], images: [] }),
    clear: () => {},
  })) as never,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult: AR, Atom: A } = await import("effect/reactivity");
  const { emptyKinChat: empty } = await import("@t3tools/client-runtime/kin/kinInboxModel");
  const { makeKinFixtureMessages: makeMsgs } =
    await import("@t3tools/client-runtime/kin/kinChatFixtures");
  const baseTime = Date.parse("2026-12-08T10:00:00.000Z");
  const messages = makeMsgs(40).map((m, i) => ({
    ...m,
    chatId: "chat-iso" as KinChatId,
    orgId: "org-1" as KinOrgId,
    createdAt: new Date(baseTime - (40 - i) * 30_000).toISOString(),
  }));
  const chatState: KinChatState = {
    ...empty,
    messages,
    contiguousSeq: 40,
  };
  const summary = (chatId: string, lastSeq: number): KinChatSummary =>
    ({
      orgId: KinOrgId.make("org-1"),
      chatId: KinChatId.make(chatId),
      kind: "direct",
      title: chatId,
      teamId: null,
      members: [],
      lastSeq,
      unreadCount: 0,
      archivedAt: null,
    }) as unknown as KinChatSummary;
  const inboxState: KinInboxState = {
    chats: [summary("chat-iso", 40), summary("chat-other", 1)],
    waiting: [],
  };
  tracker.initialChat = chatState;
  tracker.initialInbox = inboxState;
  const chatAtom = A.make(
    AR.success({ value: chatState, live: true, savedAt: new Date(baseTime).toISOString() }),
  );
  const inboxAtom = A.make(
    AR.success({ value: inboxState, live: true, savedAt: new Date(baseTime).toISOString() }),
  );
  tracker.chatAtom = chatAtom as Atom.Writable<unknown>;
  tracker.inboxAtom = inboxAtom as Atom.Writable<unknown>;
  const allowed = A.make(true);
  const nope = A.make(false);
  const noPins = A.make(AR.success({ pins: [] }));
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      chat: () => chatAtom,
      inbox: () => inboxAtom,
      chatPinsSupported: () => nope,
      chatPins: () => noPins,
      leadInterrupt: { ...real.kinClient.leadInterrupt, permissionAtom: () => allowed },
      chatStopAll: { ...real.kinClient.chatStopAll, permissionAtom: () => allowed },
      leadRestore: { ...real.kinClient.leadRestore, permissionAtom: () => allowed },
      react: { ...real.kinClient.react, permissionAtom: () => allowed },
      retryReply: { ...real.kinClient.retryReply, permissionAtom: () => allowed },
    },
  } as never;
});

import "~/index.css";
import { act, render } from "../../test/render";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinChatView } from "./KinChatView";
import { KinMessageRow } from "./KinMessageRows";

describe("KinChatView feed isolation", () => {
  it("isolates streaming draft deltas, scroll transitions, unrelated inbox updates, and replyBeforeCards ordering", async () => {
    await using _screen = await render(
      <div style={{ height: 600, width: 800, display: "flex" }}>
        <AppAtomRegistryProvider>
          <KinChatView
            environmentId={EnvironmentId.make("env-1")}
            orgId="org-1"
            chatId="chat-iso"
          />
        </AppAtomRegistryProvider>
      </div>,
    );
    await expect.element(page.getByRole("textbox")).toBeVisible();

    // 1. Unrelated inbox chat update triggers zero feed rebuilds and zero message row renders.
    tracker.feedRowsCalls = 0;
    tracker.messageRowRenders = 0;
    let inboxState = tracker.initialInbox!;
    inboxState = applyKinInboxEvent(inboxState, {
      _tag: "chat",
      chat: {
        orgId: KinOrgId.make("org-1"),
        chatId: KinChatId.make("chat-other"),
        kind: "direct",
        title: "chat-other",
        teamId: null,
        members: [],
        lastSeq: 99,
        unreadCount: 5,
        archivedAt: null,
      } as unknown as KinChatSummary,
      cursor: null,
    });
    await act(async () => {
      appAtomRegistry.set(
        tracker.inboxAtom as never,
        AsyncResult.success({
          value: inboxState,
          live: true,
          savedAt: new Date(BASE_TIME_MS + 1_000).toISOString(),
        }) as never,
      );
    });
    expect(tracker.feedRowsCalls).toBe(0);
    expect(tracker.messageRowRenders).toBe(0);

    // 2. Scroll away from end (follow transition) triggers zero feed rebuilds and zero re-renders of mounted rows.
    const scroller = document.querySelector<HTMLElement>(".scrollbar-gutter-both");
    expect(scroller).not.toBeNull();
    const mountedBeforeScroll = new Set(tracker.rendersById.keys());
    expect(mountedBeforeScroll.size).toBeGreaterThan(0);
    const countsBeforeScroll = new Map(tracker.rendersById);
    const bottomScrollTop = scroller!.scrollTop;
    await act(async () => {
      scroller!.scrollTop = Math.max(0, bottomScrollTop - 160);
      scroller!.dispatchEvent(new Event("scroll"));
    });
    expect(tracker.feedRowsCalls).toBe(0);
    for (const id of mountedBeforeScroll) {
      expect(tracker.rendersById.get(id)).toBe(countsBeforeScroll.get(id));
    }
    // Scroll back to end before starting the streaming draft at the bottom.
    await act(async () => {
      scroller!.scrollTop = bottomScrollTop;
      scroller!.dispatchEvent(new Event("scroll"));
    });
    expect(tracker.feedRowsCalls).toBe(0);

    // 3. Emit a standalone card for turn w-card, then start a draft for the same turn (replyBeforeCards).
    let chatState = tracker.initialChat!;
    const cardAt = new Date(BASE_TIME_MS + 2_000).toISOString();
    const cardWidget: KinWidget = {
      orgId: KinOrgId.make("org-1"),
      chatId: KinChatId.make("chat-iso"),
      widgetId: KinWidgetId.make("w-choice-1"),
      messageId: KinMessageId.make("m-card-41"),
      widgetClass: "native",
      type: "choice",
      revision: 1,
      state: {
        question: "Pick shipping window",
        detail: null,
        options: [
          { optionId: "am", label: "Morning", kind: "yes" },
          { optionId: "pm", label: "Afternoon", kind: "no" },
        ],
        answer: null,
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: cardAt,
    } as unknown as KinWidget;
    const cardMessage: KinMessage = {
      ...makeKinFixtureMessages(1)[0]!,
      orgId: KinOrgId.make("org-1"),
      chatId: KinChatId.make("chat-iso"),
      messageId: KinMessageId.make("m-card-41"),
      seq: 41,
      author: {
        _tag: "agent",
        agentId: KinAgentId.make("agent-ada"),
        memberId: "m-ada" as never,
        ownerPersonId: "p-1" as never,
        threadId: "t-1" as never,
      },
      sourceWakeupId: KinWakeupId.make("w-card"),
      kind: "text",
      status: "posted",
      body: "",
      widgetId: KinWidgetId.make("w-choice-1"),
      createdAt: cardAt,
      editedAt: null,
    };
    chatState = {
      ...chatState,
      messages: [...chatState.messages, cardMessage],
      widgets: [...chatState.widgets, cardWidget],
      contiguousSeq: 41,
    };
    let offset = 0;
    const emitDraft = (chunk: string, idx: number) => {
      const at = new Date(BASE_TIME_MS + 3_000 + idx * 16).toISOString();
      chatState = applyKinChatEvent(
        chatState,
        {
          _tag: "draft",
          draftId: "draft-turn",
          sourceWakeupId: KinWakeupId.make("w-card"),
          agentId: KinAgentId.make("agent-ada"),
          offset,
          text: chunk,
        },
        at,
      );
      offset += chunk.length;
      appAtomRegistry.set(
        tracker.chatAtom as never,
        AsyncResult.success({ value: chatState, live: true, savedAt: at }) as never,
      );
    };

    emitDraft("Here is the plan", 0);
    await expect.element(page.getByText("Here is the plan")).toBeVisible();
    await expect.element(page.getByText("Pick shipping window")).toBeVisible();

    // Verify replyBeforeCards: streaming draft appears ahead of the standalone card from the same turn.
    const draftEl = page.getByText("Here is the plan").element();
    const cardEl = page.getByText("Pick shipping window").element();
    expect(draftEl.compareDocumentPosition(cardEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 4. Stream 15 deltas: zero kinChatFeedRows calls, zero mounted KinMessageRow renders, and draft updates.
    tracker.feedRowsCalls = 0;
    tracker.messageRowRenders = 0;
    for (let i = 1; i <= 15; i++) {
      emitDraft(` delta-${i}`, i);
    }
    await expect.element(page.getByText(/delta-15/)).toBeVisible();
    expect(tracker.feedRowsCalls).toBe(0);
    expect(tracker.messageRowRenders).toBe(0);

    // 5. Settling the draft into a posted message preserves exact replyBeforeCards row order.
    const settledBody = chatState.drafts[0]!.text;
    const settledAt = new Date(BASE_TIME_MS + 4_000).toISOString();
    const settledMessage: KinMessage = {
      ...makeKinFixtureMessages(1)[0]!,
      orgId: KinOrgId.make("org-1"),
      chatId: KinChatId.make("chat-iso"),
      messageId: KinMessageId.make("m-reply-42"),
      seq: 42,
      clientMessageId: "reply:draft-turn",
      author: {
        _tag: "agent",
        agentId: KinAgentId.make("agent-ada"),
        memberId: "m-ada" as never,
        ownerPersonId: "p-1" as never,
        threadId: "t-1" as never,
      },
      sourceWakeupId: KinWakeupId.make("w-card"),
      kind: "text",
      status: "posted",
      body: settledBody,
      widgetId: null,
      createdAt: settledAt,
      editedAt: null,
    };
    chatState = applyKinChatEvent(
      chatState,
      { _tag: "message", message: settledMessage },
      settledAt,
    );
    appAtomRegistry.set(
      tracker.chatAtom as never,
      AsyncResult.success({ value: chatState, live: true, savedAt: settledAt }) as never,
    );
    await expect.element(page.getByText(/delta-15/)).toBeVisible();
    const settledEl = page.getByText(/delta-15/).element();
    const cardAfterEl = page.getByText("Pick shipping window").element();
    expect(
      settledEl.compareDocumentPosition(cardAfterEl) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("memoizes KinMessageRow and skips kinMessageLabel when props are unchanged", async () => {
    const [message] = makeKinFixtureMessages(1);
    const rows = buildKinFeedRows(
      [message!],
      { personId: null, agentNames: new Map() },
      new Set(),
      new Date(BASE_TIME_MS),
    );
    const row = rows.find((item) => item.type === "message")!;
    const makeTree = (connected: boolean) => (
      <AppAtomRegistryProvider>
        <KinMessageRow
          row={{ ...row }}
          head="Ada"
          direct={false}
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="org-1"
          viewerPersonId={null}
          heldFor={null}
          reactions={[]}
          onReact={() => {}}
          previewKey="preview-1"
          connected={connected}
        />
      </AppAtomRegistryProvider>
    );

    tracker.messageLabelCalls = 0;
    await using view = await render(makeTree(true));
    expect(tracker.messageLabelCalls).toBe(1);

    // Re-rendering with equivalent props (fresh row wrapper, fresh reactions array, fresh onReact)
    // must bail out via React.memo and skip kinMessageLabel.
    await view.rerender(makeTree(true));
    expect(tracker.messageLabelCalls).toBe(1);

    // Re-rendering when a non-text prop (connected) changes still skips kinMessageLabel
    // when the row reference is kept (React Compiler memoizes kinMessageLabel).
    await view.rerender(
      <AppAtomRegistryProvider>
        <KinMessageRow
          row={row}
          head="Ada"
          direct={false}
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="org-1"
          viewerPersonId={null}
          heldFor={null}
          reactions={[]}
          onReact={() => {}}
          previewKey="preview-1"
          connected={false}
        />
      </AppAtomRegistryProvider>,
    );
    expect(tracker.messageLabelCalls).toBe(2);
    await view.rerender(
      <AppAtomRegistryProvider>
        <KinMessageRow
          row={row}
          head="Ada"
          direct={false}
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="org-1"
          viewerPersonId={null}
          heldFor={null}
          reactions={[]}
          onReact={() => {}}
          previewKey="preview-1"
          connected={true}
        />
      </AppAtomRegistryProvider>,
    );
    expect(tracker.messageLabelCalls).toBe(2);
  });
});
