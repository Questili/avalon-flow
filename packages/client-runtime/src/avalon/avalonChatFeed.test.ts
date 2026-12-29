// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import type {
  EnvironmentId,
  AvalonMessage,
  AvalonPersonId,
  AvalonPresence,
  AvalonWidget,
} from "@t3tools/contracts";
import {
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
  AvalonChatError,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWakeupId,
  AvalonWidgetId,
  avalonCodeSpan,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { avalonEvenTables } from "./avalonEvenTables.ts";
import { avalonDatesAsRead } from "./avalonReadDates.ts";

import {
  AVALON_FIXTURE_AGENT,
  AVALON_FIXTURE_CHAT_ID,
  AVALON_FIXTURE_OWNER,
  AVALON_FIXTURE_QA,
  makeAvalonFixtureMessages,
  readAvalonFixtureHistory,
} from "./avalonChatFixtures.ts";
import {
  buildAvalonFeedRows,
  initialAvalonPaging,
  AVALON_HISTORY_PAGE_SIZE,
  avalonActivePaging,
  avalonCanModifyOwnMessage,
  avalonChatScreenState,
  avalonChatStatusLine,
  avalonDayLabel,
  avalonBodyMarkdown,
  avalonDocMarkdown,
  avalonEmptyChat,
  avalonImageSource,
  avalonImageText,
  avalonLinkToOpen,
  avalonEarlierPage,
  avalonFoldedWords,
  avalonMessageLabel,
  avalonMessageLinks,
  avalonNoteParts,
  avalonMarkReadRearms,
  avalonRowSeq,
  avalonSeqToMarkRead,
  avalonNewLineSeq,
  avalonNextNewLineHold,
  avalonOwnReadSeq,
  avalonUnseenCount,
  latestAvalonSeq,
  mergeAvalonFeed,
  type AvalonFeedRow,
  type AvalonFeedViewer,
  avalonBlocksOnOwnLines,
} from "./avalonChatFeed.ts";
import { avalonMessageCopyText } from "./avalonMessageText.ts";
import { avalonChatFeedRows } from "./avalonChatScreen.ts";
import type { AvalonHost } from "./avalonHost.ts";
import {
  AVALON_SLOW_START_AFTER_MS,
  avalonPresenceLine,
  avalonPresenceNeedsClock,
} from "./avalonLive.ts";
import { avalonReplyButtons } from "./avalonReplyButtons.ts";
import { avalonSentences } from "./avalonScreenState.ts";
import {
  applyAvalonChatEvent,
  applyAvalonChatHistory,
  emptyAvalonChat,
  type AvalonChatState,
} from "./avalonInboxModel.ts";

const all = makeAvalonFixtureMessages(500);
const viewer: AvalonFeedViewer = {
  personId: AVALON_FIXTURE_OWNER,
  agentNames: new Map([[AVALON_FIXTURE_AGENT, "Tech lead"]]),
};
const feed = (messages: ReadonlyArray<AvalonMessage>): AvalonChatState => ({
  ...emptyAvalonChat,
  messages,
});
const ownMessage = (seq: number) => all.find((m) => m.seq === seq && m.author._tag === "human")!;
const agentMessage = (seq: number, overrides: Partial<AvalonMessage> = {}) =>
  ({ ...all[1]!, messageId: `m${seq}`, seq, ...overrides }) as AvalonMessage;

describe("paging", () => {
  it("loads earlier pages of 50 until the first message, keeping every seq once", () => {
    const live = feed(all.slice(-AVALON_HISTORY_PAGE_SIZE));
    let earlier = emptyAvalonChat;
    let exhausted = false;
    const pageSizes: number[] = [];
    for (;;) {
      const merged = mergeAvalonFeed(live, earlier);
      const request = avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, merged.messages, exhausted, 0);
      if (request === null) break;
      expect(request.beforeSeq).toBe(merged.messages[0]!.seq);
      const page = readAvalonFixtureHistory(all, request);
      pageSizes.push(page.messages.length);
      earlier = applyAvalonChatHistory(earlier, page);
      exhausted = !page.hasMore;
    }
    expect(pageSizes).toEqual(Array.from({ length: 9 }, () => 50));
    expect(mergeAvalonFeed(live, earlier).messages.map((m) => m.seq)).toEqual(
      all.map((m) => m.seq),
    );
  });

  it("stops when the server says there is nothing older, even above seq 1", () => {
    expect(avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, all.slice(10), true, 0)).toBeNull();
    expect(avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, [], false, 0)).toBeNull();
    // Seqs keep counting through a clear, so the first message after one is the oldest there is.
    expect(avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, all.slice(10), false, 10)).toBeNull();
    expect(avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, all.slice(11), false, 10)?.beforeSeq).toBe(
      all[11]!.seq,
    );
  });

  it("prefers the stream's copy of a message an earlier page also holds", () => {
    const edited = { ...all[449]!, body: "edited live" };
    const merged = mergeAvalonFeed(feed([edited, ...all.slice(450)]), feed(all.slice(400, 450)));
    expect(merged.messages.find((m) => m.seq === 450)?.body).toBe("edited live");
    expect(merged.messages).toHaveLength(100);
  });

  it("drops earlier pages once a reset replaces the stream's feed, so no hole opens", () => {
    const live = feed(all.slice(-AVALON_HISTORY_PAGE_SIZE));
    const page = readAvalonFixtureHistory(
      all,
      avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, live.messages, false, 0)!,
    );
    const paging = {
      ...initialAvalonPaging,
      earlier: applyAvalonChatHistory(emptyAvalonChat, page),
      anchorSeq: live.messages[0]!.seq,
    };
    expect(avalonActivePaging(paging, live)).toBe(paging);
    // The stream reaching further back keeps them.
    expect(avalonActivePaging(paging, feed(all.slice(-60)))).toBe(paging);
    // Reset: the stream emptied its feed and waits for the latest page.
    expect(avalonActivePaging(paging, { ...emptyAvalonChat, needsHistoryReload: true })).toBe(
      initialAvalonPaging,
    );
    // The reloaded latest page starts past where the earlier pages were read.
    const reloaded = feed(all.slice(-10));
    expect(avalonActivePaging(paging, reloaded)).toBe(initialAvalonPaging);
    expect(avalonEarlierPage(AVALON_FIXTURE_CHAT_ID, reloaded.messages, false, 0)?.beforeSeq).toBe(
      491,
    );
  });
});

// The stream merge keeps the highest revision too: `avalonInboxModel.test.ts`.
describe("in-place widget updates", () => {
  const atRevision = (revision: number, status: string) =>
    ({
      widgetId: "w1",
      messageId: "m1",
      type: "task",
      revision,
      state: { status },
    }) as unknown as AvalonWidget;
  const withWidget = (state: AvalonChatState, widget: AvalonWidget): AvalonChatState => ({
    ...state,
    widgets: [widget],
  });
  const status = (state: AvalonChatState) => {
    expect(state.widgets).toHaveLength(1);
    return (state.widgets[0]!.state as { status: string }).status;
  };

  it("an earlier page's older copy never overwrites the stream's, and a newer one wins", () => {
    const live = withWidget(emptyAvalonChat, atRevision(3, "done"));
    expect(
      status(mergeAvalonFeed(live, withWidget(emptyAvalonChat, atRevision(2, "working")))),
    ).toBe("done");
    expect(
      status(mergeAvalonFeed(live, withWidget(emptyAvalonChat, atRevision(4, "failed")))),
    ).toBe("failed");
  });

  it("after a reset, a page read before it can't bring back a stale revision", () => {
    const earlier = withWidget(emptyAvalonChat, atRevision(2, "working"));
    let live = withWidget(emptyAvalonChat, atRevision(3, "done"));
    live = applyAvalonChatEvent(live, { _tag: "reset", lastSeq: 400 });
    live = applyAvalonChatHistory(live, {
      messages: [],
      widgets: [atRevision(3, "done")],
      hasMore: true,
    });
    expect(status(mergeAvalonFeed(live, earlier))).toBe("done");
  });
});
const localIso = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).toISOString();

// Days are covered on their own below; these cases read the rows within one day.
const messageRows = (...args: Parameters<typeof buildAvalonFeedRows>) =>
  buildAvalonFeedRows(...args).filter((row) => row.type !== "day");

