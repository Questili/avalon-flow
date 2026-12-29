import { STORED_ID } from "@t3tools/contracts";
import type {
  AvalonAgentId,
  AvalonPresence,
  AvalonWakeupId,
  AvalonChatId,
  AvalonChatMember,
  AvalonChatSummary,
  AvalonChatStreamEvent,
  AvalonMessage,
  AvalonReaction,
  AvalonReactionEmoji,
  AvalonWaitingItem,
  AvalonWidget,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyAvalonChatEvent,
  applyAvalonChatHistory,
  applyAvalonInboxEvent,
  emptyAvalonChat,
  emptyAvalonInbox,
  AVALON_CACHED_MESSAGE_LIMIT,
  AVALON_WAITS_FOR_STALLED_MS,
  avalonBadgeCount,
  avalonChatSettled,
  avalonChatWaitingMessage,
  avalonInboxSettledSince,
  avalonThreadGroups,
  avalonThreadStalledReason,
  avalonThreadStatus,
  avalonWaitsForStalledReason,
  avalonWaitingCount,
  formatAvalonStalledReason,
  selectAvalonInboxView,
  trimAvalonChatForCache,
  type AvalonChatState,
  type AvalonInboxEvent,
  type AvalonInboxState,
} from "./avalonInboxModel.ts";
import {
  indexAvalonReactionsByMessage,
  avalonReactionChipsForMessage,
  avalonReactionToggle,
} from "./avalonReactions.ts";

const at = (minute: number) => `2026-11-08T09:${String(minute).padStart(2, "0")}:00.000Z`;

const chat = (id: string, overrides: Partial<AvalonChatSummary> = {}) =>
  ({
    orgId: "org",
    chatId: id,
    kind: "direct",
    title: id,
    teamId: null,
    lastSeq: 1,
    lastMessageAt: at(0),
    createdAt: at(0),
    archivedAt: null,
    members: [],
    lastMessage: null,
    unread: 0,
    ...overrides,
  }) as AvalonChatSummary;

const waiting = (id: string, chatId: string, overrides: Partial<AvalonWaitingItem> = {}) =>
  ({
    waitingId: id,
    orgId: "org",
    personId: "owner",
    chatId,
    messageId: null,
    widgetId: null,
    reason: "question",
    createdAt: at(0),
    resolvedAt: null,
    resolution: null,
    ...overrides,
  }) as AvalonWaitingItem;

const message = (seq: number, overrides: Partial<AvalonMessage> = {}) =>
  ({
    orgId: "org",
    chatId: "c1",
    messageId: `m${seq}`,
    seq,
    author: { _tag: "system" },
    authorRole: "owner",
    kind: "text",
    body: `message ${seq}`,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: at(0),
    editedAt: null,
    ...overrides,
  }) as AvalonMessage;

const widget = (id: string, revision: number, messageId = "m1") =>
  ({
    orgId: "org",
    chatId: "c1",
    widgetId: id,
    messageId,
    widgetClass: "native",
    type: "task",
    revision,
    state: { revision },
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: at(0),
  }) as unknown as AvalonWidget;

const member = (leftAt: string | null) =>
  ({
    orgId: "org",
    chatId: "c1",
    memberId: "me",
    principal: { _tag: "person", personId: "owner" },
    role: "owner",
    joinedAt: at(0),
    leftAt,
    mutedUntil: null,
  }) as AvalonChatMember;

const backlog = (
  messages: ReadonlyArray<AvalonMessage>,
  lastSeq: number,
  widgets: AvalonWidget[] = [],
  lastChangeSeq?: number,
) => ({ _tag: "backlog", messages, widgets, lastSeq, lastChangeSeq }) as const;

