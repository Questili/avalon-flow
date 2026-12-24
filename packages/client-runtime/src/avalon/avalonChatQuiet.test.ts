import { describe, expect, it } from "vite-plus/test";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  avalonChatInbox,
  avalonChatQuiet,
  avalonChatTask,
  avalonInboxWorkingChats,
} from "./avalonChatQuiet.ts";
import {
  applyAvalonChatEvent,
  applyAvalonInboxEvent,
  emptyAvalonChat,
  type AvalonChatState,
  type AvalonInboxState,
} from "./avalonInboxModel.ts";
import type { AvalonSynced } from "./avalonStreams.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWakeupId,
  type AvalonChatStreamEvent,
  type AvalonChatSummary,
  type AvalonChatTaskRef,
  type AvalonMessage,
  type AvalonWaitingItem,
} from "@t3tools/contracts";

type AvalonInboxEvent = Parameters<typeof applyAvalonInboxEvent>[1];

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<AvalonSynced<AvalonInboxState>, unknown> | null;

const synced = (value: AvalonChatState, savedAt: string): ChatResult =>
  AsyncResult.success({ value, live: true, savedAt });

const syncedInbox = (value: AvalonInboxState, savedAt: string): InboxResult =>
  AsyncResult.success({ value, live: true, savedAt });

const makeSummary = (
  chatId: string,
  lastSeq: number,
  extra: Partial<AvalonChatSummary> = {},
): AvalonChatSummary =>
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
    ...extra,
  }) as AvalonChatSummary;

const makeWaiting = (waitingId: string, chatId: string, messageId: string): AvalonWaitingItem =>
  ({
    waitingId,
    chatId: AvalonChatId.make(chatId),
    messageId,
    resolvedAt: null,
  }) as AvalonWaitingItem;

