// oxlint-disable effecttsgo/global-date -- Fixtures build day starts relative to a fixed clock.
import {
  avalonPeopleChatTeamId,
  type AvalonChatId,
  type AvalonChatMember,
  type AvalonChatSummary,
  type AvalonMemberId,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonPresence,
  type AvalonWakeupId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonJumpWindow } from "./avalonChatJump.ts";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_FIXTURE_AGENT,
  AVALON_FIXTURE_CHAT_ID,
  AVALON_FIXTURE_OWNER,
  makeAvalonFixtureMessages,
} from "./avalonChatFixtures.ts";
import {
  AVALON_HISTORY_PAGE_SIZE,
  avalonSeqToMarkRead,
  type AvalonFeedViewer,
} from "./avalonChatFeed.ts";
import {
  avalonChatFeedFollow,
  avalonChatFeedRows,
  avalonChatFeedView,
  avalonChatReads,
  avalonChatScreen,
  avalonFeedOpening,
  avalonRecentCut,
  avalonRecentHidden,
  avalonRecentSince,
  avalonReadsEarlierAtTop,
  avalonRowHoldsPlace,
  AVALON_KEEP_READER_PLACE,
} from "./avalonChatScreen.ts";
import { initialAvalonFeedFollow, resolveAvalonFeedFollow } from "./avalonFeedFollow.ts";
import {
  applyAvalonChatEvent,
  applyAvalonChatHistory,
  emptyAvalonChat,
  trimAvalonChatForCache,
} from "./avalonInboxModel.ts";
import type { AvalonOutboxEntry } from "./avalonOutbox.ts";

const ORG = "fixture-org" as AvalonOrgId;
const AT = "2026-11-08T08:00:00.000Z";
const viewer: AvalonFeedViewer = {
  personId: AVALON_FIXTURE_OWNER,
  agentNames: new Map([[AVALON_FIXTURE_AGENT, "Chief of staff"]]),
};

const member = (
  principal: AvalonChatMember["principal"],
  role: AvalonChatMember["role"],
  memberId: string,
): AvalonChatMember => ({
  orgId: ORG,
  chatId: AVALON_FIXTURE_CHAT_ID,
  memberId: memberId as AvalonMemberId,
  principal,
  role,
  joinedAt: AT,
  leftAt: null,
  mutedUntil: null,
});
const chat = (fields: Partial<AvalonChatSummary> = {}): AvalonChatSummary => ({
  orgId: ORG,
  chatId: AVALON_FIXTURE_CHAT_ID,
  kind: "direct",
  title: null,
  teamId: null,
  lastSeq: 0,
  lastMessageAt: null,
  createdAt: AT,
  archivedAt: null,
  members: [
    member({ _tag: "person", personId: AVALON_FIXTURE_OWNER }, "owner", "member-owner"),
    member({ _tag: "agent", agentId: AVALON_FIXTURE_AGENT }, "member", "member-lead"),
  ],
  lastMessage: null,
  unread: 0,
  ...fields,
});
const groupChat = chat({
  chatId: "launch-group" as AvalonChatId,
  kind: "team_group",
  title: "Launch",
});
const leadsOf = (retired: boolean): AvalonLeadsListResult =>
  ({
    leads: [
      {
        agentId: AVALON_FIXTURE_AGENT,
        orgId: ORG,
        name: "Chief of staff",
        charter: "Keeps Rhea's week in order.",
        ...(retired ? { retired: { at: AT } } : {}),
      },
    ],
  }) as never;

const screen = (fields: Partial<Parameters<typeof avalonChatScreen>[0]> = {}) =>
  avalonChatScreen({
    chatId: AVALON_FIXTURE_CHAT_ID,
    viewer,
    chats: [chat(), groupChat],
    leads: null,
    group: null,
    canRestore: true,
    namesKnown: true,
    nowMs: Date.parse(AT),
    ...fields,
  });