describe("avalon inbox", () => {
  it("folds chats into Needs you, Working and the rest, each newest first", () => {
    const state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [
        chat("old", { lastMessageAt: at(1), unread: 2 }),
        chat("new", { lastMessageAt: at(9), unread: 1 }),
        chat("asks", { lastMessageAt: at(0) }),
        // Asking wins over working: the viewer is the one holding it up.
        chat("asks-busy", { lastMessageAt: at(2), working: true }),
        chat("busy", { lastMessageAt: at(3), working: true }),
        chat("idle", { lastMessageAt: at(8), working: false }),
        chat("quiet", { lastMessageAt: null, createdAt: at(5) }),
        chat("archived", { lastMessageAt: at(30), archivedAt: at(31), unread: 4, working: true }),
      ],
      waiting: [
        waiting("w1", "asks"),
        waiting("w2", "asks"),
        waiting("w3", "asks-busy", { reason: "decision" }),
        waiting("done", "new", { resolvedAt: at(2), resolution: "answered" }),
      ],
    });
    const view = selectAvalonInboxView(state);
    expect(view.rows.map((row) => [row.chat.chatId, row.fold])).toEqual([
      ["asks-busy", "needsYou"],
      ["asks", "needsYou"],
      ["busy", "working"],
      ["new", "rest"],
      ["idle", "rest"],
      ["quiet", "rest"],
      ["old", "rest"],
    ]);
    expect(view.folds).toEqual({ needsYou: 2, working: 1, rest: 4 });
    expect(view.rows[1]!.waitingCount).toBe(2);
    expect(view.waitingCount).toBe(3);
    expect(view.unreadCount).toBe(3);
    // What is asked there is the bell's to count, never the chat's.
    const marks = Object.fromEntries(view.rows.map((row) => [row.chat.chatId, row.mark]));
    expect(marks).toMatchObject({ asks: 0, "asks-busy": 0, new: 1, old: 2, idle: 0 });
    expect(view.chatsMark).toBe(3);
  });

  it("counts everything that waits on the viewer, and keeps others' apart, read-only", () => {
    const rhea = { personId: "rhea", name: "Rhea Rao" } as never;
    const state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [chat("mine")],
      waiting: [
        waiting("question", "mine"),
        waiting("mail", "mine", { card: "mail", widgetId: "choice:mail" as never }),
        waiting("draft", "mine", { card: "draft", widgetId: "choice:draft" as never }),
        waiting("approval", "mine", { reason: "approval" }),
        waiting("hers-2", "rhea-chat", { waitsFor: rhea, createdAt: at(5) }),
        waiting("hers-1", "rhea-chat", { waitsFor: rhea, card: "mail", createdAt: at(1) }),
      ],
    });
    const view = selectAvalonInboxView(state);
    expect(view.waitingCount).toBe(4);
    expect(avalonWaitingCount(state.waiting)).toBe(4);
    expect(view.waiting.map((item) => item.waitingId).toSorted()).toEqual([
      "approval",
      "draft",
      "mail",
      "question",
    ]);
    expect(view.waitsFor).toEqual([
      {
        personId: "rhea",
        name: "Rhea Rao",
        items: [state.waiting[5], state.waiting[4]],
      },
    ]);
    // Someone else's row never puts their chat, or the viewer's, under Needs you.
    expect(view.rows.map((row) => [row.chat.chatId, row.waitingCount])).toEqual([["mine", 4]]);
  });

  it("upserts chats without moving one backwards, and resolves waiting rows", () => {
    // Whether each step settled something the phone may still show, so it asks the host again.
    const settles: Array<boolean> = [];
    const step = (before: AvalonInboxState, event: AvalonInboxEvent) => {
      const after = applyAvalonInboxEvent(before, event);
      settles.push(avalonInboxSettledSince(before, after));
      return after;
    };
    let state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [chat("a", { lastSeq: 5, unread: 2 })],
      waiting: [waiting("w1", "a")],
    });
    state = step(state, { _tag: "chat", cursor: null, chat: chat("a", { lastSeq: 4, unread: 9 }) });
    expect(state.chats[0]!.unread).toBe(2);
    state = step(state, { _tag: "chat", cursor: null, chat: chat("a", { lastSeq: 5, unread: 0 }) });
    expect(state.chats[0]!.unread).toBe(0);
    state = step(state, { _tag: "chat", cursor: null, chat: chat("b", { unread: 2 }) });
    expect(state.chats.map((c) => c.chatId)).toEqual(["a", "b"]);

    state = step(state, { _tag: "waiting", cursor: null, item: waiting("w2", "b") });
    // The badge is the list's unread: what waits on the viewer is shown, not counted.
    expect(avalonBadgeCount(state)).toBe(2);
    // Read (its card still waiting), unread, and a chat no longer listed.
    expect(
      (["a", "b", "gone"] as const).map((id) => avalonChatSettled(state, id as AvalonChatId)),
    ).toEqual([true, false, true]);
    state = step(state, {
      _tag: "waiting",
      cursor: null,
      item: waiting("w1", "a", { resolvedAt: at(3), resolution: "answered" }),
    });
    expect(state.waiting.map((w) => w.waitingId)).toEqual(["w2"]);
    state = step(state, { _tag: "left", chatId: "b" as AvalonChatId });
    // Older row ignored, read 2 → 0, new unread chat, new waiting row, answered, left unread chat.
    expect(settles).toEqual([false, true, false, false, true, true]);
    state = applyAvalonInboxEvent(state, {
      _tag: "chat",
      cursor: null,
      chat: chat("b", { unread: 2 }),
    });
    // An archived chat leaves the list, so its unread leaves the badge.
    state = applyAvalonInboxEvent(state, {
      _tag: "chat",
      cursor: null,
      chat: chat("c", { unread: 5 }),
    });
    expect(avalonBadgeCount(state)).toBe(7);
    state = {
      ...state,
      chats: state.chats.map((c) => (c.chatId === "c" ? { ...c, archivedAt: at(4) } : c)),
    };
    expect(avalonBadgeCount(state)).toBe(selectAvalonInboxView(state).unreadCount);
    expect(avalonBadgeCount(state)).toBe(2);
  });

  it("leaves computer events out of Chats without deleting their history or other waiting items", () => {
    const router = `${STORED_ID.notices}org:owner`;
    const event = message(1, {
      kind: "system",
      messageId: `${STORED_ID.noLead}org:since:0` as never,
    });
    const state = {
      chats: [chat(router, { unread: 4 }), chat("c1", { lastMessage: event })],
      waiting: [
        waiting("n", router),
        waiting("w", "c1", { messageId: event.messageId }),
        waiting("ask", "c1"),
      ],
    };
    const view = selectAvalonInboxView(state);
    expect(view.rows.map(({ chat }) => [chat.chatId, chat.lastMessage])).toEqual([["c1", null]]);
    expect(view.waiting.map((item) => item.waitingId)).toEqual(["ask"]);
    expect(view.unreadCount).toBe(0);
    expect(avalonWaitingCount(state.waiting)).toBe(1);
    expect(state.chats[1]?.lastMessage).toBe(event);
  });

  it("drops a chat the viewer left, with its waiting rows", () => {
    let state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [chat("a"), chat("b")],
      waiting: [waiting("w1", "a"), waiting("w2", "b")],
    });
    state = applyAvalonInboxEvent(state, { _tag: "left", chatId: "a" as AvalonChatId });
    expect(state.chats.map((c) => c.chatId)).toEqual(["b"]);
    expect(state.waiting.map((w) => w.waitingId)).toEqual(["w2"]);
    // The host's row for a group the viewer was taken out of does the same; a mute does not.
    const group = (leftAt: string | null) =>
      chat("b", { kind: "team_group", members: [member(leftAt)] });
    state = applyAvalonInboxEvent(state, { _tag: "chat", cursor: null, chat: group(null) });
    expect(state.chats).toHaveLength(1);
    state = applyAvalonInboxEvent(state, { _tag: "chat", cursor: null, chat: group(at(4)) });
    expect(state).toEqual(emptyAvalonInbox);
  });

  it("never lets a progress update become a chat's last line in the list", () => {
    const asked = message(4, {
      author: { _tag: "human", personId: "owner", memberId: "me" },
      body: "Reconcile Tidewater Freight's November invoices.",
    } as Partial<AvalonMessage>);
    const update = message(5, { progress: true, body: "Reading the bank feed first." });
    const reply = message(6, { body: "Two of the three are timing; INV-0433 is short by $120." });
    const listed = (lastSeq: number, lastMessage: AvalonMessage, minute: number) =>
      chat("a", { lastSeq, lastMessage, lastMessageAt: at(minute) });
    let state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [listed(4, asked, 4)],
      waiting: [],
    });
    state = applyAvalonInboxEvent(state, {
      _tag: "chat",
      cursor: null,
      chat: { ...listed(5, update, 6), working: true },
    });
    expect(state.chats[0]).toMatchObject({
      lastSeq: 5,
      lastMessage: asked,
      lastMessageAt: at(4),
      working: true,
    });
    state = applyAvalonInboxEvent(state, {
      _tag: "snapshot",
      cursor: null,
      chats: [listed(5, update, 6)],
      waiting: [],
    });
    expect(state.chats[0]!.lastMessage).toEqual(asked);
    state = applyAvalonInboxEvent(state, { _tag: "chat", cursor: null, chat: listed(6, reply, 9) });
    expect(state.chats[0]).toMatchObject({ lastMessage: reply, lastMessageAt: at(9) });
  });

  it("replaces everything with a reconnect's fresh snapshot", () => {
    let state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [chat("a"), chat("b")],
      waiting: [waiting("w1", "a")],
    });
    state = applyAvalonInboxEvent(state, {
      _tag: "snapshot",
      cursor: null,
      chats: [chat("b")],
      waiting: [],
    });
    expect(state).toEqual({ chats: [chat("b")], waiting: [] });
  });

  it("opens a chat that needs the viewer on the oldest card waiting on them there", () => {
    const items = [
      waiting("w3", "a", { messageId: "m3" as never, createdAt: at(3) }),
      waiting("w1", "a", { createdAt: at(1) }),
      waiting("w2", "a", { messageId: "m2" as never, createdAt: at(2) }),
      waiting("w0", "b", { messageId: "m0" as never, createdAt: at(0) }),
      waiting("w4", "a", {
        messageId: "m4" as never,
        createdAt: at(0),
        waitsFor: { personId: "priya" as never, name: "Priya" },
      }),
    ];
    expect(avalonChatWaitingMessage(items, chat("a"))).toBe("m2");
    expect(avalonChatWaitingMessage(items, chat("a", { orgId: "other" as never }))).toBeNull();
    expect(avalonChatWaitingMessage([waiting("w1", "a")], chat("a"))).toBeNull();
  });
});