describe("avalonChatQuiet", () => {
  it("keeps typing and read marks from waking the feed, and only those wake the peers", () => {
    const registry = AtomRegistry.make();
    const source = Atom.make<ChatResult>(synced(emptyAvalonChat, "2026-12-08T10:00:00.000Z"));
    const { feed, peers } = avalonChatQuiet(source);
    let feedWakes = 0;
    let peerWakes = 0;
    registry.subscribe(feed, () => (feedWakes += 1));
    registry.subscribe(peers, () => (peerWakes += 1));
    let state = emptyAvalonChat;
    const apply = (event: AvalonChatStreamEvent, at: string) => {
      state = applyAvalonChatEvent(state, event, at);
      registry.set(source, synced(state, at));
    };

    // A busy minute: typing every second and a read batch every two, from three people.
    for (let second = 0; second < 60; second++) {
      const at = `2026-12-08T10:00:${String(second).padStart(2, "0")}.000Z`;
      apply({ _tag: "typing", memberId: `m${second % 3}` as never, typing: true }, at);
      if (second % 2 === 0)
        apply(
          { _tag: "reads", marks: [{ memberId: `m${second % 3}` as never, seq: second + 1 }] },
          at,
        );
    }
    expect(feedWakes).toBe(0);
    expect(peerWakes).toBe(90);
    expect(registry.get(peers)?.seen).toMatchObject({ m0: 55, m1: 59, m2: 57 });

    // Anything else still reaches the feed.
    apply({ _tag: "read", memberId: "me" as never, seq: 7 }, "2026-12-08T10:01:00.000Z");
    expect(feedWakes).toBe(1);
    expect(registry.get(feed)).toBe(registry.get(source));
  });

  it("keeps feed reference stable across streaming draft text deltas while waking draftText", () => {
    const registry = AtomRegistry.make();
    const source = Atom.make<ChatResult>(synced(emptyAvalonChat, "2026-12-08T10:00:00.000Z"));
    const quiet = avalonChatQuiet(source);
    const draftA = quiet.draftText("draft-a");
    const draftB = quiet.draftText("draft-b");

    let feedWakes = 0;
    let draftAWakes = 0;
    let draftBWakes = 0;
    registry.subscribe(quiet.feed, () => (feedWakes += 1));
    registry.subscribe(draftA, () => (draftAWakes += 1));
    registry.subscribe(draftB, () => (draftBWakes += 1));

    let state = emptyAvalonChat;
    const apply = (event: AvalonChatStreamEvent, at: string) => {
      state = applyAvalonChatEvent(state, event, at);
      registry.set(source, synced(state, at));
    };

    // Starting a draft wakes both feed and draftA.
    apply(
      {
        _tag: "draft",
        draftId: "draft-a",
        agentId: AvalonAgentId.make("agent-ada"),
        sourceWakeupId: AvalonWakeupId.make("w-1"),
        offset: 0,
        text: "Hello",
      },
      "2026-12-08T10:00:01.000Z",
    );
    expect(feedWakes).toBe(1);
    expect(draftAWakes).toBe(1);
    expect(draftBWakes).toBe(0);
    const feedAfterStart = registry.get(quiet.feed);
    expect(registry.get(draftA)).toBe("Hello");

    // 60 streaming text deltas never wake the feed or change its object reference.
    let offset = "Hello".length;
    for (let i = 1; i <= 60; i++) {
      const chunk = ` token-${i}`;
      apply(
        {
          _tag: "draft",
          draftId: "draft-a",
          agentId: AvalonAgentId.make("agent-ada"),
          sourceWakeupId: AvalonWakeupId.make("w-1"),
          offset,
          text: chunk,
        },
        `2026-12-08T10:00:02.${String(i).padStart(3, "0")}Z`,
      );
      offset += chunk.length;
    }
    expect(feedWakes).toBe(1);
    expect(registry.get(quiet.feed)).toBe(feedAfterStart);
    expect(draftAWakes).toBe(61);
    expect(draftBWakes).toBe(0);
    expect(registry.get(draftA)).toContain("Hello token-1");
    expect(registry.get(draftA)).toContain("token-60");

    // Metadata change on a draft (e.g. startedAt) wakes the feed.
    const metaChanged: AvalonChatState = {
      ...state,
      drafts: state.drafts.map((d) => ({ ...d, startedAt: "2026-12-08T10:00:05.000Z" })),
    };
    registry.set(source, synced(metaChanged, "2026-12-08T10:00:05.000Z"));
    expect(feedWakes).toBe(2);

    // Settling the draft into a posted message wakes both feed and draftA.
    apply(
      {
        _tag: "message",
        message: {
          orgId: AvalonOrgId.make("org-1"),
          chatId: AvalonChatId.make("chat-1"),
          messageId: "m-1",
          seq: 1,
          clientMessageId: "reply:draft-a",
          author: { _tag: "agent", agentId: AvalonAgentId.make("agent-ada"), memberId: "m-ada" },
          kind: "text",
          status: "posted",
          body: registry.get(draftA)!,
          widgetId: null,
          createdAt: "2026-12-08T10:00:06.000Z",
          editedAt: null,
        } as AvalonMessage,
      },
      "2026-12-08T10:00:06.000Z",
    );
    expect(feedWakes).toBe(3);
    expect(registry.get(draftA)).toBeNull();
  });

  it("has no peers until the stream is live", () => {
    const registry = AtomRegistry.make();
    const source = Atom.make<ChatResult>(
      AsyncResult.success({ value: emptyAvalonChat, live: false, savedAt: null }),
    );
    expect(registry.get(avalonChatQuiet(source).peers)).toBeNull();
    registry.set(source, null);
    expect(registry.get(avalonChatQuiet(source).feed)).toBeNull();
  });

  it("isolates avalonChatTask from streaming draft tokens and wakes only on task changes", () => {
    const registry = AtomRegistry.make();
    const taskA: AvalonChatTaskRef = {
      key: "K1",
      space: "tasks",
      title: "Ship mobile isolation",
      state: "open",
      dueAt: null,
      dueAllDay: false,
      late: false,
      closedAt: null,
      steps: { done: 1, total: 3 },
      holderName: "Ada",
      nextStep: "Run tests",
    };
    let state: AvalonChatState = { ...emptyAvalonChat, task: taskA };
    const source = Atom.make<ChatResult>(synced(state, "2026-12-08T10:00:00.000Z"));
    const taskAtom = avalonChatTask(source);
    let wakes = 0;
    registry.subscribe(taskAtom, () => (wakes += 1));
    expect(registry.get(taskAtom)).toEqual(taskA);

    state = applyAvalonChatEvent(
      state,
      {
        _tag: "draft",
        draftId: "draft-1",
        agentId: AvalonAgentId.make("agent-ada"),
        sourceWakeupId: AvalonWakeupId.make("w-1"),
        offset: 0,
        text: "Streaming token",
      },
      "2026-12-08T10:00:01.000Z",
    );
    registry.set(source, synced({ ...state, task: { ...taskA } }, "2026-12-08T10:00:01.000Z"));
    expect(wakes).toBe(0);

    const taskB: AvalonChatTaskRef = { ...taskA, steps: { done: 2, total: 3 } };
    registry.set(source, synced({ ...state, task: taskB }, "2026-12-08T10:00:02.000Z"));
    expect(wakes).toBe(1);
    expect(registry.get(taskAtom)?.steps).toEqual({ done: 2, total: 3 });
  });
});