describe("avalonChatReads", () => {
  it("reads a direct chat's leads, the full list where the viewer may restore, and a group's members", () => {
    const chats = [chat(), groupChat];
    expect(avalonChatReads({ chatId: AVALON_FIXTURE_CHAT_ID, chats, canRestore: true })).toEqual({
      orgId: ORG,
      leads: "agents",
      group: false,
    });
    expect(
      avalonChatReads({ chatId: AVALON_FIXTURE_CHAT_ID, chats, canRestore: false }).leads,
    ).toBe("leads");
    expect(avalonChatReads({ chatId: groupChat.chatId, chats, canRestore: true })).toEqual({
      orgId: ORG,
      leads: null,
      group: true,
    });
    // Before the inbox is read, nothing else is.
    expect(
      avalonChatReads({ chatId: AVALON_FIXTURE_CHAT_ID, chats: null, canRestore: true }),
    ).toEqual({
      orgId: null,
      leads: null,
      group: false,
    });
  });
});

describe("avalonChatScreen", () => {
  it("finds the chat and the viewer's own lead", () => {
    const view = screen({ leads: leadsOf(false) });
    expect(view.summary?.chatId).toBe(AVALON_FIXTURE_CHAT_ID);
    expect(view.ownedAgentId).toBe(AVALON_FIXTURE_AGENT);
    expect(view.lead?.name).toBe("Chief of staff");
    expect(view.title).toBe("Chief of staff");
    expect([view.retired, view.readOnly, view.activeAgents]).toEqual([null, false, 1]);
  });

  it("offers Restore on a retired lead only to a viewer who may restore", () => {
    expect(screen({ leads: leadsOf(true) }).retired).toMatchObject({
      name: "Chief of staff",
      restorable: { agentId: AVALON_FIXTURE_AGENT },
    });
    expect(screen({ leads: leadsOf(true), canRestore: false }).retired).toEqual({
      name: "Chief of staff",
      restorable: null,
    });
  });

  it("reads a chat with a teammate whose access was removed, until they are back", () => {
    const arjun = "arjun" as AvalonPersonId;
    const them = member({ _tag: "person", personId: arjun }, "member", "member-arjun");
    const pair = (leftAt: string | null) =>
      chat({
        kind: "team_group",
        teamId: avalonPeopleChatTeamId(AVALON_FIXTURE_OWNER, arjun),
        members: [
          member({ _tag: "person", personId: AVALON_FIXTURE_OWNER }, "member", "member-owner"),
          { ...them, leftAt },
        ],
      });
    const gone = screen({ chats: [pair(AT)] });
    expect([gone.pairWith, gone.pairGone, gone.readOnly]).toEqual([arjun, true, true]);
    // Their face stays in the header, as it was before they left.
    expect(gone.avatar).toEqual({ kind: "person", seed: `person:${arjun}` });
    const back = screen({ chats: [pair(null)] });
    expect([back.pairGone, back.readOnly]).toEqual([false, false]);
    expect(back.avatar).toEqual(gone.avatar);
  });

  it("holds an untitled direct chat's name until the host says who the viewer is", () => {
    expect(screen({ namesKnown: false }).title).toBeNull();
    expect(screen({ chats: null }).title).toBe("Chat");
  });
});

const messages = makeAvalonFixtureMessages(4);
const ownBody = (message: AvalonMessage) => message.body;
const pendingEntry = (
  clientMessageId: string,
  sent: AvalonMessage | null = null,
): AvalonOutboxEntry => ({
  environmentId: "env" as EnvironmentId,
  chatId: AVALON_FIXTURE_CHAT_ID,
  clientMessageId,
  body: "Invented follow-up",
  createdAt: AT,
  error: null,
  state: sent === null ? "waiting" : "sent",
  sent,
});
const feedInput = (
  fields: Partial<Parameters<typeof avalonChatFeedView>[0]> = {},
): Parameters<typeof avalonChatFeedView>[0] => ({
  chatId: AVALON_FIXTURE_CHAT_ID,
  live: { ...emptyAvalonChat, messages },
  earlier: emptyAvalonChat,
  exhausted: true,
  outbox: [],
  viewer,
  dayStart: new Date(Date.parse("2026-11-08T00:00:00.000Z")),
  direct: true,
  formatTime: (iso) => iso.slice(11, 16),
  follow: initialAvalonFeedFollow(4),
  landOn: null,
  caughtUp: true,
  ownsLead: true,
  agentName: "Chief of staff",
  retired: false,
  readOnly: false,
  ...fields,
});
const feed = (fields: Partial<Parameters<typeof avalonChatFeedView>[0]> = {}) =>
  avalonChatFeedView(feedInput(fields));
const keys = (view: ReturnType<typeof feed>) => view.rows.map((row) => row.key);