describe("avalon chat feed", () => {
  const seqs = (state: AvalonChatState) => state.messages.map((m) => m.seq);

  it("tracks the highest contiguous seq, not the highest seen", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([message(1), message(2)], 2));
    expect(state.contiguousSeq).toBe(2);
    // Seq 4 lands before the stream delivers seq 3.
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(4) });
    expect(state.contiguousSeq).toBe(2);
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(3) });
    expect(state.contiguousSeq).toBe(4);
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(6) });
    expect(state.contiguousSeq).toBe(4);
    expect(seqs(state)).toEqual([1, 2, 3, 4, 6]);
  });

  it("treats seqs a backlog skipped as delivered", () => {
    // Seq 2 is a suggestion this viewer can't see; the server says it sent all through 3.
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([message(1), message(3)], 3));
    expect(state.contiguousSeq).toBe(3);
    // A resumed backlog also closes a gap left open by a live event.
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(5) });
    expect(state.contiguousSeq).toBe(3);
    state = applyAvalonChatEvent(state, backlog([message(5), message(6)], 6));
    expect(state.contiguousSeq).toBe(6);
    // A resumed backlog with nothing new keeps the state, so the stream emits no view.
    expect(applyAvalonChatEvent(state, backlog([], 6))).toBe(state);
  });

  it("replaces messages and widgets a resumed backlog changed, and keeps its change cursor", () => {
    // The window holds 2-4; 1 is older than anything held.
    let state = applyAvalonChatEvent(
      emptyAvalonChat,
      backlog([message(2), message(3), message(4)], 4, [widget("w", 1, "m2")], 5),
    );
    expect(state.changeSeq).toBe(5);
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(5) });
    // Offline: 2 was edited, 3 deleted and the card on 2 moved on. They come back by id, below 5.
    // 1 changed too but isn't held; inserting it would make "Load earlier" skip what lies between.
    state = applyAvalonChatEvent(
      state,
      backlog(
        [
          message(1, { body: "edited" }),
          message(2, { body: "edited" }),
          message(3, { status: "deleted" }),
        ],
        5,
        [widget("w", 2, "m2")],
        9,
      ),
    );
    expect(seqs(state)).toEqual([2, 3, 4, 5]);
    expect(state.messages.map((m) => [m.body, m.status])).toEqual([
      ["edited", "posted"],
      ["message 3", "deleted"],
      ["message 4", "posted"],
      ["message 5", "posted"],
    ]);
    expect(state.widgets.map((w) => w.revision)).toEqual([2]);
    expect(state).toMatchObject({ contiguousSeq: 5, changeSeq: 9 });
    // A live edit to an unheld older message is dropped the same way.
    expect(
      applyAvalonChatEvent(state, { _tag: "message", message: message(1, { body: "live edit" }) }),
    ).toBe(state);
    // Live events never move the snapshot cursor.
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(6, { body: "live" }) });
    state = applyAvalonChatEvent(state, { _tag: "widget", widget: widget("w", 3, "m2") });
    expect(state.changeSeq).toBe(9);
  });

  it("takes a mid-stream backlog's cursors without duplicating what arrived live", () => {
    let state = applyAvalonChatEvent(
      emptyAvalonChat,
      backlog([message(1)], 1, [widget("w", 1)], 3),
    );
    // Live traffic: the change cursor stays frozen at the last backlog.
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(2) });
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(3) });
    state = applyAvalonChatEvent(state, { _tag: "widget", widget: widget("w", 2) });
    expect(state).toMatchObject({ contiguousSeq: 3, changeSeq: 3 });
    // The periodic backlog carries only seq 4, committed but not yet published live.
    state = applyAvalonChatEvent(state, backlog([message(4)], 4, [], 120));
    expect(state).toMatchObject({ contiguousSeq: 4, changeSeq: 120 });
    // Its late live copy and further live events leave the new cursor alone.
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(4) });
    state = applyAvalonChatEvent(state, { _tag: "message", message: message(5) });
    expect(seqs(state)).toEqual([1, 2, 3, 4, 5]);
    expect(state.widgets.map((w) => w.revision)).toEqual([2]);
    expect(state).toMatchObject({ contiguousSeq: 5, changeSeq: 120 });
  });

  it("takes the host's clearUpdates from a backlog, and keeps it through one from an older host", () => {
    const flags: Array<boolean | undefined> = [];
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([message(1)], 1));
    flags.push(state.clearUpdates);
    for (const clearUpdates of [true, undefined, false]) {
      state = applyAvalonChatEvent(state, {
        ...backlog([message(1)], 1),
        ...(clearUpdates === undefined ? {} : { clearUpdates }),
      });
      flags.push(state.clearUpdates);
    }
    expect(flags).toEqual([false, true, true, false]);
  });

  it("keeps the highest widget revision", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([message(1)], 1, [widget("w", 2)]));
    const stale = applyAvalonChatEvent(state, { _tag: "widget", widget: widget("w", 1) });
    expect(stale).toBe(state);
    state = applyAvalonChatEvent(state, { _tag: "widget", widget: widget("w", 3) });
    expect(state.widgets.map((w) => w.revision)).toEqual([3]);
  });

  it("shows a card whose notice arrived first, as an approval's does", () => {
    const notice = message(1, { widgetId: null });
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([], 0));
    state = applyAvalonChatEvent(state, { _tag: "message", message: notice });
    state = applyAvalonChatEvent(state, { _tag: "widget", widget: widget("w", 1) });
    expect(state.messages.map((m) => m.widgetId)).toEqual(["w"]);
  });

  it("asks for a history reload after a reset and clears it once a page lands", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, backlog([message(1)], 1, [widget("w", 1)]));
    state = applyAvalonChatEvent(state, { _tag: "reset", lastSeq: 400, lastChangeSeq: 412 });
    expect(state).toMatchObject({
      messages: [],
      widgets: [],
      contiguousSeq: 400,
      changeSeq: 412,
      needsHistoryReload: true,
    });
    state = applyAvalonChatHistory(state, {
      messages: [message(399), message(400)],
      widgets: [],
      hasMore: true,
    });
    expect(seqs(state)).toEqual([399, 400]);
    expect(state.needsHistoryReload).toBe(false);
    expect(state.contiguousSeq).toBe(400);
  });

  it("drops a cleared chat's reactions and drafts with its messages", () => {
    const held = {
      ...applyAvalonChatEvent(emptyAvalonChat, backlog([message(1)], 1)),
      reactions: [{ messageId: "m1", memberId: "me", emoji: "👍" }],
      drafts: [{ draftId: "d", agentId: "lead", text: "Half a reply", startedAt: at(0) }],
    } as unknown as AvalonChatState;
    // A gap reset keeps them: the page that refills the feed still holds their messages.
    expect(applyAvalonChatEvent(held, { _tag: "reset", lastSeq: 1 })).toMatchObject({
      reactions: held.reactions,
      drafts: held.drafts,
    });
    expect(
      applyAvalonChatEvent(held, {
        _tag: "reset",
        lastSeq: 1,
        lastChangeSeq: 3,
        cleared: true,
        clearedSeq: 1,
      }),
    ).toMatchObject({ messages: [], reactions: [], drafts: [], changeSeq: 3, clearedSeq: 1 });
    // A client that opens the chat later learns it from the backlog.
    expect(
      applyAvalonChatEvent(emptyAvalonChat, { ...backlog([], 4), clearedSeq: 4 }).clearedSeq,
    ).toBe(4);
  });

  it("marks the chat left only for a member event with leftAt", () => {
    const state = applyAvalonChatEvent(emptyAvalonChat, backlog([], 0));
    // Anyone else's change counts up, so the chat's details read its members again.
    expect(applyAvalonChatEvent(state, { _tag: "member", member: member(null) })).toMatchObject({
      left: false,
      memberChanges: 1,
    });
    expect(applyAvalonChatEvent(state, { _tag: "member", member: member(at(4)) }).left).toBe(true);
  });

  it("follows the committed mark when another device marks unread", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, {
      _tag: "read",
      memberId: "me" as never,
      seq: 5,
    });
    state = applyAvalonChatEvent(state, { _tag: "read", memberId: "me" as never, seq: 3 });
    expect(state.reads).toEqual({ me: 3 });
    state = applyAvalonChatEvent(state, { ...backlog([], 5), readSeq: 1, reads: [] });
    expect(state.reads).toEqual({});
    expect(state.readSeq).toBe(1);
  });

  it("keeps other people's read marks and typing apart from the viewer's own mark", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, {
      ...backlog([], 4),
      reads: [{ memberId: "priya" as never, seq: 3 }],
    });
    expect(state.seen).toEqual({ priya: 3 });
    expect(state.reads).toEqual({});
    const before = state;
    state = applyAvalonChatEvent(state, {
      _tag: "reads",
      marks: [
        { memberId: "priya" as never, seq: 2 },
        { memberId: "sam" as never, seq: 4 },
      ],
    });
    expect(state.seen).toEqual({ priya: 2, sam: 4 });
    expect(applyAvalonChatEvent(state, { ...backlog([], 4), reads: [] }).seen).toEqual({});
    const again = applyAvalonChatEvent(state, {
      ...backlog([], 5),
      reads: [
        { memberId: "sam" as never, seq: 4 },
        { memberId: "priya" as never, seq: 2 },
      ],
    });
    expect(again.seen).toBe(state.seen);
    expect(state.messages).toBe(before.messages);
    expect(applyAvalonChatEvent(state, { _tag: "reads", marks: [] })).toBe(state);
    state = applyAvalonChatEvent(
      state,
      { _tag: "typing", memberId: "sam" as never, typing: true },
      "2026-12-08T10:00:00.000Z",
    );
    expect(state.typing).toEqual({ sam: Date.parse("2026-12-08T10:00:06.000Z") });
    // Neither is kept in the saved copy.
    expect(trimAvalonChatForCache(state)).toMatchObject({ typing: undefined, seen: undefined });
  });

  it("forgets who was typing when the stream comes back, and drops lapsed marks", () => {
    const typingAt = (state: AvalonChatState, memberId: string, at: string) =>
      applyAvalonChatEvent(
        state,
        { _tag: "typing", memberId: memberId as never, typing: true },
        at,
      );
    let state = typingAt(emptyAvalonChat, "sam", "2026-12-08T10:00:00.000Z");
    state = typingAt(state, "ana", "2026-12-08T10:00:07.000Z");
    // Sam's mark lapsed at 10:00:06 with no further event; it goes as Ana's comes.
    expect(state.typing).toEqual({ ana: Date.parse("2026-12-08T10:00:13.000Z") });
    expect(applyAvalonChatEvent(state, backlog([], 0)).typing).toBeUndefined();
    expect(
      applyAvalonChatEvent(state, { _tag: "reset", lastSeq: 0 } as AvalonChatStreamEvent).typing,
    ).toBeUndefined();
  });

  it("holds live reactions and shows one chip per emoji, with the viewer's own toggling off", () => {
    const reaction = (
      memberId: string,
      emoji: AvalonReactionEmoji,
      minute: number,
      removedAt: string | null = null,
    ) =>
      ({
        orgId: "org",
        chatId: "c1",
        messageId: "m1",
        memberId,
        emoji,
        createdAt: at(minute),
        removedAt,
      }) as AvalonReaction;
    let state = applyAvalonChatEvent(emptyAvalonChat, {
      ...backlog([message(1)], 1),
      reactions: [reaction("me", "👍", 1), reaction("lead-member", "❤️", 1)],
    });
    state = applyAvalonChatEvent(state, {
      _tag: "reaction",
      reaction: reaction("lead-member", "👍", 2),
    });
    // A withdrawal older than the held copy (a re-add raced it) is ignored.
    state = applyAvalonChatEvent(state, {
      _tag: "reaction",
      reaction: reaction("lead-member", "❤️", 0, at(3)),
    });
    const names = (memberId: string) => (memberId === "lead-member" ? "Ada" : null);
    const chips = avalonReactionChipsForMessage(
      indexAvalonReactionsByMessage(state.reactions).get("m1"),
      "me",
      names,
    );
    expect(chips).toEqual([
      { emoji: "👍", count: 2, mine: true, label: "thumbs up, 2, you and Ada" },
      { emoji: "❤️", count: 1, mine: false, label: "heart, 1, Ada" },
    ]);
    expect(avalonReactionToggle(chips, "m1" as never, "👍")).toEqual({
      messageId: "m1",
      emoji: "👍",
      on: false,
    });
    expect(avalonReactionToggle(chips, "m1" as never, "❤️")).toMatchObject({ on: true });
    state = applyAvalonChatEvent(state, {
      _tag: "reaction",
      reaction: reaction("me", "👍", 1, at(4)),
    });
    expect(
      avalonReactionChipsForMessage(
        indexAvalonReactionsByMessage(state.reactions).get("m1"),
        "me",
        names,
      )[0],
    ).toMatchObject({
      count: 1,
      mine: false,
    });
    const reset = { _tag: "reset", lastSeq: 204 } as const;
    expect(
      applyAvalonChatEvent(emptyAvalonChat, { ...reset, reactions: state.reactions }).reactions,
    ).toEqual(state.reactions);
    expect(applyAvalonChatEvent(state, { ...reset, reactions: [] }).reactions).toEqual([]);
    // A backlog without reactions (an older host, or a checkpoint) keeps the held set.
    expect(applyAvalonChatEvent(state, backlog([message(2)], 2)).reactions).toBe(state.reactions);
    expect(applyAvalonChatEvent(state, { ...backlog([], 2), reactions: [] }).reactions).toEqual([]);
  });

  it("caches the latest messages and only the widgets they anchor", () => {
    const messages = Array.from({ length: AVALON_CACHED_MESSAGE_LIMIT + 10 }, (_, i) =>
      message(i + 1),
    );
    const state = applyAvalonChatEvent(
      emptyAvalonChat,
      backlog(messages, messages.length, [
        widget("early", 1, "m1"),
        widget("late", 1, `m${messages.length}`),
      ]),
    );
    const cached = trimAvalonChatForCache(state);
    expect(cached.messages).toHaveLength(AVALON_CACHED_MESSAGE_LIMIT);
    expect(cached.messages[0]!.seq).toBe(11);
    expect(cached.widgets.map((w) => w.widgetId)).toEqual(["late"]);
    expect(cached.contiguousSeq).toBe(messages.length);
    expect(
      trimAvalonChatForCache({ ...state, drafts: [draft], presence: [thinking] }),
    ).toMatchObject({
      drafts: [],
      presence: [],
    });
  });
});