describe("rows", () => {
  it("reuses unchanged rows when a message arrives", () => {
    const messages = all.slice(0, 20);
    const before = buildAvalonFeedRows(messages, viewer);
    const after = buildAvalonFeedRows([...messages, all[20]!], viewer);
    expect(after).toHaveLength(before.length + 1);
    before.forEach((row, index) => expect(after[index]).toBe(row));
  });

  it("shows a withdrawn reply of several messages as its one line", () => {
    const turn = { sourceWakeupId: "w-gone" as never, status: "deleted" as const, body: "" };
    const why = { why: "The client paid", at: "2026-11-08T11:00:00.000Z" };
    const rows = messageRows(
      [
        agentMessage(901, { ...turn, withdrawn: why }),
        agentMessage(902, turn),
        agentMessage(903, turn),
        agentMessage(904, { ...turn, sourceWakeupId: "w-other" as never }),
      ],
      viewer,
    );
    expect(rows.map((row) => row.key)).toEqual(["m901", "m904"]);
  });

  it("does not fold parallel named agent replies on the same group floor run", () => {
    const run = { floorRunId: "group-run-1" };
    const qa = {
      ...all[1]!.author,
      agentId: AVALON_FIXTURE_QA,
      memberId: "member-qa",
    } as AvalonMessage["author"];
    const rows = messageRows(
      [
        ownMessage(1),
        agentMessage(2, { ...run, sourceWakeupId: AvalonWakeupId.make("w1"), body: "Tech part 1" }),
        agentMessage(3, {
          ...run,
          author: qa,
          sourceWakeupId: AvalonWakeupId.make("w2"),
          body: "QA part 1",
        }),
        agentMessage(4, { ...run, sourceWakeupId: AvalonWakeupId.make("w1"), body: "Tech part 2" }),
        agentMessage(5, {
          ...run,
          author: qa,
          sourceWakeupId: AvalonWakeupId.make("w2"),
          body: "QA part 2",
        }),
      ],
      viewer,
    );
    expect(rows.map((row) => row.type)).toEqual([
      "message",
      "message",
      "message",
      "message",
      "message",
    ]);
    expect(rows.map((row) => (row.type === "message" ? row.message.body : ""))).toEqual([
      rows[0]!.type === "message" ? rows[0]!.message.body : "",
      "Tech part 1",
      "QA part 1",
      "Tech part 2",
      "QA part 2",
    ]);
  });

  it("does not fold a single run message or a run broken by another author", () => {
    const run = { floorRunId: "r" };
    const rows = messageRows([agentMessage(1, run), ownMessage(3), agentMessage(4, run)], viewer);
    expect(rows.every((row) => row.type === "message")).toBe(true);
  });

  it("shows the author line once per stretch of one author, never on own messages", () => {
    const rows = messageRows(
      [ownMessage(1), agentMessage(2), agentMessage(3), ownMessage(5), agentMessage(6)],
      viewer,
    );
    expect(
      rows.map((row) => row.type === "message" && [row.own, row.showAuthor, row.continues]),
    ).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
      [true, false, false],
      [false, true, false],
    ]);
    // In a group a teammate's line carries their name once the members are known.
    const teammate = {
      ...ownMessage(1),
      author: { ...ownMessage(1).author, personId: "ravi", memberId: "m-ravi" },
      authorRole: "member",
    } as AvalonMessage;
    const label = (names?: ReadonlyMap<string, string>) =>
      messageRows([teammate], names === undefined ? viewer : { ...viewer, memberNames: names }).map(
        (row) => row.type === "message" && row.authorLabel,
      );
    expect(label()).toEqual(["Member"]);
    expect(label(new Map([["m-ravi", "Ravi"]]))).toEqual(["Ravi"]);
    // Whoever runs a group holds its `owner` role, a teammate too: never shown as the owner.
    const runner = messageRows([{ ...teammate, authorRole: "owner" } as AvalonMessage], viewer);
    expect(runner.map((row) => row.type === "message" && row.authorLabel)).toEqual(["Member"]);
  });

  it("draws no bubble for a card tap: the card shows what was chosen", () => {
    const tap = (messageId: string, body: string) =>
      ({
        ...all.find((m) => m.author._tag === "human")!,
        messageId,
        kind: "widget_action",
        widgetId: "w_card",
        body,
      }) as AvalonMessage;
    const typed = {
      ...all.find((m) => m.author._tag === "human")!,
      messageId: "typed",
      body: "Leave it, the fee is theirs to cover.",
    } as AvalonMessage;
    const rows = messageRows(
      [
        tap("choice", JSON.stringify({ actionId: "choose", text: 'Chose "Ship it" on "Ship?"' })),
        tap("ask", JSON.stringify({ actionId: "submit", ask: true, answer: "Monday" })),
        tap(
          "done",
          JSON.stringify({
            actionId: "done",
            text: 'Tapped "Done" on the reminder "Send the quote"',
          }),
        ),
        tap(
          "snooze",
          JSON.stringify({
            actionId: "snooze_10m",
            text: 'Tapped "Snooze 10 min" on the reminder "Send the quote"',
          }),
        ),
        tap("deferral", JSON.stringify({ actionId: "cancel", handled: true })),
        tap(
          "scheduled",
          JSON.stringify({
            actionId: "edit",
            text: 'Tapped "Edit" on the scheduled task "Weekly report"',
          }),
        ),
        tap("mail-rule", JSON.stringify({ actionId: "turn_on", text: "Turn on", handled: true })),
        tap("not-json", "{broken"),
        typed,
      ],
      viewer,
    );
    expect(rows.map((row) => row.type === "message" && row.message.messageId)).toEqual(["typed"]);
  });

  it("hides dismissed suggestions and draws system messages as their own rows", () => {
    const rows = messageRows(
      [
        agentMessage(1),
        agentMessage(2, { status: "dismissed" }),
        agentMessage(3, { kind: "system", author: { _tag: "system" } }),
        agentMessage(4),
        agentMessage(5, {
          kind: "system",
          author: { _tag: "system" },
          widgetId: "memory-changes:w1" as AvalonMessage["widgetId"],
        }),
        // Bills added from Money: their files ride on the card's message for who may open
        // them, and show in the card's review list, not in the chat.
        agentMessage(7, {
          kind: "system",
          author: { _tag: "system" },
          widgetId: "bills:b-1" as AvalonMessage["widgetId"],
          body: "8 bills: 8 read.",
          attachments: [
            { type: "image", id: "bill-1", name: "b1.jpg", mimeType: "image/jpeg", sizeBytes: 9 },
          ],
        }),
        agentMessage(6, {
          kind: "system",
          author: { _tag: "system" },
          body: "Screenshots from Test PR 7",
          attachments: [
            {
              type: "image",
              id: `${STORED_ID.attachmentDash}shot-png`,
              name: "01-home.png",
              mimeType: "image/png",
              sizeBytes: 11,
            },
          ],
        }),
      ],
      viewer,
    );
    expect(rows.map((row) => row.type === "message" && row.showAuthor)).toEqual([
      true,
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(rows[1]!.type).toBe("system");
    // A host card is a system message with a widget; it draws as its card, not a line.
    expect(rows[3]).toMatchObject({
      type: "message",
      message: { widgetId: "memory-changes:w1", body: "" },
    });
    expect(rows[4]).toMatchObject({
      type: "message",
      message: { widgetId: "bills:b-1", body: "", attachments: [] },
    });
    // A worker's screenshots draw as a message with its words and the images.
    expect(rows[5]).toMatchObject({
      type: "message",
      message: { body: "Screenshots from Test PR 7", attachments: [{ name: "01-home.png" }] },
    });
  });

  it("a hand-off row already in the cache is not drawn", () => {
    const handoff = (seq: number, messageId: string, overrides: Partial<AvalonMessage> = {}) =>
      agentMessage(seq, {
        messageId: messageId as AvalonMessage["messageId"],
        kind: "system",
        author: { _tag: "system" },
        relay: { kind: "sent_by", agentId: AVALON_FIXTURE_AGENT },
        ...overrides,
      });
    const rows = messageRows(
      [
        agentMessage(1),
        handoff(2, `${STORED_ID.handoff}a1`),
        handoff(3, `${STORED_ID.handoffBack}a1`, {
          relay: { kind: "reply_from", agentId: AVALON_FIXTURE_AGENT },
        }),
        handoff(4, `${STORED_ID.handoff}b2`, { relay: undefined }),
        handoff(5, `${STORED_ID.handoff}c3`, {
          relay: {
            kind: "sent_by",
            agentId: AVALON_FIXTURE_AGENT,
            personId: "zoya" as AvalonPersonId,
            personName: "Zoya",
          },
        }),
      ],
      viewer,
    );
    expect(rows.flatMap((row) => ("message" in row ? [row.message.messageId] : []))).toEqual([
      "m1",
      `${STORED_ID.handoff}c3`,
    ]);
  });

  it("draws Avalon's own morning message as a message, never as a notice line", () => {
    const page = agentMessage(3, {
      kind: "system",
      author: { _tag: "system" },
      messageId: AvalonMessageId.make(`${STORED_ID.holderDash}morning-1`),
      createdAt: localIso(2, 8),
      body: "Clients:\n- Follow-ups today: 1.\n- Corran rollout for Corran Tiles has no next step.",
    });
    const rows = messageRows([agentMessage(1), page], viewer);
    const row = rows.find((one) => "message" in one && one.message.seq === 3);
    expect(row).toMatchObject({ type: "message", authorLabel: "Avalon Flow" });
  });

  it("draws one agent's words in another's chat by who sent or answered them", () => {
    const system = { kind: "system" as const, author: { _tag: "system" as const } };
    const rows = messageRows(
      [
        agentMessage(1, {
          ...system,
          body: "Keep both **Pristine** runs?\nMeera wants the March one.",
          relay: {
            kind: "sent_by",
            agentId: AVALON_FIXTURE_AGENT,
            afterReading:
              "mail from lena@brightwell.example: New bank details; an attached file; a web search; a calendar",
          },
        }),
        agentMessage(2, {
          ...system,
          body: "Kept the March run\nDone: Pristine runs (changed)",
          relay: { kind: "reply_from", agentId: AVALON_FIXTURE_AGENT },
        }),
        agentMessage(3, {
          ...system,
          body: "## Cash\n\n- Runway is 14 months.\n- Dev's hire fits.\n\nNothing else moves.",
          relay: { kind: "reply_from", agentId: AVALON_FIXTURE_AGENT },
        }),
        agentMessage(4, {
          ...system,
          body: "Runway is 14 months.\n\nShould I hold Dev's hire?",
          relay: { kind: "reply_from", agentId: AVALON_FIXTURE_AGENT },
        }),
        agentMessage(5, {
          ...system,
          body: 'Spend by month.\n```avalon_chart\n{"type":"bar"}\n```',
          relay: { kind: "reply_from", agentId: AVALON_FIXTURE_AGENT },
        }),
      ],
      viewer,
    ).filter((row) => row.type === "relay");
    // Both directions fold to their first line; a reply ending on a question or holding a figure
    // stays open, so nothing to answer or look at hides behind the fold.
    expect(rows).toMatchObject([
      {
        relay: "sent_by",
        agentLabel: "Tech lead",
        summary: "Keep both Pristine runs?",
        afterReading:
          "Sent after reading: mail from lena@brightwell.example: New bank details; an attached file and 2 more",
      },
      {
        relay: "reply_from",
        agentLabel: "Tech lead",
        summary: "Kept the March run.",
      },
      { relay: "reply_from", summary: "Cash." },
      { relay: "reply_from", summary: null },
      { relay: "reply_from", summary: null },
    ]);
    expect(rows.filter((row) => "afterReading" in row)).toHaveLength(1);
    // A person's words the agent passed on read as theirs, carried by the agent.
    const passed = messageRows(
      [
        agentMessage(3, {
          body: 'Zoya Sheikh asked Chief of staff:\n"Can the copy move a week?"',
          relay: {
            kind: "sent_by",
            agentId: AVALON_FIXTURE_AGENT,
            personId: "zoya" as AvalonPersonId,
            personName: "Zoya Sheikh",
          },
        }),
        agentMessage(4, {
          body: "Rhea says yes.",
          relay: {
            kind: "sent_by",
            agentId: AVALON_FIXTURE_AGENT,
            personId: "rhea" as AvalonPersonId,
            afterReading: "the web page brightwell.example",
          },
        }),
        // Asked by two people at once: the host names both and no one person.
        agentMessage(5, {
          body: "The install crew needs booking today.",
          relay: {
            kind: "sent_by",
            agentId: AVALON_FIXTURE_AGENT,
            personName: "Arjun Rao and Zoya Sheikh",
          },
        }),
      ],
      viewer,
    );
    expect(passed).toMatchObject([
      {
        type: "relay",
        relay: "sent_by",
        agentLabel: "Tech lead",
        personLabel: "Zoya Sheikh",
        text: "Can the copy move a week?",
      },
      {
        type: "relay",
        personLabel: "A teammate",
        text: "Rhea says yes.",
        afterReading: "Sent after reading: the web page brightwell.example",
      },
      { type: "relay", personLabel: "Arjun Rao and Zoya Sheikh" },
    ]);
    expect("afterReading" in passed[0]!).toBe(false);
  });

  it("offers retry only for the identified failed request, never for neighboring words", () => {
    const asked = { ...ownMessage(5), body: "Check the report" };
    const notice = (seq: number, messageId: string) =>
      agentMessage(seq, {
        messageId: messageId as AvalonMessage["messageId"],
        kind: "system",
        author: { _tag: "system" },
        body: "The reply didn't arrive. It won't try again on its own.",
      });
    const systemRows = (messages: ReadonlyArray<AvalonMessage>) =>
      messageRows(messages, viewer).filter((row) => row.type === "system");

    const failure = {
      ...notice(6, `${STORED_ID.failed}subject:original`),
      sourceWakeupId: AvalonWakeupId.make("failed-wakeup"),
    };
    const retry = {
      chatId: failure.chatId,
      noticeId: failure.messageId,
      wakeupId: failure.sourceWakeupId,
    };
    expect(systemRows([failure])).toMatchObject([{ retry }]);
    expect(
      systemRows([
        { ...asked, body: "" },
        failure,
        { ...ownMessage(7), body: "A different question" },
        agentMessage(8),
      ]),
    ).toMatchObject([{ retry }]);
    expect(systemRows([{ ...failure, status: "dismissed" }])).toEqual([]);
    expect(
      systemRows([
        asked,
        notice(6, `${STORED_ID.noReply}w1`),
        notice(7, `${STORED_ID.partway}:w2`),
        notice(8, `${STORED_ID.failed}w3`),
      ]),
    ).toMatchObject([{ retry: null }, { retry: null }, { retry: null }]);
    const handed = (seq: number, body: string) => ({
      ...notice(seq, `${STORED_ID.assignDash}${seq}`),
      body,
    });
    // An old hand-off notice reads by the task's name, never its key.
    expect(
      systemRows([
        handed(10, "A teammate gave you W-7 Sample logo files, due Fri 20 Nov."),
        handed(11, "A teammate gave you 2 tasks:\n• W-8 Sample a\n• W-9 Sample b"),
      ]).map((row) => (row.type === "system" ? row.text : undefined)),
    ).toEqual([
      "A teammate gave you Sample logo files, due Fri 20 Nov.",
      "A teammate gave you 2 tasks:\n• Sample a\n• Sample b",
    ]);
    // The no-agent notice leads with its heading and offers the way to Agents.
    const noAgent = {
      ...notice(6, `${STORED_ID.noLead}o1:since:1`),
      body: "No agent is running\n\nNobody is watching for you right now.",
    };
    expect(systemRows([noAgent])).toMatchObject([
      {
        title: "No agent is running",
        text: "Nobody is watching for you right now.",
        openAgents: true,
      },
    ]);
    // Any other notice keeps its whole text and its buttons, however its first paragraph reads.
    expect(
      systemRows([
        { ...notice(6, `${STORED_ID.levelLowered}e1`), body: "Posted the review\n\nTwo comments." },
      ]),
    ).toMatchObject([{ title: null, text: "Posted the review\n\nTwo comments." }]);
    const withheld = {
      ...notice(6, `${STORED_ID.noReply}w1`),
      body: "The lead's reply couldn't be posted: Avalon Flow couldn't post it for a reason it didn't expect, and logged why.",
    };
    expect(systemRows([asked, withheld])).toMatchObject([
      { text: "The lead's reply didn't arrive.", retry: null },
    ]);
    // Without a Retry button, an avalon-no-reply notice keeps its resend instruction.
    const stoppedNoReply = {
      ...notice(6, `${STORED_ID.noReply}w2`),
      body: "Tech lead's reply couldn't be posted: Tech lead was stopped before it finished. Send your message again.",
    };
    expect(systemRows([asked, stoppedNoReply])).toMatchObject([
      {
        text: "Tech lead's reply couldn't be posted: Tech lead was stopped before it finished. Send your message again.",
        retry: null,
      },
    ]);
    // When a Retry button is shown, the redundant resend sentence is stripped.
    expect(
      systemRows([
        {
          ...failure,
          body: "Tech lead couldn't start. Send your message again.",
        },
      ]),
    ).toMatchObject([{ text: "Tech lead couldn't start.", retry }]);
    // Once the host settles it as having worked, the line goes.
    const healed = {
      ...notice(6, `${STORED_ID.retrying}w1`),
      body: "Tech lead couldn't start: something went wrong. Tried again and it worked.",
    };
    expect(systemRows([asked, healed, agentMessage(7)])).toEqual([]);
    expect(
      systemRows([asked, notice(5, `${STORED_ID.retrying}w1`), failure, agentMessage(9)]),
    ).toMatchObject([{ key: failure.messageId, retry }]);
  });

  it("shows words Avalon quoted as written, never as a link, beside Avalon's own address", () => {
    const hostile = "![x](https://example.invalid/p) <img src=x> [a](https://example.invalid)";
    const line = `Reminder: “${avalonCodeSpan(hostile)}” See https://t3.codes.`;
    expect(avalonNoteParts(line)).toEqual([
      { text: `Reminder: “${hostile}” See `, href: null },
      { text: "https://t3.codes", href: "https://t3.codes/" },
      { text: ".", href: null },
    ]);
    expect(avalonNoteParts(`Reminder: “${avalonCodeSpan(hostile)}”`)).toEqual([
      { text: `Reminder: “${hostile}”`, href: null },
    ]);
  });

  it("finds the web addresses in one of Avalon's own notes, to open as links", () => {
    expect(
      avalonNoteParts(
        "Connect GitHub at https://github.com/settings/apps. Then try again (https://t3.codes).",
      ),
    ).toEqual([
      { text: "Connect GitHub at ", href: null },
      { text: "https://github.com/settings/apps", href: "https://github.com/settings/apps" },
      { text: ". Then try again (", href: null },
      { text: "https://t3.codes", href: "https://t3.codes/" },
      { text: ").", href: null },
    ]);
    expect(avalonNoteParts("Tech lead couldn't start. Trying again in a moment.")).toEqual([
      { text: "Tech lead couldn't start. Trying again in a moment.", href: null },
    ]);
    // Only web addresses open; a plain-http or other scheme stays words.
    expect(avalonNoteParts("See tel:+15550100 or http://intranet.example")).toEqual([
      { text: "See tel:+15550100 or http://intranet.example", href: null },
    ]);
  });

  it("starts each local day and each quiet gap with a divider, restarting author lines", () => {
    const rows = buildAvalonFeedRows(
      [
        agentMessage(1, { createdAt: localIso(7, 21) }),
        agentMessage(2, { createdAt: localIso(7, 21, 29) }),
        agentMessage(3, { createdAt: localIso(8, 9) }),
        { ...ownMessage(5), createdAt: localIso(8, 9, 20) },
        // Thirty minutes after the last message, so a time divider starts it.
        agentMessage(6, { createdAt: localIso(8, 9, 50) }),
      ],
      viewer,
    );
    expect(
      rows.map((row) =>
        row.type === "day"
          ? row.key.replace(/^time:.*/, "time")
          : row.type === "message"
            ? row.showAuthor
            : row.type,
      ),
    ).toEqual(["day:2026-11-07", true, false, "day:2026-11-08", true, false, "time", true]);
  });

  it("labels a divider with its day and time, relabelled when the local day changes", () => {
    const at = localIso(8, 9, 5);
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
      new Date(at),
    );
    const messages = [agentMessage(1, { createdAt: at })];
    const dayOf = (now: Date) => buildAvalonFeedRows(messages, viewer, now)[0];
    const today = dayOf(new Date(2026, 10, 8, 12));
    expect(dayOf(new Date(2026, 10, 8, 23))).toBe(today);
    expect(today).toMatchObject({ key: "day:2026-11-08", label: `Today ${time}` });
    expect(dayOf(new Date(2026, 10, 9, 0))).toMatchObject({
      key: "day:2026-11-08",
      label: `Yesterday ${time}`,
    });
  });
});