describe("avalonChatFeedView", () => {
  it("puts unsent messages after the feed, and lets the outbox forget what the stream carries", () => {
    const shown = keys(feed());
    const view = feed({
      outbox: [pendingEntry("c-1"), pendingEntry("c-2")],
    });
    expect(keys(view)).toEqual([...shown, "pending:c-1", "pending:c-2"]);
    // The first follows an agent reply, so it starts a run; the second continues it.
    expect(view.rows.slice(-2).map((row) => row.type === "pending" && row.continues)).toEqual([
      false,
      true,
    ]);
    const echoed = { ...messages[0]!, clientMessageId: "c-1" } as AvalonMessage;
    const carried = feed({
      live: { ...emptyAvalonChat, messages: [echoed, ...messages.slice(1)] },
      outbox: [pendingEntry("c-1")],
    });
    expect(carried.echoed).toEqual(["c-1"]);
    expect(carried.pending).toEqual([]);
  });

  it("shows an acked send as a message until the stream carries it", () => {
    const sent = { ...messages[2]!, messageId: "sent-5", seq: 5, body: "Invented acked" };
    const view = feed({ outbox: [pendingEntry("c-3", sent as AvalonMessage)] });
    expect(view.pending).toEqual([]);
    expect(view.messages.map(ownBody).at(-1)).toBe("Invented acked");
    expect(view.latestSeq).toBe(5);
  });

  const wakeupId = "pickup-turn" as AvalonWakeupId;
  const otherWakeupId = "other-turn" as AvalonWakeupId;
  const presence: AvalonPresence = {
    agentId: AVALON_FIXTURE_AGENT,
    wakeupId,
    state: "working",
    label: null,
    startedAt: AT,
    since: AT,
  };
  const prior = messages[0]!;
  const ask = (seq: number): AvalonMessage => ({
    ...messages[1]!,
    seq,
    messageId: `pickup-card-${seq}` as AvalonMessage["messageId"],
    widgetId: `choice:pickup-card-${seq}` as AvalonWidgetId,
    body: "",
    sourceWakeupId: wakeupId,
    ordinaryTurnAsk: true,
  });
  const first = ask(2);
  const second = ask(3);
  const words: AvalonMessage = {
    ...messages[1]!,
    seq: 4,
    body: "Rhea, Tidewater Freight can collect on either day.",
    sourceWakeupId: wakeupId,
  };
  const append = (
    state: typeof emptyAvalonChat,
    ...events: ReadonlyArray<Parameters<typeof applyAvalonChatEvent>[1]>
  ) => events.reduce((held, event) => applyAvalonChatEvent(held, event, AT), state);
  const working = append(
    { ...emptyAvalonChat, messages: [prior] },
    { _tag: "presence", agentId: presence.agentId, presence },
    { _tag: "message", message: first },
  );
  const ended = { _tag: "presence", agentId: presence.agentId, presence: null } as const;
  const order = (view: ReturnType<typeof feed>) =>
    view.feedRows.flatMap((row) => (row.type === "message" ? [row.message.messageId] : []));

  it.each([
    ["card first", working, [prior.messageId]],
    [
      "first posted words and two cards",
      append(working, { _tag: "message", message: second }, { _tag: "message", message: words }),
      [prior.messageId, words.messageId, first.messageId, second.messageId],
    ],
    [
      "interleaved messages do not split two cards away from their reply",
      append(
        working,
        {
          _tag: "message",
          message: { ...prior, messageId: "extra" as AvalonMessage["messageId"], seq: 3 },
        },
        { _tag: "message", message: ask(4) },
        { _tag: "message", message: { ...words, seq: 5 } },
      ),
      [prior.messageId, "extra", words.messageId, first.messageId, ask(4).messageId],
    ],
    [
      "wordless end with two cards",
      append(working, { _tag: "message", message: second }, ended),
      [prior.messageId, first.messageId, second.messageId],
    ],
    [
      "Stop clears presence without posting held words",
      append(
        working,
        {
          _tag: "draft",
          draftId: "discarded",
          agentId: presence.agentId,
          sourceWakeupId: wakeupId,
          offset: 0,
          text: "Half the answer",
        },
        ended,
      ),
      [prior.messageId, first.messageId],
    ],
    [
      "presence moves to another wake-up",
      append(working, { ...ended, presence: { ...presence, wakeupId: otherWakeupId } }),
      [prior.messageId, first.messageId],
    ],
    [
      "joined row fills in place",
      append(working, { _tag: "message", message: { ...first, body: words.body } }),
      [prior.messageId, first.messageId],
    ],
    [
      "an older host, Confirm or run control never waits",
      { ...working, messages: [prior, { ...first, ordinaryTurnAsk: undefined }] },
      [prior.messageId, first.messageId],
    ],
    [
      "false opts out",
      { ...working, messages: [prior, { ...first, ordinaryTurnAsk: false }] },
      [prior.messageId, first.messageId],
    ],
    ["no known running turn", { ...working, presence: [] }, [prior.messageId, first.messageId]],
  ] as const)("%s", (_label, live, expected) => {
    expect(order(feed({ live }))).toEqual(expected);
  });

  it("keeps an ask hidden through cache reload, a fresh backlog, a checkpoint and a reset", () => {
    const cached = trimAvalonChatForCache({ ...working, contiguousSeq: first.seq });
    expect([order(feed({ live: cached, caughtUp: false })), cached.contiguousSeq]).toEqual([
      [prior.messageId],
      prior.seq,
    ]);
    const backlog = {
      _tag: "backlog",
      lastSeq: first.seq,
      messages: [first],
      widgets: [],
      presence: [presence],
    } as const;
    const reloaded = append(cached, backlog);
    expect(order(feed({ live: reloaded }))).toEqual([prior.messageId]);
    const checkpointed = append(reloaded, {
      _tag: "backlog",
      lastSeq: first.seq,
      messages: [],
      widgets: [],
    });
    expect(order(feed({ live: checkpointed }))).toEqual([prior.messageId]);
    const reset = append(emptyAvalonChat, {
      _tag: "reset",
      lastSeq: first.seq,
      presence: [presence],
    });
    const page = applyAvalonChatHistory(reset, {
      messages: [prior, first],
      widgets: [],
      hasMore: false,
    });
    expect(order(feed({ live: page }))).toEqual([prior.messageId]);
    const reconnected = append(reloaded, { ...backlog, presence: [] });
    expect(order(feed({ live: reconnected }))).toEqual([prior.messageId, first.messageId]);
  });

  it("does not mark or seek past a held deep-link target, even when other rows have arrived", () => {
    const priorSeq = prior.seq + 10;
    const later = { ...words, seq: words.seq + 10, sourceWakeupId: otherWakeupId };
    const live = append(
      {
        ...working,
        messages: working.messages.map((message) => ({ ...message, seq: message.seq + 10 })),
      },
      { _tag: "message", message: later },
    );
    const follow = resolveAvalonFeedFollow(initialAvalonFeedFollow(priorSeq), {
      type: "navigated",
      seq: priorSeq,
    });
    const target = { exhausted: false, landOn: first.messageId, follow };
    const pending = feed({ ...target, live });
    const mark = (view: ReturnType<typeof feed>) =>
      avalonSeqToMarkRead({
        seesEnd: true,
        latestSeq: view.latestSeq,
        attemptedSeq: priorSeq,
        unread: 2,
      });
    expect(pending.earlierPage).not.toBeNull();
    expect(pending).toMatchObject({ unseen: 1, landPage: null, openRow: null });
    expect(mark(pending)).toBeNull();
    const released = feed({ ...target, live: append(live, ended) });
    expect(released).toMatchObject({ unseen: 2, openRow: { kind: "land", key: first.messageId } });
    expect(mark(released)).toBe(later.seq);
  });

  it("keeps the last copy of a notice the host repeated", () => {
    const notice = (seq: number) =>
      ({
        ...messages[1]!,
        messageId: `notice-${seq}`,
        seq,
        kind: "system",
        author: { _tag: "system" },
        body: "Invented: the lead could not reply.",
      }) as AvalonMessage;
    const view = feed({
      live: { ...emptyAvalonChat, messages: [...messages, notice(5), notice(6)] },
    });
    expect(view.rows.filter((row) => row.type === "system")).toHaveLength(1);
    expect(view.feedRows.filter((row) => row.type === "system")).toHaveLength(2);
  });

  it("keeps computer events out of chats, whether active, closed or still loading", () => {
    const noAgent = {
      ...messages[1]!,
      messageId: `${STORED_ID.noLead}fixture-org:since:0`,
      seq: 5,
      kind: "system",
      author: { _tag: "system" },
      body: "No agent is running\n\nNobody is watching for you right now.",
    } as AvalonMessage;
    const live = { ...emptyAvalonChat, messages: [...messages, noAgent] };
    const noticeShown = (inbox: Pick<Parameters<typeof avalonChatFeedView>[0], "waiting">) =>
      feed({ live, ...inbox }).rows.some((row) => row.key === noAgent.messageId);
    expect(noticeShown({})).toBe(false);
    expect(noticeShown({ waiting: null })).toBe(false);
    expect(noticeShown({ waiting: [{ messageId: noAgent.messageId }] })).toBe(false);
    expect(noticeShown({ waiting: [] })).toBe(false);
    // A newer notice open in another chat leaves this closed one, and its button, hidden.
    const newer = { orgId: "fixture-org", messageId: `${STORED_ID.noLead}fixture-org:since:9` };
    expect(noticeShown({ waiting: [newer] } as never)).toBe(false);
  });

  it("finds the row a notification opened on, once it has loaded", () => {
    expect(feed({ landOn: "fixture-3" }).landIndex).toBe(
      keys(feed()).findIndex((key) => key.includes("fixture-3")),
    );
    expect(feed({ landOn: "fixture-3" }).landIndex).toBeGreaterThan(-1);
    expect(feed({ landOn: "fixture-99" }).landIndex).toBe(-1);
    // Older than what has loaded: the chat reads back to it instead of opening at the end.
    const later = {
      ...emptyAvalonChat,
      messages: messages.map((m) => ({ ...m, seq: m.seq + 50 })),
    };
    expect(feed({ live: later, exhausted: false, landOn: "fixture-99" }).landPage).toEqual({
      chatId: AVALON_FIXTURE_CHAT_ID,
      beforeSeq: messages[0]!.seq + 50,
      aroundMessageId: "fixture-99",
      limit: AVALON_HISTORY_PAGE_SIZE,
    });
    expect(feed({ live: later, exhausted: false, landOn: "fixture-3" }).landPage).toBeNull();
    expect(feed({ live: later, exhausted: true, landOn: "fixture-99" }).landPage).toBeNull();
    expect(feed({ live: later, exhausted: false }).landPage).toBeNull();
    // A message that is gone: said once the chat's start is reached, never just because a page count was reached.
    const gone = { live: later, exhausted: false, landOn: "fixture-99" };
    expect(feed(gone).landMissing).toBe(false);
    expect(feed({ ...gone, exhausted: true }).landMissing).toBe(true);
    const read = Array.from({ length: 1_000 }, (_, at) => ({
      ...messages[0]!,
      messageId: `earlier-${at}` as AvalonMessage["messageId"],
      seq: at + 100,
    }));
    const far = {
      ...emptyAvalonChat,
      messages: messages.map((m) => ({ ...m, seq: m.seq + 5_000 })),
    };
    const searched = feed({ ...gone, live: far, earlier: { ...emptyAvalonChat, messages: read } });
    expect(searched.landPage?.aroundMessageId).toBe("fixture-99");
    expect(searched.landMissing).toBe(false);
    expect(searched.earlierPage).not.toBeNull();
    const jump = { target: searched.landPage!.aroundMessageId, beforeSeq: 4951 };
    const jumped = [
      { ...messages[0]!, seq: 25 },
      { ...messages[1]!, seq: 50, messageId: jump.target },
    ];
    const live = { ...far, messages: far.messages.map((m, i) => ({ ...m, seq: 4951 + i })) };
    const window = avalonJumpWindow(emptyAvalonChat, {
      messages: jumped,
      widgets: [],
      hasMore: true,
      jump,
    });
    const earlier = { ...emptyAvalonChat, ...window, messages: jumped };
    const landed = feed({ ...gone, live, earlier });
    expect(landed.landIndex).toBeGreaterThanOrEqual(0);
    expect(landed.earlierPage?.beforeSeq).toBe(25);
    expect(landed.landPage).toBeNull();
    const first = { ...messages[2]!, seq: 1 };
    const atStart = {
      ...earlier,
      ...avalonJumpWindow(earlier, { messages: [first], widgets: [], hasMore: false }),
      messages: [first, ...jumped],
    };
    expect(feed({ ...gone, live, earlier: atStart, exhausted: true }).earlierPage).toBeNull();
    expect(
      feed({ ...gone, live, earlier: atStart, exhausted: true, landOn: "fixture-2500" }).landPage
        ?.beforeSeq,
    ).toBe(4951);
    const missing = avalonJumpWindow(emptyAvalonChat, {
      messages: [],
      widgets: [],
      hasMore: true,
      jump,
    });
    const unavailable = feed({ ...gone, live, earlier: { ...emptyAvalonChat, ...missing } });
    expect(unavailable.landMissing).toBe(true);
    expect(unavailable.landPage).toBeNull();
    expect(unavailable.earlierPage?.beforeSeq).toBe(4951);
  });

  it("draws the New line before the first unanswered row and opens on it unless a message was asked for", () => {
    const shown = keys(feed());
    // After the mark at 2: message 3 is the owner's own, 4 is the lead's.
    const at = shown.findIndex((key) => key.includes("fixture-4"));
    const newLine = { chatId: AVALON_FIXTURE_CHAT_ID, mark: 2, upTo: 4 };
    const view = feed({ newLine });
    expect(keys(view)).toEqual([...shown.slice(0, at), "new-line", ...shown.slice(at)]);
    expect(view.rows[at]).toMatchObject({ type: "day", label: "New" });
    expect(view.openRow).toEqual({
      kind: "new-line",
      key: "new-line",
      index: at,
      viewPosition: 0.08,
    });
    expect(keys(feed())).not.toContain("new-line");
    expect(feed().openRow).toBeNull();
    // An explicit target wins over the New line, including while paging back to load it.
    const landed = feed({ newLine, landOn: "fixture-2" });
    expect(landed.openRow).toEqual({
      kind: "land",
      key: "fixture-2",
      index: landed.landIndex,
      viewPosition: 0.3,
    });
    expect(feed({ newLine, landOn: "fixture-99" }).openRow).toBeNull();
  });

  it("holds avalonFeedOpening until an explicit target or New divider lands, and clears on undrawn, missing, or failed seeks", () => {
    const newRow = { kind: "new-line" as const, key: "new-line", index: 1, viewPosition: 0.08 };
    const landRow = { kind: "land" as const, key: "fixture-2", index: 1, viewPosition: 0.3 };

    expect(
      avalonFeedOpening(
        { landPending: false, openRow: null },
        { landOn: null, landed: null, pageFailed: false },
      ),
    ).toBe(false);

    // Paging back for a target holds opening until loaded, failed, or missing.
    expect(
      avalonFeedOpening(
        { landPending: true, openRow: null },
        { landOn: "fixture-2", landed: null, pageFailed: false },
      ),
    ).toBe(true);
    expect(
      avalonFeedOpening(
        { landPending: true, openRow: null },
        { landOn: "fixture-2", landed: null, pageFailed: true },
      ),
    ).toBe(false);

    // Undrawn target already in messages (landPending: false, openRow: null) does not hold opening.
    const undrawn = {
      ...messages[0]!,
      messageId: "undrawn-action" as AvalonMessage["messageId"],
      seq: 5,
      kind: "widget_action" as const,
    };
    const undrawnView = feed({
      live: { ...emptyAvalonChat, messages: [...messages, undrawn] },
      landOn: "undrawn-action",
    });
    expect(undrawnView.landPending).toBe(false);
    expect(undrawnView.openRow).toBeNull();
    expect(
      avalonFeedOpening(undrawnView, { landOn: "undrawn-action", landed: null, pageFailed: false }),
    ).toBe(false);

    // Loaded target and New divider hold opening until arrived; New never overrides an explicit target.
    expect(
      avalonFeedOpening(
        { landPending: false, openRow: landRow },
        { landOn: "fixture-2", landed: null, pageFailed: false },
      ),
    ).toBe(true);
    expect(
      avalonFeedOpening(
        { landPending: false, openRow: landRow },
        { landOn: "fixture-2", landed: "fixture-2", pageFailed: false },
      ),
    ).toBe(false);
    expect(
      avalonFeedOpening(
        { landPending: false, openRow: newRow },
        { landOn: null, landed: null, pageFailed: false },
      ),
    ).toBe(true);
    expect(
      avalonFeedOpening(
        { landPending: false, openRow: newRow },
        { landOn: null, landed: "new-line", pageFailed: false },
      ),
    ).toBe(false);
    expect(
      avalonFeedOpening(
        { landPending: false, openRow: newRow },
        { landOn: null, landed: "fixture-2", pageFailed: false },
      ),
    ).toBe(false);
  });

  it("follows the end until the reader scrolls away, then counts what they have not seen", () => {
    expect([feed().followsEnd, feed().unseen]).toEqual([true, 0]);
    const away = resolveAvalonFeedFollow(initialAvalonFeedFollow(2), { type: "navigated", seq: 2 });
    const view = feed({ follow: away });
    expect(view.followsEnd).toBe(false);
    // Messages 3 and 4: one from the lead, one the owner wrote, which they have seen.
    expect(view.unseen).toBe(1);
    // Read apart from the rows, so scrolling leaves the rows as they were.
    const { follow: _follow, ...rowsInput } = feedInput({ follow: away });
    const rows = avalonChatFeedRows(rowsInput);
    expect(avalonChatFeedFollow(rows.messages, away, viewer.personId)).toEqual({
      followsEnd: false,
      unseen: 1,
    });
    expect(rows.rows).toEqual(view.rows);
  });

  it("clears a turn's progress update once its reply is in, as the host's setting says", () => {
    const turn = "0b7e4d1a-2c3f-4a5b-8d9e-1f2a3b4c5d6e" as AvalonWakeupId;
    const held = messages.map((message) =>
      message.seq === 2
        ? { ...message, sourceWakeupId: turn, progress: true as const }
        : message.seq === 4
          ? { ...message, sourceWakeupId: turn }
          : message,
    );
    const shown = (clearUpdates: boolean) =>
      keys(feed({ live: { ...emptyAvalonChat, messages: held, clearUpdates } }));
    expect(shown(false)).toContain("fixture-2");
    expect(shown(true)).not.toContain("fixture-2");
    expect(shown(true)).toContain("fixture-4");
  });

  it("says where the composer stands", () => {
    expect(feed().composer).toBe("open");
    expect(feed({ readOnly: true }).composer).toBe("read-only");
    expect(feed({ retired: true, readOnly: true }).composer).toBe("retired");
  });

  it("calls a chat empty only when no history is still to come", () => {
    const none = { ...emptyAvalonChat, messages: [] };
    expect(feed({ live: none }).empty).toBe(true);
    expect(feed({ live: { ...none, needsHistoryReload: true } }).empty).toBe(false);
    // An empty chat with the viewer's own lead greets them, unless the lead is retired.
    expect(feed({ live: none }).showIntro).toBe(true);
    expect(feed({ live: none, retired: true }).showIntro).toBe(false);
  });
});