const LEAD = "lead" as AvalonAgentId;
const lead = {
  _tag: "agent",
  agentId: LEAD,
  memberId: "lm",
  ownerPersonId: "owner",
  threadId: "t",
} as AvalonMessage["author"];
const draft = { draftId: "d1", agentId: LEAD, text: "Hi", startedAt: at(1) };
const thinking: AvalonPresence = {
  agentId: LEAD,
  wakeupId: "w1" as AvalonWakeupId,
  state: "thinking",
  label: null,
  startedAt: at(0),
  since: at(0),
};
const delta = (offset: number, text: string, draftId = "d1") =>
  ({ _tag: "draft", draftId, agentId: LEAD, offset, text }) as const;

describe("avalon streaming reply", () => {
  it("grows a draft by matching offsets and ignores a delta that doesn't fit", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, delta(3, "lost start"), at(1));
    expect(state.drafts).toEqual([]);
    state = applyAvalonChatEvent(state, delta(0, "Hi"), at(1));
    state = applyAvalonChatEvent(state, delta(2, " there"), at(2));
    // A gap or a replay holds the text as is, until the message or a backlog brings it all.
    expect(applyAvalonChatEvent(state, delta(3, "x"), at(3))).toBe(state);
    expect(applyAvalonChatEvent(state, delta(2, " there"), at(3))).toBe(state);
    expect(state.drafts).toEqual([{ ...draft, text: "Hi there", startedAt: at(1) }]);
  });

  it("swaps the draft for its durable message once, and a late delta can't bring it back", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, delta(0, "Hi"), at(1));
    const reply = message(1, { author: lead, body: "Hi there", clientMessageId: "reply:d1" });
    state = applyAvalonChatEvent(state, { _tag: "message", message: reply });
    expect(state.drafts).toEqual([]);
    expect(state.messages).toEqual([reply]);
    expect(applyAvalonChatEvent(state, delta(0, "Hi"), at(2))).toBe(state);
    // Without a reply id, the same agent's message grown from the draft settles it.
    state = applyAvalonChatEvent(state, delta(0, "Next", "d2"), at(2));
    state = applyAvalonChatEvent(state, {
      _tag: "message",
      message: message(2, { author: lead, body: "Next one" }),
    });
    expect(state.drafts).toEqual([]);
    // `end` drops a draft whose text was never posted.
    state = applyAvalonChatEvent(state, delta(0, "Draft", "d3"), at(3));
    state = applyAvalonChatEvent(state, { ...delta(5, "", "d3"), end: { messageId: null } }, at(3));
    expect(state.drafts).toEqual([]);
  });

  it("takes drafts and presence from a backlog, and drops a draft whose run ended", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, delta(0, "Hi"), at(1));
    state = applyAvalonChatEvent(
      state,
      {
        ...backlog([], 0),
        drafts: [
          { draftId: "d1", agentId: LEAD, text: "Hi there" },
          { draftId: "d2", agentId: LEAD, text: "Also" },
        ],
        presence: [thinking],
      },
      at(5),
    );
    expect(state.drafts.map((d) => [d.text, d.startedAt])).toEqual([
      ["Hi there", at(1)],
      ["Also", at(5)],
    ]);
    expect(state.presence).toEqual([thinking]);
    state = applyAvalonChatEvent(state, { _tag: "presence", agentId: LEAD, presence: null });
    expect(state).toMatchObject({ drafts: [], presence: [] });
  });
});