describe("streaming replies", () => {
  const reply = (seq: number, draftId: string, body: string) =>
    agentMessage(seq, { floorRunId: "r", clientMessageId: `reply:${draftId}`, body });
  // The fixture's clock, not a local one, so no time zone puts a gap before the message.
  const draft = (seq: number, draftId: string, text: string) => ({
    draftId,
    agentId: AVALON_FIXTURE_AGENT,
    text,
    startedAt: agentMessage(seq).createdAt,
  });
  const streamingAt = new Date(Date.parse(agentMessage(3).createdAt) + 60_000);
  const shape = (rows: ReadonlyArray<AvalonFeedRow>) =>
    rows.map((row) =>
      row.type === "message" || row.type === "draft" ? [row.key, row.showAuthor] : row.type,
    );

  it("shows one agent's messages from a run as grouped bubbles, not a fold", () => {
    const rows = messageRows(
      [ownMessage(1), reply(2, "a", "First."), reply(3, "b", "Second.")],
      viewer,
    );
    expect(shape(rows)).toEqual([
      ["fixture-1", false],
      ["reply:a", true],
      ["reply:b", false],
    ]);
  });

  it("puts Tidewater Freight's reply before its cards while streaming and after reload", () => {
    const sourceWakeupId = AvalonWakeupId.make("tidewater-turn");
    const card = (seq: number, type: string) => ({
      ...agentMessage(seq, { body: "", widgetId: AvalonWidgetId.make(type) }),
      sourceWakeupId,
    });
    const question = card(2, "choice");
    const doc = card(3, "doc");
    const text = {
      ...agentMessage(4, {
        clientMessageId: "reply:tidewater",
        body: "Rhea, Zoya has two pickup options for Tidewater Freight.",
      }),
      sourceWakeupId,
    };
    const next = card(5, "choice-next");
    const otherTurn = {
      ...card(6, "choice-other"),
      sourceWakeupId: AvalonWakeupId.make("later-turn"),
    };
    const prior = ownMessage(1);
    const delta = {
      _tag: "draft" as const,
      draftId: "tidewater",
      agentId: AVALON_FIXTURE_AGENT,
      offset: 0,
      text: text.body,
      sourceWakeupId,
    };
    const live = applyAvalonChatEvent(feed([prior, question, doc]), delta, text.createdAt);
    const order = (rows: ReadonlyArray<AvalonMessage>, drafts = emptyAvalonChat.drafts) =>
      shape(messageRows(rows, viewer, streamingAt, drafts)).map((row) =>
        typeof row === "string" ? row : row[0],
      );
    expect([
      order(live.messages),
      order(live.messages, live.drafts),
      order([prior, question, doc, text, next, otherTurn]),
      order([
        prior,
        question,
        { ...text, widgetId: AvalonWidgetId.make("avalon-reminder:pick-up") },
        next,
      ]),
      order([prior, question, { ...otherTurn, seq: 3 }, text]),
      order([
        prior,
        {
          ...question,
          sourceWakeupId: otherTurn.sourceWakeupId,
          body: "The earlier turn already answered.",
        },
        text,
      ]),
      // avalon_ask's card is posted by Avalon for the turn, so it spends no floor run of its own.
      order([prior, { ...question, floorRunId: null }, { ...text, floorRunId: "run-1" }]),
      order([
        prior,
        { ...question, floorRunId: null, sourceWakeupId: otherTurn.sourceWakeupId },
        { ...text, floorRunId: "run-1" },
      ]),
    ]).toEqual([
      ["fixture-1", "m2", "m3"],
      ["fixture-1", "reply:tidewater", "m2", "m3"],
      ["fixture-1", "reply:tidewater", "m2", "m3", "m5", "m6"],
      ["fixture-1", "reply:tidewater", "m2", "m5"],
      ["fixture-1", "m2", "m6", "reply:tidewater"],
      ["fixture-1", "m2", "reply:tidewater"],
      ["fixture-1", "reply:tidewater", "m2"],
      ["fixture-1", "m2", "reply:tidewater"],
    ]);
  });

  it("only a posted reply from the card's exact turn makes it readable before presence ends", () => {
    const wakeupId = AvalonWakeupId.make("juniper-turn");
    const card = agentMessage(2, {
      sourceWakeupId: wakeupId,
      body: "",
      widgetId: AvalonWidgetId.make("choice:juniper"),
      ordinaryTurnAsk: true,
    });
    const progress = agentMessage(3, {
      sourceWakeupId: wakeupId,
      body: "Checking Juniper Cold Chain's order.",
      progress: true,
    });
    const words = agentMessage(4, { sourceWakeupId: wakeupId, body: "The order is ready." });
    const other = {
      ...words,
      author: { ...words.author, agentId: AVALON_FIXTURE_QA } as AvalonMessage["author"],
    };
    const presence: AvalonPresence = {
      agentId: AVALON_FIXTURE_AGENT,
      wakeupId,
      state: "writing",
      label: null,
      startedAt: words.createdAt,
      since: words.createdAt,
    };
    const read = (tail: AvalonMessage, line = presence) =>
      avalonChatFeedRows({
        chatId: AVALON_FIXTURE_CHAT_ID,
        live: { ...feed([ownMessage(1), card, progress, tail]), presence: [line] },
        earlier: emptyAvalonChat,
        exhausted: true,
        outbox: [],
        viewer,
        dayStart: streamingAt,
        direct: true,
        formatTime: () => "",
        landOn: null,
        caughtUp: true,
        ownsLead: true,
        agentName: null,
        retired: false,
        readOnly: false,
      }).latestSeq;
    expect([
      read(other),
      read({ ...words, sourceWakeupId: AvalonWakeupId.make("not-this-turn") }),
      read({ ...words, chatId: "other-chat" as AvalonMessage["chatId"] }),
      read(words),
      read(other, { ...presence, agentId: AVALON_FIXTURE_QA }),
    ]).toEqual([1, 1, 1, 4, 4]);
  });

  it("draws a reply's receipt after its last separate card", () => {
    const sourceWakeupId = AvalonWakeupId.make("tidewater-footer");
    const question = agentMessage(2, {
      sourceWakeupId,
      body: "",
      widgetId: AvalonWidgetId.make("choice"),
    });
    const doc = agentMessage(3, { sourceWakeupId, body: "", widgetId: AvalonWidgetId.make("doc") });
    const text = agentMessage(4, {
      sourceWakeupId,
      body: "I updated the Tidewater Freight draft.",
      links: [
        {
          text: "Tidewater Freight draft",
          to: { _tag: "record", key: "D-12", kind: "doc" },
          note: null,
        },
      ],
      turnChanges: {
        count: 1,
        more: 0,
        items: [
          {
            key: "D-12",
            kind: "doc",
            title: "Tidewater Freight draft",
            what: "updated",
            change: { agentId: AVALON_FIXTURE_AGENT, seq: 1 },
            undoable: true,
            undone: false,
          },
        ],
      },
    });
    const footer = `footer:${text.messageId}`;
    const draw = (messages: ReadonlyArray<AvalonMessage>) => messageRows(messages, viewer);
    expect(draw([question, doc, text]).map((row) => row.key)).toEqual([
      text.messageId,
      question.messageId,
      doc.messageId,
      footer,
    ]);
    expect(draw([question, doc, text])).toMatchObject([
      { type: "message", footerInFeed: true, message: text },
      { type: "message" },
      { type: "message" },
      { type: "footer", message: text },
    ]);
    expect(draw([question, text, doc]).map((row) => row.key)).toEqual([
      text.messageId,
      question.messageId,
      doc.messageId,
      footer,
    ]);
    expect(draw([{ ...text, widgetId: doc.widgetId }]).map((row) => row.key)).toEqual([
      text.messageId,
    ]);
    expect(draw([text]).map((row) => row.key)).toEqual([text.messageId]);
  });

  it("draws no buttons under a reply group; only a turn's receipt follows its last bubble or card", () => {
    const sourceWakeupId = AvalonWakeupId.make("invented-reply");
    const base = "send:reply:turn-item:provider:claudeAgent:native-item:item-1";
    const named = (seq: number, body: string, clientMessageId: string, extra = {}) =>
      agentMessage(seq, {
        sourceWakeupId,
        clientMessageId,
        body,
        links: [
          {
            text: "Lumen Grove Clinics",
            to: { _tag: "record", key: "C-1", kind: "client" },
            note: null,
          },
        ],
        ...extra,
      });
    const first = named(2, "`Lumen Grove Clinics` first.", base);
    const second = named(3, "## Lumen Grove Clinics\n\nSecond.", `${base}~b2`);
    const rows = messageRows([first, second], viewer);
    expect(rows.map((row) => row.type)).toEqual(["message", "message"]);
    for (const row of rows) expect(row).not.toHaveProperty("buttons");
    const changed = named(4, "Done.", `${base}~b3`, {
      turnChanges: {
        count: 1,
        more: 0,
        items: [
          {
            key: "C-1",
            title: "Lumen Grove Clinics",
            what: "updated",
            change: { agentId: AVALON_FIXTURE_AGENT, seq: 1 },
            undoable: true,
            undone: false,
          },
        ],
      },
    });
    const docCard = agentMessage(1, {
      sourceWakeupId,
      body: "",
      widgetId: AvalonWidgetId.make("doc"),
    });
    const withReceipt = messageRows([docCard, first, second, changed], viewer);
    expect(withReceipt.at(-1)).toEqual({
      type: "footer",
      key: `footer:${changed.messageId}`,
      message: changed,
    });
  });

  it("keeps a draft's key and author line when its message lands, so the bubble stays put", () => {
    const before = [ownMessage(1), reply(2, "a", "First.")];
    const streaming = messageRows(before, viewer, streamingAt, [draft(3, "b", "Sec")]);
    const landed = messageRows([...before, reply(3, "b", "Second.")], viewer);
    expect(shape(streaming)).toEqual(shape(landed));
    expect(streaming[2]).toMatchObject({ type: "draft", authorLabel: "Tech lead" });
    expect(avalonRowSeq(streaming[2]!)).toBe(0);
    // The first reply of a turn carries the author line while streaming and after.
    expect(shape(messageRows([ownMessage(1)], viewer, streamingAt, [draft(2, "a", "Fi")]))).toEqual(
      [
        ["fixture-1", false],
        ["reply:a", true],
      ],
    );
  });
});