describe("avalonChatInbox", () => {
  it("ignores updates to other chats and other chats' waiting items", () => {
    const registry = AtomRegistry.make();
    const openChatId = AvalonChatId.make("chat-open");
    let inboxState: AvalonInboxState = {
      chats: [
        makeSummary("chat-open", 1),
        makeSummary("chat-other", 1),
        makeSummary("chat-team", 1),
      ],
      waiting: [makeWaiting("w-open", "chat-open", "m-1")],
    };
    const inboxAtom = Atom.make<InboxResult>(syncedInbox(inboxState, "2026-12-08T10:00:00.000Z"));
    const sliceAtom = avalonChatInbox(inboxAtom, openChatId);

    let wakes = 0;
    registry.subscribe(sliceAtom, () => (wakes += 1));
    const initial = registry.get(sliceAtom);
    expect(initial.loaded).toBe(true);
    expect(initial.summary?.chatId).toBe(openChatId);
    expect(initial.waiting).toHaveLength(1);

    const applyInbox = (event: Record<string, unknown>, at: string) => {
      inboxState = applyAvalonInboxEvent(inboxState, event as unknown as AvalonInboxEvent);
      registry.set(inboxAtom, syncedInbox(inboxState, at));
    };

    // Unrelated chat updates and unrelated waiting items never wake the open chat.
    applyInbox({ _tag: "chat", chat: makeSummary("chat-other", 2) }, "2026-12-08T10:00:01.000Z");
    applyInbox({ _tag: "chat", chat: makeSummary("chat-team", 2) }, "2026-12-08T10:00:02.000Z");
    applyInbox(
      { _tag: "waiting", item: makeWaiting("w-other", "chat-other", "m-9") },
      "2026-12-08T10:00:03.000Z",
    );
    expect(wakes).toBe(0);
    expect(registry.get(sliceAtom)).toBe(initial);

    // Updating the open chat's own summary or waiting item does wake it.
    applyInbox({ _tag: "chat", chat: makeSummary("chat-open", 2) }, "2026-12-08T10:00:04.000Z");
    expect(wakes).toBe(1);
    expect(registry.get(sliceAtom).summary?.lastSeq).toBe(2);

    applyInbox(
      { _tag: "waiting", item: makeWaiting("w-open-2", "chat-open", "m-2") },
      "2026-12-08T10:00:05.000Z",
    );
    expect(wakes).toBe(2);
    expect(registry.get(sliceAtom).waiting).toHaveLength(2);
  });

  it("lists the chats at work and wakes only when one starts or stops", () => {
    const registry = AtomRegistry.make();
    let inboxState: AvalonInboxState = {
      chats: [makeSummary("chat-open", 1), makeSummary("chat-other", 1, { working: true })],
      waiting: [],
    };
    const inboxAtom = Atom.make<InboxResult>(syncedInbox(inboxState, "2026-12-08T10:00:00.000Z"));
    const workingAtom = avalonInboxWorkingChats(inboxAtom);
    let wakes = 0;
    registry.subscribe(workingAtom, () => (wakes += 1));
    expect(registry.get(workingAtom)).toEqual(["chat-other"]);

    const applyChat = (chat: AvalonChatSummary, at: string) => {
      inboxState = applyAvalonInboxEvent(inboxState, { _tag: "chat", chat } as AvalonInboxEvent);
      registry.set(inboxAtom, syncedInbox(inboxState, at));
    };
    applyChat(makeSummary("chat-other", 2, { working: true }), "2026-12-08T10:00:01.000Z");
    expect(wakes).toBe(0);

    // Reordering concurrently working chats in a snapshot keeps the sorted list equal.
    registry.set(
      inboxAtom,
      syncedInbox(
        {
          chats: [
            makeSummary("chat-b", 1, { working: true }),
            makeSummary("chat-a", 1, { working: true }),
          ],
          waiting: [],
        },
        "2026-12-08T10:00:01.500Z",
      ),
    );
    expect(wakes).toBe(1);
    expect(registry.get(workingAtom)).toEqual(["chat-a", "chat-b"]);

    registry.set(
      inboxAtom,
      syncedInbox(
        {
          chats: [
            makeSummary("chat-a", 2, { working: true }),
            makeSummary("chat-b", 2, { working: true }),
          ],
          waiting: [],
        },
        "2026-12-08T10:00:01.800Z",
      ),
    );
    expect(wakes).toBe(1);

    applyChat(makeSummary("chat-other", 3), "2026-12-08T10:00:02.000Z");
    expect(wakes).toBe(2);
    expect(registry.get(workingAtom)).toEqual([]);
  });
});