describe("extended compact inbox group expansion", () => {
  it("expands direct, agent-authored, and lastPreview compact rows preserving members, lastPreview, lastLine, and faces", () => {
    const since = Date.parse(at(0));
    const state = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      cursor: null,
      chats: [],
      waiting: [],
      groups: [
        {
          orgId: "org" as AvalonChatSummary["orgId"],
          personId: "owner" as AvalonWaitingItem["personId"],
          role: "owner",
          kind: "direct",
          agentId: "agent-finance" as AvalonAgentId,
          since,
          rows: [
            [
              "direct-1" as AvalonChatId,
              "mem-p-1" as AvalonChatMember["memberId"],
              null,
              0,
              60_000,
              400,
              2,
              "Approve **the** venue deposit",
              0,
              "mem-a-1" as AvalonChatMember["memberId"],
              false,
            ],
            [
              "direct-2" as AvalonChatId,
              "mem-p-2" as AvalonChatMember["memberId"],
              null,
              0,
              120_000,
              12,
              0,
              "Sounds good",
              null,
              "mem-a-2" as AvalonChatMember["memberId"],
            ],
          ],
        },
        {
          orgId: "org" as AvalonChatSummary["orgId"],
          personId: "owner" as AvalonWaitingItem["personId"],
          role: "owner",
          kind: "project_group",
          agentId: "agent-finance" as AvalonAgentId,
          leadAgentId: "agent-finance" as AvalonAgentId,
          since,
          rows: [
            [
              "group-1" as AvalonChatId,
              "mem-g-1" as AvalonChatMember["memberId"],
              "Launch",
              0,
              180_000,
              30,
              1,
              "Two invoices paid",
              0,
              null,
              true,
            ],
          ],
          principals: [
            { _tag: "agent", agentId: "agent-finance" as AvalonAgentId },
            { _tag: "person", personId: "owner" as AvalonWaitingItem["personId"] },
          ],
          faces: [[2, 0, 1]],
        },
      ],
    });

    expect(state.chats).toHaveLength(3);
    const direct1 = state.chats.find((c) => c.chatId === "direct-1");
    expect(direct1).toMatchObject({
      kind: "direct",
      title: null,
      lastSeq: 400,
      unread: 2,
      lastMessage: null,
      lastPreview: { gist: "Approve **the** venue deposit", brief: false },
      lastLine: { text: "Approve the venue deposit", agentId: "agent-finance" },
    });
    expect(direct1?.members).toHaveLength(2);
    expect(direct1?.members[0]?.principal).toEqual({ _tag: "person", personId: "owner" });
    expect(direct1?.members[1]).toMatchObject({
      memberId: "mem-a-1",
      role: "member",
      principal: { _tag: "agent", agentId: "agent-finance" },
    });

    const direct2 = state.chats.find((c) => c.chatId === "direct-2");
    expect(direct2?.lastPreview).toBeUndefined();
    expect(direct2?.lastLine).toEqual({ text: "Sounds good", personId: "owner" });
    expect(direct2?.members).toHaveLength(2);

    const group1 = state.chats.find((c) => c.chatId === "group-1");
    expect(group1).toMatchObject({
      kind: "project_group",
      title: "Launch",
      leadAgentId: "agent-finance",
      lastPreview: { gist: "Two invoices paid", brief: true },
      faces: {
        shown: [
          { _tag: "agent", agentId: "agent-finance" },
          { _tag: "person", personId: "owner" },
        ],
        count: 2,
      },
    });
    expect(group1?.lastLine?.agentId).toBe("agent-finance");
    expect(group1?.lastLine?.text).toContain("Two invoices paid");
    expect(avalonBadgeCount(state)).toBe(3);
  });
});