describe("progress updates", () => {
  const turn = AvalonWakeupId.make("3f1c9a52-7d4e-4b8a-9c21-6e0f5a7b2d13");
  const update = (seq: number, body: string, overrides: Partial<AvalonMessage> = {}) =>
    agentMessage(seq, { sourceWakeupId: turn, progress: true, body, ...overrides });
  const replyKey = "send:reply:turn-item:provider:claudeAgent:native-item:item-7";
  const bubble = (seq: number, body: string, key: string | undefined) =>
    agentMessage(seq, {
      sourceWakeupId: turn,
      body,
      ...(key === undefined ? {} : { clientMessageId: key }),
    });
  const card = agentMessage(3, {
    sourceWakeupId: turn,
    body: "",
    widgetId: AvalonWidgetId.make("choice:tidewater-mismatches"),
  });
  const asked = { ...ownMessage(1), body: "Reconcile Tidewater Freight's November invoices." };
  const first = update(2, "Reading the bank feed and November's invoices first.");
  const second = update(4, "Found 3 mismatches; checking which are timing.");
  const keys = (messages: ReadonlyArray<AvalonMessage>, clearUpdates: boolean) =>
    messageRows(messages, viewer, undefined, [], clearUpdates).map((row) => row.key);

  // Viewers get the keys stripped (`messageForViewer`), so both shapes must draw alike.
  it.each([
    ["keyed", replyKey, `${replyKey}~b2`],
    ["as a person reads them", undefined, undefined],
  ] as const)(
    "keeps the turn's order, and clears its updates once the reply posts (%s)",
    (_, k1, k2) => {
      const b1 = bubble(5, "Two of the three are timing; INV-0433 is short by $120.", k1);
      const b2 = bubble(6, "I flagged INV-0433 for Rhea.", k2);
      const turnRows = [asked, first, card, second, b1, b2];
      const withReply = [asked.messageId, b1.messageId, b2.messageId, card.messageId];
      const stopped = agentMessage(7, {
        author: { _tag: "system" },
        messageId: `${STORED_ID.partway}:${turn}` as AvalonMessage["messageId"],
        body: "Tech lead stopped partway.",
      });
      expect([
        keys(turnRows, false),
        keys(turnRows, true),
        keys([asked, first, card, second], false),
        keys([asked, first, card, second], true),
        keys([asked, first, card, second, stopped], true),
        keys([asked, first, card, second, { ...b1, status: "deleted" }], true),
        keys(
          [
            asked,
            first,
            card,
            second,
            { ...b1, sourceWakeupId: AvalonWakeupId.make("a-later-turn") },
          ],
          true,
        ),
      ]).toEqual([
        [
          asked.messageId,
          first.messageId,
          second.messageId,
          b1.messageId,
          b2.messageId,
          card.messageId,
        ],
        withReply,
        [asked.messageId, first.messageId, second.messageId, card.messageId],
        [asked.messageId, first.messageId, second.messageId, card.messageId],
        [asked.messageId, first.messageId, second.messageId, card.messageId, stopped.messageId],
        [asked.messageId, first.messageId, second.messageId, card.messageId, b1.messageId],
        [asked.messageId, first.messageId, second.messageId, card.messageId, b1.messageId],
      ]);
    },
  );

  it("never joins a reply's group, so the reply's links are its own", () => {
    const linked = update(2, "Checking INV-0433 against the bank feed.", {
      links: [{ text: "INV-0433", to: { _tag: "record", key: "INV-12", kind: "doc" }, note: null }],
    });
    const reply = bubble(3, "INV-0433 is short by $120.", undefined);
    const rows = messageRows([linked, reply], viewer);
    expect(rows.map((row) => row.type)).toEqual(["message", "message"]);
    expect(rows[0]).not.toHaveProperty("footerInFeed");
    expect(rows[1]).toMatchObject({ continues: true });
    expect(avalonReplyButtons(linked)).toEqual([]);
  });

  it("is never counted as unseen", () => {
    const messages = [asked, first, second, bubble(5, "Done.", replyKey)];
    expect(avalonUnseenCount(messages, 1, AVALON_FIXTURE_OWNER)).toBe(1);
  });
});