describe("a chat's first view: today and yesterday", () => {
  // Local days, so the cut follows the reader's own midnight.
  const today = new Date(2026, 10, 23);
  const at = (daysAgo: number, hour: number) =>
    new Date(2026, 10, 23 - daysAgo, hour).toISOString();
  const exactly = (createdAts: ReadonlyArray<string>) =>
    makeAvalonFixtureMessages(createdAts.length).map((message, index) => ({
      ...message,
      createdAt: createdAts[index]!,
    }));
  /** The last of `createdAts` was a busy hour: too much said to show the whole chat at once. */
  const dated = (createdAts: ReadonlyArray<string>, after: ReadonlyArray<string> = []) =>
    exactly([...createdAts, ...Array(19).fill(createdAts.at(-1)!), ...after]);
  const since = avalonRecentSince(today);

  it("shows today's and yesterday's messages, with the rest waiting behind Load earlier activity", () => {
    const week = dated([at(4, 9), at(3, 9), at(2, 23), at(1, 0), at(1, 18), at(0, 8)]);
    const view = feed({ live: { ...emptyAvalonChat, messages: week }, recentSince: since });
    expect(view.hiddenEarlier).toBe(3);
    const shown = view.rows.flatMap((row) => (row.type === "message" ? [row.message.seq] : []));
    expect(shown).toEqual(week.slice(3).map((message) => message.seq));
    // The chat's start isn't on screen, so its introduction waits too.
    expect(view.showIntro).toBe(false);
    // Asked for, everything held shows.
    expect(
      feed({ live: { ...emptyAvalonChat, messages: week }, recentSince: null }).hiddenEarlier,
    ).toBe(0);
  });

  it("opens a quiet chat on its last day rather than empty", () => {
    const quiet = dated([at(9, 9), at(5, 9), at(5, 15)]);
    expect(avalonRecentHidden(quiet, since, null)).toBe(1);
  });

  it("shows all of a chat too short to fill a screen, also as it grows past that", () => {
    const short = exactly([at(9, 9), at(5, 9), ...Array(18).fill(at(0, 8))]);
    const opened = avalonRecentCut(null, today, short)!;
    const grown = exactly([at(9, 9), at(5, 9), ...Array(30).fill(at(0, 8))]);
    expect(avalonRecentHidden(short, opened.since, null, opened.upTo)).toBe(0);
    expect(avalonRecentHidden(grown, opened.since, null, opened.upTo)).toBe(0);
  });

  it("never hides the first unread message, however old", () => {
    const week = dated([at(4, 9), at(3, 9), at(2, 9), at(0, 8)]);
    expect(avalonRecentHidden(week, since, null)).toBe(3);
    expect(avalonRecentHidden(week, since, week[1]!.seq)).toBe(1);
  });

  it("keeps a quiet chat's last day on screen when a message arrives today", () => {
    const quiet = dated([at(9, 9), at(5, 9), at(5, 15)]);
    const opened = avalonRecentCut(null, today, quiet);
    const replied = dated([at(9, 9), at(5, 9), at(5, 15)], [at(0, 10)]);
    const view = feed({
      live: { ...emptyAvalonChat, messages: replied },
      recentSince: opened!.since,
      recentUpTo: opened!.upTo,
    });
    expect(view.hiddenEarlier).toBe(1);
    // Without the cut held at open, the reply would hide the day the reader was answering.
    expect(avalonRecentHidden(replied, opened!.since, null)).toBe(3);
  });

  it("keeps the same messages on screen when midnight passes while the chat is open", () => {
    const week = dated([at(4, 9), at(3, 9), at(1, 9), at(0, 8)]);
    const opened = avalonRecentCut(null, today, week);
    const tomorrow = new Date(2026, 10, 24);
    expect(avalonRecentCut(opened, tomorrow, week)).toBe(opened);
    const before = feed({
      live: { ...emptyAvalonChat, messages: week },
      recentSince: opened!.since,
      recentUpTo: opened!.upTo,
    }).hiddenEarlier;
    expect(before).toBe(2);
    const held = avalonRecentCut(opened, tomorrow, week)!;
    expect(avalonRecentHidden(week, held.since, null, held.upTo)).toBe(before);
    // Cut afresh from tomorrow, yesterday's message would vanish mid-read.
    expect(avalonRecentHidden(week, avalonRecentSince(tomorrow), null)).toBe(3);
  });

  it("takes the cut only once the chat holds messages", () => {
    expect(avalonRecentCut(null, today, [])).toBeNull();
  });

  it("shows everything held when the chat opens on a message, so paging back can reach it", () => {
    const week = dated([at(4, 9), at(3, 9), at(0, 8)]);
    const view = feed({
      live: { ...emptyAvalonChat, messages: week },
      recentSince: since,
      landOn: week[0]!.messageId,
    });
    expect(view.hiddenEarlier).toBe(0);
  });
});

describe("the reader's place while an earlier page lands", () => {
  it("is held by a message, never by a day's divider that moves to the new page's top", () => {
    expect(avalonRowHoldsPlace({ type: "day", key: "day:2026-12-11", label: "Today" })).toBe(false);
    expect(avalonRowHoldsPlace({ type: "message" } as never)).toBe(true);
    expect(avalonRowHoldsPlace({ type: "system" } as never)).toBe(true);
  });
});

describe("reading up to the top of a chat", () => {
  it("keeps the reader's place by its messages on web and phone alike", () => {
    expect(AVALON_KEEP_READER_PLACE).toEqual({
      data: true,
      size: true,
      shouldRestorePosition: avalonRowHoldsPlace,
    });
  });

  it("brings the earlier page only once the reader has scrolled, with nothing held back", () => {
    const at = { following: false, hiddenEarlier: 0, pageFailed: false };
    expect(avalonReadsEarlierAtTop(at)).toBe(true);
    expect(avalonReadsEarlierAtTop({ ...at, following: true })).toBe(false);
    expect(avalonReadsEarlierAtTop({ ...at, hiddenEarlier: 3 })).toBe(false);
    expect(avalonReadsEarlierAtTop({ ...at, pageFailed: true })).toBe(false);
  });
});