describe("avalonThreadStatus", () => {
  const zoya = { personId: "zoya" as never, name: "Zoya" };
  const asked = Date.parse(at(0));
  const stalledAt = at(30);
  const view = selectAvalonInboxView({
    chats: [
      chat("mine"),
      chat("hers"),
      chat("agent", { working: true }),
      chat("stalled-agent", { working: true, stalledSince: stalledAt }),
      chat("paused-agent", { working: false, stalledSince: stalledAt }),
      chat("quiet"),
    ],
    waiting: [waiting("w1", "mine"), waiting("w2", "hers", { waitsFor: zoya })],
  });
  const inputOf = (chatId: string, now: number) => {
    const row = view.rows.find((one) => one.chat.chatId === chatId)!;
    return {
      chat: row.chat,
      waitingCount: row.waitingCount,
      working: row.chat.working === true,
      waitsFor: view.waitsFor,
      now,
    };
  };
  const status = (chatId: string, now: number) => avalonThreadStatus(inputOf(chatId, now));
  const reason = (chatId: string, now: number) => avalonThreadStalledReason(inputOf(chatId, now));

  it("never guesses stalled for a working run without stalledSince, even in a quiet chat", () => {
    const twoHoursLater = asked + 2 * 60 * 60_000;
    expect(status("agent", asked + 50_000)).toBe("covered");
    expect(status("agent", twoHoursLater)).toBe("covered");
    expect(reason("agent", twoHoursLater)).toBeNull();
    expect(status("paused-agent", twoHoursLater)).toBe("quiet");
    expect(reason("paused-agent", twoHoursLater)).toBeNull();
  });

  it("says covered while someone else has it, stalled with a plain reason once stuck", () => {
    expect(status("mine", asked)).toBe("needsYou");
    expect(status("hers", asked + 60_000)).toBe("covered");
    expect(status("hers", asked + AVALON_WAITS_FOR_STALLED_MS)).toBe("stalled");
    expect(status("stalled-agent", Date.parse(stalledAt) + 3 * 60_000)).toBe("covered");
    expect(status("stalled-agent", Date.parse(stalledAt) + 35 * 60_000)).toBe("stalled");
    expect(status("quiet", asked + AVALON_WAITS_FOR_STALLED_MS)).toBe("quiet");

    const runNow = Date.parse(stalledAt) + 35 * 60_000;
    const runReason = reason("stalled-agent", runNow);
    expect(runReason).toEqual({ kind: "work", sinceMs: Date.parse(stalledAt) });
    expect(formatAvalonStalledReason(runReason!, runNow)).toBe("No progress for 35m");
    expect(formatAvalonStalledReason(runReason!, Date.parse(stalledAt) - 5_000)).toBe(
      "No progress for 1m",
    );

    const twoDaysLater = asked + 2 * AVALON_WAITS_FOR_STALLED_MS;
    const askReason = reason("hers", twoDaysLater);
    expect(askReason).toEqual({ kind: "waitsFor", who: "Zoya", sinceMs: asked });
    expect(formatAvalonStalledReason(askReason!, twoDaysLater)).toBe("Zoya hasn't answered for 2d");
    expect(avalonWaitsForStalledReason(view.waitsFor[0]!, asked + 60_000)).toBeNull();
    expect(avalonWaitsForStalledReason(view.waitsFor[0]!, twoDaysLater)).toEqual(askReason);
  });

  it("groups Needs you, then Waiting on others with stalled above covered", () => {
    const now = asked + AVALON_WAITS_FOR_STALLED_MS;
    const statuses = new Map([
      ["agent", status("agent", now)],
      ["stalled-agent", status("stalled-agent", now)],
      ["hers", status("hers", now)],
      ["mine", status("mine", now)],
      ["quiet", status("quiet", now)],
    ]);
    const groups = avalonThreadGroups([...statuses.keys()], (id) => statuses.get(id)!);
    expect(groups).toEqual({
      needsYou: ["mine"],
      waitingOnOthers: ["stalled-agent", "hers", "agent"],
      rest: ["quiet"],
    });
  });
});