describe("avalonPresenceLine", () => {
  const start = Date.parse("2026-11-08T09:00:00.000Z");
  const iso = (ms: number) => new Date(start + ms).toISOString();
  const presence = (overrides: Partial<AvalonPresence> = {}): AvalonPresence => ({
    agentId: AVALON_FIXTURE_AGENT,
    wakeupId: "w1" as AvalonPresence["wakeupId"],
    state: "thinking",
    label: null,
    startedAt: iso(0),
    since: iso(0),
    ...overrides,
  });
  const text = (p: AvalonPresence, at: number) => avalonPresenceLine(p, start + at)?.text;

  it("names each state in one static line; a note or tool label wins", () => {
    expect(avalonPresenceLine(undefined, start)).toBeNull();
    expect(text(presence(), 0)).toBe("Thinking…");
    expect(text(presence({ state: "writing" }), 0)).toBe("Writing a reply…");
    expect(text(presence({ state: "working" }), 0)).toBe("Working…");
    expect(text(presence({ state: "working", label: "Checking memory" }), 0)).toBe(
      "Checking memory",
    );
    expect(text(presence({ state: "working", label: "x".repeat(80) }), 0)).toHaveLength(60);
    expect(avalonPresenceNeedsClock(presence({ state: "working" }))).toBe(false);
    // Older servers' `seen` shows nothing: the line starts with the wake-up's own state.
    expect(avalonPresenceLine(presence({ state: "seen", wakeupId: null }), start)).toBeNull();
  });

  it("shows a slow start's wait after 20 s, announcing it once", () => {
    const starting = presence({ state: "starting", since: iso(5_000) });
    expect(text(starting, AVALON_SLOW_START_AFTER_MS - 1)).toBe("Starting…");
    expect(text(starting, AVALON_SLOW_START_AFTER_MS)).toBe("Starting · 0:20");
    expect(text(starting, 35_000)).toBe("Starting · 0:35");
    expect(avalonPresenceLine(starting, start + 20_000)?.announcement).toBe(
      avalonPresenceLine(starting, start + 35_000)?.announcement,
    );
    expect(avalonPresenceNeedsClock(starting)).toBe(true);
    const queued = presence({ state: "starting", label: "Queued", wakeupId: null });
    expect(text(queued, AVALON_SLOW_START_AFTER_MS - 1)).toBe("Queued");
    expect(text(queued, 65_000)).toBe("Queued · 1:05");
    expect(avalonPresenceLine(queued, start + 65_000)?.announcement).toBe("Queued");
    expect(avalonPresenceNeedsClock(queued)).toBe(true);
  });

  it("counts a stall's minutes from the last output, never under 2", () => {
    const stalled = presence({ state: "stalled", since: iso(60_000) });
    expect(avalonPresenceLine(stalled, start + 60_000)).toMatchObject({
      text: "No output for 2 min",
      stalled: true,
      subtitle: "No output",
    });
    expect(text(stalled, 60_000 + 5 * 60_000 + 59_000)).toBe("No output for 5 min");
    expect(avalonPresenceLine(stalled, start + 60_000)?.announcement).toBe(
      avalonPresenceLine(stalled, start + 600_000)?.announcement,
    );
    expect(avalonPresenceNeedsClock(stalled)).toBe(true);
  });
});

describe("avalonDayLabel", () => {
  const now = new Date(2026, 10, 8, 12);
  it.each([
    ["earlier today", localIso(8, 0), "Today"],
    ["late yesterday", new Date(2026, 10, 7, 23, 59).toISOString(), "Yesterday"],
    [
      "earlier this year",
      localIso(3, 9),
      new Intl.DateTimeFormat(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }).format(new Date(2026, 10, 3, 9)),
    ],
    [
      "another year",
      new Date(2025, 11, 31, 9).toISOString(),
      new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(2025, 11, 31, 9)),
    ],
  ])("names %s", (_name, iso, label) => {
    expect(avalonDayLabel(iso, now)).toBe(label);
  });
});

describe("message labels", () => {
  const row = (overrides: Partial<AvalonMessage>) =>
    messageRows([agentMessage(1, overrides)], viewer)[0] as Extract<
      AvalonFeedRow,
      { type: "message" }
    >;
  const ownRow = (body: string) =>
    messageRows([{ ...ownMessage(1), body }], viewer)[0] as Extract<
      AvalonFeedRow,
      { type: "message" }
    >;

  it.each([
    [
      "markdown reads as plain text",
      row({
        body: "Fixed and pushed. PR #212 is ready:\n\n- freezes the clock per test\n- drops the 2 s sleep",
      }),
      "Tech lead, agent. Fixed and pushed. PR #212 is ready: freezes the clock per test. drops the 2 s sleep. 9:30.",
    ],
    [
      "code fences keep their code",
      row({
        body: "Here's the plan:\n\n```ts\nconst timeout = Duration.seconds(10);\n```\n\nI'll start after lunch.",
      }),
      "Tech lead, agent. Here's the plan: const timeout = Duration.seconds(10); I'll start after lunch. 9:30.",
    ],
    [
      "own messages and emphasis",
      ownRow("Thanks. Let's keep the **fixed timeout** for now"),
      "You. Thanks. Let's keep the fixed timeout for now. 9:30.",
    ],
    [
      "a progress update says it is one",
      row({ progress: true, body: "Checking the bank feed" }),
      "Tech lead, agent, update. Checking the bank feed. 9:30.",
    ],
    [
      "link text, not its address",
      row({ body: "See [PR 212](https://github.com/o/r/pull/212) and `payments.test.ts`." }),
      "Tech lead, agent. See PR 212 and payments.test.ts. 9:30.",
    ],
    [
      "no thread address",
      row({ body: "Reviewed in t3-thread://v2/ab12." }),
      "Tech lead, agent. Reviewed in. 9:30.",
    ],
    [
      "a suggestion says it isn't sent",
      row({ body: "Merge it?", status: "suggested" }),
      "Tech lead, agent. Merge it? 9:30. Suggestion, not sent yet.",
    ],
    [
      "an agent's update",
      row({ body: "Done", editedAt: "2026-11-08T09:31:00.000Z" }),
      "Tech lead, agent. Done. 9:30. Updated.",
    ],
    [
      "a deleted message",
      row({ body: "secret", status: "deleted" }),
      "Tech lead, agent. Message deleted. 9:30.",
    ],
    [
      "a message its agent withdrew, as its one line",
      row({
        body: "",
        status: "deleted",
        withdrawn: { why: "the client paid", at: "2026-11-08T11:00:00.000Z" },
      }),
      "Tech lead withdrew a message: the client paid. 9:30.",
    ],
    [
      "a card with a caption, which the card itself labels",
      row({ body: "Started", widgetId: "w1" as AvalonMessage["widgetId"] }),
      "Tech lead, agent. Started. 9:30.",
    ],
    [
      "a page's figure by its title, not its id",
      row({
        body: "Two are late.\n\n```avalon_visual This week\nf_aaaaaaaaaa\n```",
        embeds: [{ _tag: "visual", title: "This week", attachmentId: "a1", height: 90 }],
      }),
      "Tech lead, agent. Two are late. This week. 9:30.",
    ],
    [
      "a body ending in an ellipsis",
      row({ body: "Checking the logs…" }),
      "Tech lead, agent. Checking the logs… 9:30.",
    ],
  ])("%s", (_name, messageRow, label) => {
    expect(avalonMessageLabel(messageRow, "9:30")).toBe(label);
  });

  it.each([
    ["adds a period", ["Task: Fix CI", "Working"], "Task: Fix CI. Working."],
    [
      "keeps a period",
      ["Exactly once.", "Waiting for connection"],
      "Exactly once. Waiting for connection.",
    ],
    ["keeps a question mark", ["Why is CI red?", "Working"], "Why is CI red? Working."],
    ["keeps an exclamation mark", ["Shipped!", "Done"], "Shipped! Done."],
    ["keeps an ellipsis", ["Thinking…", "Waiting"], "Thinking… Waiting."],
    ["trims before checking the end", ["Sent. ", null, "  ", "9:30"], "Sent. 9:30."],
  ])("avalonSentences %s", (_name, parts, label) => {
    expect(avalonSentences(parts)).toBe(label);
  });

  it("lists each link once, markdown and bare, for the bubble's actions", () => {
    expect(
      avalonMessageLinks(
        "See [PR 212](https://github.com/o/r/pull/212), then https://t3.codes/docs. Also <https://a.b/c>",
      ),
    ).toEqual([
      { label: "PR 212", href: "https://github.com/o/r/pull/212" },
      { label: "https://t3.codes/docs", href: "https://t3.codes/docs" },
      { label: "https://a.b/c", href: "https://a.b/c" },
    ]);
    const url = "https://en.wikipedia.org/wiki/Pune_(city)?f[a]=1";
    expect(avalonMessageLinks(`[Pune](<${url}> "City")`)[0]?.href).toBe(url);
    expect(avalonMessageLinks("No links here.")).toEqual([]);
  });

  it.each([
    ["keeps GitHub link text", "[PR 212](https://github.com/o/r/pull/212)", "PR 212"],
    ["names a host other than GitHub", "[the docs](https://t3.codes/docs)", "the docs · t3.codes"],
    [
      "keeps text that shows the real host",
      "[t3.codes/docs](https://t3.codes/docs)",
      "t3.codes/docs",
    ],
    [
      "names the real host behind a look-alike",
      "[github.com/o/r](https://github.com.evil.example/o/r)",
      "github.com/o/r · github.com.evil.example",
    ],
    [
      "names the real host when GitHub text points elsewhere",
      "[github.com/o/r/pull/1](https://evil.example/pull/1)",
      "github.com/o/r/pull/1 · evil.example",
    ],
    [
      "names GitHub when the text names another host",
      "[t3.codes](https://github.com/o/r)",
      "t3.codes · github.com",
    ],
  ])("labels a link's action: %s", (_name, body, label) => {
    expect(avalonMessageLinks(body).map((link) => link.label)).toEqual([label]);
  });

  it.each([
    ["a phone number", "[Call me](tel:+15551234)"],
    ["a text message", "[Text me](sms:+15551234)"],
    ["a T3 deep link", "[Open](t3code://threads/1)"],
    ["a script", "[Run](javascript:alert(1))"],
    ["a relative path", "[Notes](/notes/today)"],
    ["an image", "![pixel](https://attacker.example/p.png?d=secret)"],
  ])("offers no action for %s", (_name, body) => {
    expect(avalonMessageLinks(body)).toEqual([]);
  });
});

describe("avalonLinkToOpen", () => {
  it.each([
    ["https://github.com/o/r/pull/212", "https://github.com/o/r/pull/212"],
    ["http://localhost:3773/docs", "http://localhost:3773/docs"],
    ["tel:+15551234", null],
    ["sms:+15551234", null],
    ["t3code://threads/1", null],
    ["javascript:alert(1)", null],
    ["mailto:a@b.example", null],
    ["/notes/today", null],
    ["not a url", null],
  ])("%s", (href, opens) => {
    expect(avalonLinkToOpen(href)).toBe(opens);
  });
});

describe("message images", () => {
  // `![](…?d=<data>)` in an agent's message would leak data if the chat fetched it on open.
  const image = { href: "https://attacker.example/p.png?d=secret", alt: "status", title: null };

  it("lines up one currency's amounts in a column of an agent's table, and touches nothing else", () => {
    const table = (rows: ReadonlyArray<string>) =>
      ["| Client | Owed | Paid |", "|---|---:|---:|", ...rows].join("\n");
    expect(
      avalonBodyMarkdown(
        table([
          "| A | $24,178 | ¥1,200 |",
          "| B | $5,309.95 | ¥95 |",
          "| C | €40 | KWD 3 |",
          "| **All** | **$29,487** | KWD 5.250 |",
          "| D | about $3 | $7 |",
        ]),
      ),
    ).toBe(
      table([
        "| A | $24,178.00 | ¥1,200 |",
        "| B | $5,309.95 | ¥95 |",
        "| C | €40 | KWD 3.000 |",
        "| **All** | **$29,487.00** | KWD 5.250 |",
        "| D | about $3 | $7 |",
      ]),
    );
    const code = "```\n" + table(["| A | $1 | |", "| B | $1.50 | |"]) + "\n```";
    expect(avalonBodyMarkdown(code)).toBe(code);
  });

  it("writes a day an agent copied from its data as the reader writes one, never inside code or a name", () => {
    expect(
      avalonDatesAsRead("| Signed | 2023-12-27 |\n| Met | 2023-12-27T15:46 |", "en-US").replace(
        /\u202f/g,
        " ",
      ),
    ).toBe("| Signed | Dec 27, 2023 |\n| Met | Dec 27, 2023, 3:46 PM |");
    const rule = "-".repeat(80);
    expect(avalonDatesAsRead(`2026-12-28 ${rule}`, "en-US")).toBe(`Dec 28, 2026 ${rule}`);
    const kept =
      "`2023-12-27` report-2023-12-27.pdf 2023-12-27.csv [2023-12-27](https://a.example/2023-12-27) INV-2023-12-27 2023-13-45 2023-12-27T15:46Z";
    expect(avalonDatesAsRead(kept, "en-US")).toBe(kept);
  });

  it.each([
    "``2026-12-22``",
    "https://a.example/plan_(2026-12-22)_b",
    "Read Statement 2026-12-22 final v2.pdf",
    '<abbr title="2026-12-22">',
    "[plan]: ./plans/a 2026-12-22",
    "Sent INV 2026-12-22 again",
  ])("leaves the day in %s alone", (text) => {
    expect(avalonDatesAsRead(text, "en-US")).toBe(text);
    expect(avalonDatesAsRead(`${text}\n\nDue 2026-12-22`, "en-US")).toBe(
      `${text}\n\nDue Dec 22, 2026`,
    );
  });

  it("writes the day beside a link in a tight table", () => {
    expect(avalonDatesAsRead("|[a](https://a.example)|2026-12-22|", "en-US")).toBe(
      "|[a](https://a.example)|Dec 22, 2026|",
    );
  });

  it("evens out cents only, never a mark that groups thousands", () => {
    const table = (...cells: ReadonlyArray<string>) =>
      ["| Paid |", "| --- |", ...cells.map((cell) => `| ${cell} |`)].join("\n");
    expect(avalonEvenTables(table("€1.234", "€500"))).toBe(table("€1.234", "€500"));
    expect(avalonEvenTables(table("$5.25", "$1,000"))).toBe(table("$5.25", "$1,000.00"));
    expect(avalonEvenTables(table("KWD 5.250", "KWD 5"))).toBe(table("KWD 5.250", "KWD 5.000"));
  });

  it.each([
    ["an inline image", `Done ![status](${STORED_ID.file}ab) ok`, "Done Image: status ok"],
    ["an image without alt", "![](data:image/png;base64,iVBORw0KGgo=)", "Image"],
    ["a relative image", "![x](docs/p.png)", "Image: x"],
    ["an HTML image of a file", `a <IMG src="${STORED_ID.file}ab"> b`, "a Image b"],
    ["an HTML image without a web source", 'a <img src="/p.png"> b', "a Image b"],
    ["a plain link", "[docs](https://example.com)", "[docs](https://example.com)"],
    [
      "a thread link",
      "Read [Dev's review](t3-thread://v2/ab12) first.",
      "Read Dev's review first.",
    ],
    ["a bare thread address", "Notes: see t3-thread://v2/ab12.", "Notes: see."],
    ["an autolinked thread address", "Done <t3-thread://v2/ab12> today", "Done today"],
    [
      "a thread link beside a web link",
      "[Review](t3-thread://v2/ab12) on [#212](https://example.com/pull/212)",
      "Review on [#212](https://example.com/pull/212)",
    ],
    ["a thread link in code", "`[Review](t3-thread://v2/ab12)`", "`Review`"],
  ])("renders %s as text before parsing", (_name, body, rendered) => {
    expect(avalonBodyMarkdown(body)).toBe(rendered);
  });

  // These reach the renderer, which loads them through our own server (or holds the one an agent
  // composed after reading outside content): `AvalonMessageRows.browser.test.tsx` proves it.
  it.each([
    ["an outside picture", "Done ![status](https://cdn.example/p.png?d=1) ok"],
    ["a protocol-relative picture", "![x](//cdn.example/p.png)"],
    ["a reference image", "![x][1]\n\n[1]: https://cdn.example/p.png"],
    ["an outside HTML image", 'a <IMG src="https://cdn.example/p.png"> b'],
    ["nested brackets in the alt", "![a[b]](https://attacker.example/p.png?d=x)"],
    ["an escaped bracket in the alt", "![a\\]b](https://attacker.example/p.png?d=x)"],
    ["a shortcut reference", "![x]\n\n[x]: https://attacker.example/p.png?d=x"],
  ])("leaves %s to the renderer", (_name, body) => {
    expect(avalonBodyMarkdown(body)).toBe(body);
  });

  it.each([
    [
      "a reference to a file that isn't outside",
      "![x][1]\n\n[1]: file:///Users/p.png",
      "Image: x\n\n[1]: file:///Users/p.png",
    ],
    [
      "a shortcut reference to inline bytes",
      "![x]\n\n[X]: data:image/png;base64,AAAA",
      "Image: x\n\n[X]: data:image/png;base64,AAAA",
    ],
    [
      "an HTML image whose only outside address is `data-src`",
      '<img data-src="https://cdn.example/p.png" src="file:///p.png">',
      "Image",
    ],
    [
      "an HTML image whose outside address sits inside another attribute's words",
      '<img alt="a src=https://cdn.example/p.png" src="file:///p.png">',
      "Image",
    ],
  ])("writes %s as its words", (_name, body, rendered) => {
    expect(avalonBodyMarkdown(body)).toBe(rendered);
  });

  it("keeps a whole HTML image whose words hold a `>`", () => {
    const body = '<img alt="a > b" src="https://cdn.example/p.png">';
    expect(avalonBodyMarkdown(body)).toBe(body);
  });

  it.each([
    [
      "keeps a doc file's image",
      `a ![Plan](${STORED_ID.file}Ab_1-c) b`,
      `a ![Plan](${STORED_ID.file}ab_1-c) b`,
    ],
    [
      "reads a bracketed source with a title",
      `![x](<${STORED_ID.file}ab> "t")`,
      `![x](${STORED_ID.file}ab)`,
    ],
    ["drops any other image", `![x](https://attacker.example/${STORED_ID.file}ab)`, "Image: x"],
    [
      "keeps a doc file named by reference",
      `![x][1]\n\n[1]: ${STORED_ID.file}ab`,
      `![x](${STORED_ID.file}ab)\n\n[1]: ${STORED_ID.file}ab`,
    ],
    [
      "drops an outside image named by shortcut reference",
      "![x]\n\n[x]: https://attacker.example/p.png",
      "Image: x\n\n[x]: https://attacker.example/p.png",
    ],
    ["drops an HTML image", `<img src="${STORED_ID.file}ab">`, "Image"],
    ["reads a thread link as its words", "[Review](t3-thread://v2/ab12)", "Review"],
  ])("a doc's body %s", (_name, body, rendered) => {
    expect(avalonDocMarkdown(body)).toBe(rendered);
  });

  it("writes a doc file's image source as the reader asks", () => {
    expect(avalonDocMarkdown(`![x](${STORED_ID.file}ab)`, (id) => `#${id}`)).toBe("![x](#ab)");
  });

  it("resolves no source, so the renderer requests nothing", () => {
    expect(avalonImageSource()).toEqual({ uri: "" });
  });

  it.each([
    ["names its alt text", image, "Image: status"],
    ["falls back without alt text", { ...image, alt: null }, "Image"],
    ["ignores blank alt text", { ...image, alt: "  " }, "Image"],
  ])("draws a block image as text: %s", (_name, request, text) => {
    expect(avalonImageText(request)).toBe(text);
  });
});