describe("applyAvalonChatEvent edit and delete sync", () => {
  const baseMessage = (overrides: Partial<AvalonMessage> = {}): AvalonMessage => ({
    orgId: "org" as AvalonMessage["orgId"],
    chatId: "chat-1" as AvalonChatId,
    messageId: "m-1" as AvalonMessage["messageId"],
    seq: 1,
    changeSeq: 1,
    author: {
      _tag: "human",
      personId: "p-1" as never,
      memberId: "mem-1" as never,
    },
    authorRole: "owner",
    kind: "text",
    body: "Original text",
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: at(0),
    editedAt: null,
    ...overrides,
  });

  it("updates body/editedAt on live edit, tombstones on live delete, and ignores stale changeSeq", () => {
    let state = applyAvalonChatEvent(emptyAvalonChat, {
      _tag: "backlog",
      messages: [baseMessage()],
      widgets: [],
      lastSeq: 1,
      lastChangeSeq: 1,
    });
    state = applyAvalonChatEvent(state, {
      _tag: "message",
      message: baseMessage({ body: "Edited text", editedAt: at(2), changeSeq: 2 }),
    });
    expect(state.messages[0]?.body).toBe("Edited text");
    expect(state.messages[0]?.editedAt).toBe(at(2));

    // Stale replay with lower changeSeq must not overwrite the newer edit.
    const afterStale = applyAvalonChatEvent(state, {
      _tag: "message",
      message: baseMessage({ body: "Original text", editedAt: null, changeSeq: 1 }),
    });
    expect(afterStale.messages[0]?.body).toBe("Edited text");

    // Live delete replaces body with empty string and sets deleted status + deletedAt.
    const afterDelete = applyAvalonChatEvent(state, {
      _tag: "message",
      message: baseMessage({
        body: "",
        status: "deleted",
        editedAt: at(2),
        deletedAt: at(4),
        changeSeq: 3,
      }),
    });
    expect(afterDelete.messages[0]?.status).toBe("deleted");
    expect(afterDelete.messages[0]?.body).toBe("");
    expect(afterDelete.messages[0]?.deletedAt).toBe(at(4));
  });
});