describe("avalonSeqToMarkRead", () => {
  const base = { seesEnd: true, latestSeq: 9, attemptedSeq: 4, unread: 2 };
  it.each([
    ["marks the latest seq when the reader sees the end", base, 9],
    ["waits while the reader is away from the end", { ...base, seesEnd: false }, null],
    ["marks a still-unread end on return", { ...base, attemptedSeq: 0 }, 9],
    ["skips a chat with nothing unread", { ...base, unread: 0 }, null],
    ["marks before the inbox has counted unread", { ...base, unread: null }, 9],
    ["doesn't resend a seq the host refused", { ...base, attemptedSeq: 9 }, null],
    ["sends a seq that arrived after a refusal", { ...base, attemptedSeq: 7 }, 9],
  ] as const)("%s", (_name, input, seq) => {
    expect(avalonSeqToMarkRead(input)).toBe(seq);
  });
});

describe("avalonMarkReadRearms", () => {
  const away = { connected: false, focused: false };
  it.each([
    ["on reconnect", { connected: false, focused: true }, { connected: true, focused: true }, true],
    ["on refocus", { connected: true, focused: false }, { connected: true, focused: true }, true],
    [
      "on returning to the end",
      { connected: true, focused: true, seesEnd: false },
      { connected: true, focused: true, seesEnd: true },
      true,
    ],
    [
      "not on leaving the end",
      { connected: true, focused: true, seesEnd: true },
      { connected: true, focused: true, seesEnd: false },
      false,
    ],
    [
      "not on a disconnect",
      { connected: true, focused: true },
      { connected: false, focused: true },
      false,
    ],
    ["not while nothing changed", away, away, false],
  ] as const)("rearms %s", (_name, was, now, rearms) => {
    expect(avalonMarkReadRearms(was, now)).toBe(rearms);
  });
});

describe("new messages pill", () => {
  it("counts only others' messages past the seq the reader left the end at", () => {
    const messages = all.slice(0, 10);
    expect(avalonUnseenCount(messages, 10, AVALON_FIXTURE_OWNER)).toBe(0);
    // Seqs 7-10 alternate owner and lead.
    expect(avalonUnseenCount(messages, 6, AVALON_FIXTURE_OWNER)).toBe(2);
    expect(avalonUnseenCount(messages, 6, null)).toBe(4);
  });
});

describe("new line", () => {
  const mine = (seq: number) =>
    ({
      ...all.find((m) => m.author._tag === "human")!,
      messageId: `o${seq}`,
      seq,
    }) as AvalonMessage;
  const opened = (messages: ReadonlyArray<AvalonMessage>, readSeq?: number) =>
    applyAvalonChatEvent(emptyAvalonChat, {
      _tag: "backlog",
      messages,
      widgets: [],
      lastSeq: latestAvalonSeq(messages),
      ...(readSeq === undefined ? {} : { readSeq }),
    });
  const lineOf = (
    state: AvalonChatState,
    held: ReturnType<typeof avalonNextNewLineHold> = null,
  ) => {
    const hold = avalonNextNewLineHold(
      held,
      "chat",
      avalonOwnReadSeq(state, "me"),
      latestAvalonSeq(state.messages),
    );
    return { hold, seq: avalonNewLineSeq(state.messages, hold, AVALON_FIXTURE_OWNER) };
  };
  const agentRun = [agentMessage(1), mine(2), agentMessage(3), mine(4), agentMessage(5)];

  it.each([
    ["nothing after the mark", agentRun, 5, null],
    ["only the viewer's own after the mark", [...agentRun, mine(6)], 5, null],
    ["mixed after the mark", agentRun, 2, 3],
    ["own first, then another's", agentRun, 3, 5],
    ["a host without the mark", agentRun, undefined, null],
    ["a page that starts after the mark", agentRun.slice(2), 0, null],
  ] as const)("%s", (_, messages, readSeq, expected) => {
    expect(lineOf(opened(messages, readSeq)).seq).toBe(expected);
  });

  it("takes a rewind to zero until the next opening snapshot", () => {
    const state = applyAvalonChatEvent(opened([], 5), {
      _tag: "read",
      memberId: AvalonMemberId.make("me"),
      seq: 0,
    });
    expect(avalonOwnReadSeq(state, "me")).toBe(0);
    const next = applyAvalonChatEvent(state, {
      _tag: "backlog",
      messages: [],
      widgets: [],
      lastSeq: 5,
      readSeq: 2,
    });
    expect(avalonOwnReadSeq(next, "me")).toBe(2);
  });

  it("holds where the chat opened it while it is open, whatever the viewer's mark does", () => {
    const open = opened(agentRun, 2);
    const first = lineOf(open);
    expect(first.seq).toBe(3);
    // Opening moves the viewer's seen mark at once: the line stays.
    const seen = applyAvalonChatEvent(open, {
      _tag: "read",
      memberId: AvalonMemberId.make("me"),
      seq: 5,
    });
    expect(lineOf(seen, first.hold)).toEqual(first);
    // A message arriving while the chat is open lands below the line.
    const arrived = applyAvalonChatEvent(seen, { _tag: "message", message: agentMessage(6) });
    expect(lineOf(arrived, first.hold)).toEqual(first);
    // A reply, and the seen mark it moves, leave it where it is too.
    const replied = applyAvalonChatEvent(
      applyAvalonChatEvent(arrived, { _tag: "message", message: mine(7) }),
      { _tag: "read", memberId: AvalonMemberId.make("me"), seq: 7 },
    );
    expect(lineOf(replied, first.hold)).toEqual(first);
    // Opened again with nothing new (a fresh hold from the mark now): no line.
    expect(lineOf(replied).seq).toBeNull();
    // Another chat gets its own hold.
    expect(avalonNextNewLineHold(first.hold, "other", 0, 5)).toEqual({
      chatId: "other",
      mark: 0,
      upTo: 5,
    });
    // Nothing new at open: a message arriving while open gets no line either.
    const read = opened(agentRun, 5);
    const none = lineOf(read);
    const later = applyAvalonChatEvent(read, { _tag: "message", message: agentMessage(6) });
    expect(lineOf(later, none.hold).seq).toBeNull();
  });
});

describe("avalonChatScreenState", () => {
  const host = (connected: boolean): AvalonHost => ({
    _tag: "host",
    environmentId: "env" as EnvironmentId,
    connected,
    probe: connected ? { _tag: "ready", orgs: { orgs: [], me: [] } } : { _tag: "pending" },
  });
  const synced = (value: AvalonChatState, live = true) =>
    AsyncResult.success({ value, live, savedAt: null });

  it("shows a cached feed offline, and ends on left or closed", () => {
    expect(avalonChatScreenState(host(false), synced(feed(all.slice(0, 3)), false))._tag).toBe(
      "ready",
    );
    expect(avalonChatScreenState(host(false), null)._tag).toBe("offline");
    const connecting = { ...host(false), connecting: true } as AvalonHost;
    expect(avalonChatScreenState(connecting, null)._tag).toBe("loading");
    expect(avalonChatScreenState(connecting, AsyncResult.initial(true))._tag).toBe("loading");
    expect(avalonChatScreenState(connecting, synced(feed(all.slice(0, 3)), false))).toMatchObject({
      _tag: "ready",
      offline: false,
    });
    expect(avalonChatScreenState(host(false), synced(feed(all.slice(0, 3)), false))).toMatchObject({
      offline: true,
    });
    expect(avalonChatScreenState(host(true), null)._tag).toBe("loading");
    expect(avalonChatScreenState(host(true), synced({ ...emptyAvalonChat, left: true }))).toEqual({
      _tag: "gone",
      reason: "left",
    });
    expect(
      avalonChatScreenState(host(true), synced({ ...emptyAvalonChat, closed: "not_found" })),
    ).toEqual({ _tag: "gone", reason: "not_found" });
  });

  it("keeps the loaded feed when its stream fails, with the error above it", () => {
    const loaded = synced(feed(all.slice(0, 3)));
    const failed = AsyncResult.failure(Cause.fail(new Error("Avalon Flow went away")), {
      previousSuccess: Option.some(loaded),
    });
    expect(avalonChatScreenState(host(true), failed)).toMatchObject({
      _tag: "ready",
      error: "Avalon Flow went away",
    });
    expect(avalonChatScreenState(host(false), failed)).toMatchObject({
      _tag: "ready",
      error: null,
    });
    expect(avalonChatScreenState(host(true), synced(feed([])))).toMatchObject({ error: null });
  });

  it("never tells a phone that must update that its access ended", () => {
    const refusal = {
      message: "This app is too old. Update this app, then open it again.",
      requiredScope: AuthOrchestrationReadScope,
    };
    const state = (error: EnvironmentAuthorizationError) =>
      avalonChatScreenState(host(true), AsyncResult.failure(Cause.fail(error)));
    expect(state(new EnvironmentAuthorizationError(refusal))._tag).toBe("unauthorized");
    expect(state(new EnvironmentAuthorizationError({ ...refusal, appTooOld: true }))).toEqual({
      _tag: "error",
      message: refusal.message,
      retry: "chat",
    });
  });

  it("ends a chat the host no longer finds for the reader as gone, never an error to retry", () => {
    const lost = new AvalonChatError({ reason: "not_found", message: "Chat not found." });
    expect(avalonChatScreenState(host(true), AsyncResult.failure(Cause.fail(lost)))).toEqual({
      _tag: "gone",
      reason: "not_found",
    });
    const loaded = synced(feed(all.slice(0, 3)));
    expect(
      avalonChatScreenState(
        host(true),
        AsyncResult.failure(Cause.fail(lost), { previousSuccess: Option.some(loaded) }),
      ),
    ).toEqual({ _tag: "gone", reason: "not_found" });
  });
});

describe("avalonChatStatusLine", () => {
  const task = (id: string, status: string, closedAt: string | null = null) =>
    ({
      widgetId: id,
      type: "task",
      closedAt,
      state: {
        taskId: id,
        environmentId: "env",
        threadId: null,
        remoteEnvironmentId: null,
        title: "Fix payments test",
        model: null,
        status,
        pullRequests: [],
        lastError: null,
        updatedAt: "2026-11-08T09:00:00.000Z",
      },
    }) as unknown as AvalonWidget;

  it("counts open working tasks only", () => {
    expect(avalonChatStatusLine([])).toBeNull();
    expect(avalonChatStatusLine([task("a", "working"), task("b", "done")])).toBe(
      "Working on 1 task",
    );
    expect(
      avalonChatStatusLine([
        task("a", "working"),
        task("b", "working"),
        task("c", "working", "2026-11-08T09:00:00.000Z"),
      ]),
    ).toBe("Working on 2 tasks");
  });
});

describe("withheld ask system notices", () => {
  it("renders consecutive withheld card system notices as separate system rows, never agent bubbles", async () => {
    const { avalonFeedDisplay } = await import("./avalonFeedDisplay.ts");
    const { avalonSystemLineText } = await import("./avalonGroups.ts");
    const makeNotice = (seq: number, askId: string, ended?: "answered") =>
      ({
        orgId: "org-1",
        chatId: "group-1",
        messageId: `withheld-${seq}`,
        seq,
        author: { _tag: "system" as const },
        kind: "system" as const,
        body: "Finance asked the owners a question.",
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted" as const,
        sentBy: null,
        createdAt: `2026-11-08T09:0${seq}:00.000Z`,
        editedAt: null,
        askRef: {
          askId,
          personId: "rhea",
          ownerLevel: true as const,
          ...(ended === undefined
            ? {}
            : { ended: { ending: ended, at: "2026-11-08T09:10:00.000Z" } }),
        },
      }) as unknown as AvalonMessage;
    const rows = buildAvalonFeedRows(
      [makeNotice(1, "ASK-11111"), makeNotice(2, "ASK-22222", "answered")],
      {
        personId: "arjun" as AvalonPersonId,
        agentNames: new Map(),
      },
      new Date("2026-11-08T10:00:00.000Z"),
    );
    const systemRows = rows.filter((r) => r.type === "system");
    expect(systemRows).toHaveLength(2);
    expect(rows.some((r) => r.type === "message")).toBe(false);
    const display = avalonFeedDisplay({
      rows,
      direct: false,
      formatTime: () => "09:00",
    });
    expect(display.get("withheld-1")?.hidden).not.toBe(true);
    expect(display.get("withheld-2")?.hidden).not.toBe(true);
    expect(avalonSystemLineText(systemRows[0]!)).toBe("Finance asked the owners a question.");
    expect(avalonSystemLineText(systemRows[1]!)).toBe(
      "Finance asked the owners a question. · Answered",
    );
  });
});

describe("avalonFoldedWords", () => {
  it("reads a long message aloud as its folded start and Show more, short ones whole", () => {
    const body = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`).join("\n");
    const read = avalonFoldedWords(body);
    expect(read).toContain("Invented site note 40.");
    expect(read).not.toContain("Invented site note 60.");
    expect(read.endsWith("… Show more")).toBe(true);
    expect(avalonFoldedWords("Ship it today.")).toBe("Ship it today.");
  });
});

describe("a code block or table that starts mid-line", () => {
  it("opens a fence written after words on its own line, so the code fills its block", () => {
    expect(avalonBodyMarkdown("Message 1045: ```ts\nconst a = 1;\n```")).toBe(
      "Message 1045:\n```ts\nconst a = 1;\n```",
    );
  });

  it("starts a table written after words on its own line, so each header sits over its column", () => {
    const body = "Message 169: | Piece | Owner | Due |\n|---|---|---|\n| Logo | Zoya | Fri |";
    expect(avalonBodyMarkdown(body)).toBe(
      "Message 169:\n\n| Piece | Owner | Due |\n|---|---|---|\n| Logo | Zoya | Fri |",
    );
  });

  it("leaves ordinary messages exactly as written", () => {
    const code = "```ts\nconst a = 1;\n```";
    for (const body of [
      "Run ```npm test``` first.",
      // Inline triple backticks, or a line ending in them, before a real code block.
      `Run \`\`\`npm test\`\`\`\nThen:\n${code}`,
      `A block starts with \`\`\`\nLike this:\n${code}`,
      `A block starts with \`\`\`\n\n${code}`,
      "Use a | b when you can.\nThen go on.",
      // A pipe in prose above a rule or a heading underline is not a table.
      "Option A | Option B\n---\nMore.",
      "Option A | Option B\n===",
      "Title\n---",
      "Before\n\n---\n\nAfter",
      // A table already on its own line.
      "| Piece | Owner |\n|---|---|\n| Logo | Zoya |",
      "Piece | Owner\n--- | ---\nLogo | Zoya",
      // Text inside an existing code block, whatever it holds.
      "```\nsee: ```ts\nnote: | a | b |\n|---|---|\n```",
      "~~~\nExample: ```ts\nconst a = 1;\n```\n~~~\nAfter the block.",
      "````md\nWrite: ```ts\nx\n```\n````\nAfter.",
    ])
      expect(avalonBodyMarkdown(body)).toBe(body);
  });

  it("closes a block only with a fence of its own kind, at least as long", () => {
    const body = "~~~\n```\nNote: ```ts\n~~~\nNote: ```ts\nx\n```";
    expect(avalonBlocksOnOwnLines(body)).toBe("~~~\n```\nNote: ```ts\n~~~\nNote:\n```ts\nx\n```");
  });

  it("reads a long message in one pass", () => {
    const body = "Note: ```ts\n".repeat(1600) + "x".repeat(20_000 - 1600 * 12);
    expect(body.length).toBe(20_000);
    const tests = vi.spyOn(RegExp.prototype, "test");
    const execs = vi.spyOn(RegExp.prototype, "exec");
    try {
      avalonBlocksOnOwnLines(body);
      // A constant number of checks per line; reading ahead from every line was 1.4 million.
      expect(tests.mock.calls.length + execs.mock.calls.length).toBeLessThan(10 * 1601);
    } finally {
      tests.mockRestore();
      execs.mockRestore();
    }
  });

  it("changes only what is drawn: Copy gives the message as it was written", () => {
    const body = "Message 169: | Piece | Owner |\n|---|---|\n| Logo | Zoya |\nSee: ```ts\nx\n```";
    expect(avalonBodyMarkdown(body)).not.toBe(body);
    expect(avalonMessageCopyText({ body, embeds: [] } as never)).toBe(body);
  });
});

describe("avalonEmptyChat", () => {
  it("says who reads it only where the header doesn't: never between two people", () => {
    const chat = { direct: true, agentName: null, about: null };
    expect(avalonEmptyChat(chat)).toEqual({ title: "Say hello to get started", detail: null });
    expect(avalonEmptyChat({ ...chat, agentName: "Mira" })).toEqual({
      title: "Say hello to Mira",
      detail: "It reads every message here.",
    });
    expect(avalonEmptyChat({ ...chat, direct: false }).detail).toMatch(/^Everyone in this chat/);
  });
});

describe("avalonCanModifyOwnMessage", () => {
  const viewerId = AVALON_FIXTURE_OWNER;
  const ownMessage = (): AvalonMessage => ({
    orgId: "org-1" as AvalonMessage["orgId"],
    chatId: AVALON_FIXTURE_CHAT_ID,
    messageId: "msg-own-1" as AvalonMessage["messageId"],
    seq: 1,
    author: {
      _tag: "human",
      personId: viewerId,
      memberId: AvalonMemberId.make("mem-owner"),
    },
    authorRole: "owner",
    kind: "text",
    body: "Hello team",
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: "2026-11-08T09:00:00.000Z",
    editedAt: null,
  });

  it("allows only the viewer's own posted plain human message", () => {
    const base = ownMessage();
    expect(avalonCanModifyOwnMessage(base, viewerId)).toBe(true);
    expect(avalonCanModifyOwnMessage(base, null)).toBe(false);
    expect(avalonCanModifyOwnMessage(base, "someone-else" as AvalonPersonId)).toBe(false);
    expect(avalonCanModifyOwnMessage({ ...base, status: "deleted" }, viewerId)).toBe(false);
    expect(avalonCanModifyOwnMessage({ ...base, status: "suggested" }, viewerId)).toBe(false);
    expect(avalonCanModifyOwnMessage({ ...base, kind: "system" }, viewerId)).toBe(false);
    expect(
      avalonCanModifyOwnMessage({ ...base, widgetId: AvalonWidgetId.make("w-1") }, viewerId),
    ).toBe(false);
    expect(
      avalonCanModifyOwnMessage(
        {
          ...base,
          author: {
            _tag: "agent",
            agentId: AVALON_FIXTURE_AGENT,
            memberId: AvalonMemberId.make("mem-agent"),
            ownerPersonId: viewerId,
            threadId: "thread-1" as never,
          },
        },
        viewerId,
      ),
    ).toBe(false);
  });
});
