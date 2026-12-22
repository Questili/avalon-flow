// oxlint-disable effecttsgo/global-date -- Fixtures read due days against a fixed date.
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonWakeupId,
  type AvalonChatSummary,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonOpenRead,
  type AvalonOpenRow,
  type AvalonPulseFact,
  type AvalonWaitingItem,
  STORED_ID,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { avalonAttention, avalonTasksAttention, avalonTasksBlock } from "./avalonAttention.ts";
import { type AvalonInboxState, selectAvalonInboxView } from "./avalonInboxModel.ts";
import {
  avalonInboxWithOpen,
  avalonOpenAttention,
  avalonOpenNeeds,
  avalonOpenShown,
  avalonOpenTasksCount,
} from "./avalonOpenList.ts";
import { avalonWaitingBannerView, avalonWaitingRowView } from "./avalonScreenState.ts";
import type { AvalonWorkNames } from "./avalonWork.ts";

// Ambermill, invented: Rhea owns it; Zoya is a teammate.
const orgId = AvalonOrgId.make("ambermill");
const rhea = AvalonPersonId.make("rhea");
const zoya = AvalonPersonId.make("zoya");
const asOf = DateTime.makeUnsafe(Date.UTC(2026, 10, 24, 9));
const now = new Date(Date.UTC(2026, 10, 24, 9));
const names: AvalonWorkNames = {
  people: new Map([
    [rhea, "Rhea"],
    [zoya, "Zoya Sheikh"],
  ]),
  agents: new Map([["chief", "Chief of staff"]]),
  me: rhea,
  owner: rhea,
  zone: "UTC",
};

const fact = (sense: AvalonPulseFact["sense"], key: string, family = "work"): AvalonPulseFact =>
  ({
    sense,
    family,
    key: `${sense}:${key}`,
    subject: { kind: "record", key, title: `Invented ${key}`, recordId: AvalonRecordId.make(key) },
    scope: {},
    since: asOf,
    consequence: `${key} needs someone`,
    actor: { _tag: "owner" },
    sensitive: false,
    wake: "sweep",
    handled: null,
  }) as AvalonPulseFact;

const card = (
  id: string,
  minute: number,
  extra: Partial<AvalonWaitingItem> = {},
): AvalonWaitingItem =>
  ({
    waitingId: id,
    orgId,
    personId: rhea,
    chatId: "chat-chief",
    messageId: null,
    widgetId: `g-${id}`,
    reason: "decision",
    createdAt: `2026-11-24T08:${String(minute).padStart(2, "0")}:00.000Z`,
    resolvedAt: null,
    resolution: null,
    ...extra,
  }) as AvalonWaitingItem;

const factRow = (one: AvalonPulseFact, late = false): AvalonOpenRow => ({
  id: `fact:${one.key}`,
  late,
  item: { _tag: "fact", fact: one },
});
const taskRow = (key: string, late: boolean, dueAt?: number): AvalonOpenRow => ({
  id: `task:${key}`,
  late,
  item: {
    _tag: "task",
    key: AvalonRecordKey.make(key),
    title: `Invented ${key}`,
    ...(dueAt === undefined ? {} : { dueAt: DateTime.makeUnsafe(dueAt) }),
  },
});
const waitingRow = (item: AvalonWaitingItem): AvalonOpenRow => ({
  id: `waiting:${item.waitingId}`,
  late: false,
  item: { _tag: "waiting", waiting: item },
});

const confirm = card("wait-confirm", 1, { reason: "approval" });
const question = card("wait-question", 2, { reason: "question", question: "Send it Monday?" });
const draft = card("wait-draft", 3, { card: "draft" });
const hers = card("wait-hers", 4, { personId: zoya, waitsFor: { personId: zoya, name: "Zoya" } });
const urgent = fact("task_late", "W-1");
const deal = fact("deal_quiet", "D-1");
const owedFact = fact("invoice_overdue", "INV-1", "money");

/** As the host sends it: urgent facts, money facts, late tasks, waiting, due tasks, others'. */
const list: AvalonOpenRead = {
  asOf,
  counts: { needsYou: 9, waiting: 3, tasks: 4 },
  rows: [
    factRow(urgent, true),
    factRow(deal),
    factRow(owedFact, true),
    taskRow("W-2", true, Date.UTC(2026, 10, 22, 17)),
    waitingRow(confirm),
    waitingRow(question),
    waitingRow(draft),
    taskRow("W-3", false, Date.UTC(2026, 10, 24, 17)),
    taskRow("W-4", false),
    waitingRow(hers),
  ],
};

/** An inbox from the chats stream: a card settled elsewhere is still in it, the list's isn't. */
const inbox: AvalonInboxState = {
  chats: [],
  waiting: [confirm, card("wait-settled", 0, { reason: "approval" }), question],
};

describe("one list behind every Needs you", () => {
  it("filters older hosts’ computer notices without hiding personal reminders or inflating the cap", () => {
    const notices = [
      card("host", 1, { messageId: AvalonMessageId.make(`${STORED_ID.reminderFailed}1`) }),
      card("private", 2, { chatId: AvalonChatId.make(`${STORED_ID.notices}rhea`) }),
    ];
    const personal = card("reminder", 3, {
      messageId: AvalonMessageId.make(`${STORED_ID.runSkipped}2`),
    });
    expect(avalonWaitingBannerView(notices)).toBeNull();
    expect(avalonWaitingBannerView(notices, [{ name: "Zoya", items: [hers] }])).toEqual(
      avalonWaitingBannerView([], [{ name: "Zoya", items: [hers] }]),
    );
    expect(avalonWaitingBannerView([...notices, personal])?.count).toBe(1);
    const read = {
      asOf,
      counts: { needsYou: 4, waiting: 3 },
      rows: [
        ...notices,
        personal,
        { ...hers, messageId: AvalonMessageId.make(`${STORED_ID.host}others`) },
      ].map(waitingRow),
    };
    const shown = avalonOpenShown(read, new Set());
    expect(shown.counts).toEqual({ needsYou: 2, waiting: 1 });
    expect(shown.rows).toEqual([waitingRow(personal)]);
    const listed = avalonOpenNeeds(read, {
      owed: null,
      chats: [],
      agentNames: new Map(),
      names,
      now,
    });
    expect(listed.needs.map((row) => row.id)).toEqual(["waiting:reminder"]);
    expect(listed.hidden).toBe(1);
  });

  it("gives each surface its filter, and the counts agree with each other", () => {
    // Waiting on you, its banner and the chats it marks: the list's own cards, oldest first.
    const view = selectAvalonInboxView(avalonInboxWithOpen(inbox, orgId, list));
    expect(view.waiting.map((item) => item.waitingId)).toEqual([
      "wait-confirm",
      "wait-question",
      "wait-draft",
    ]);
    expect(view.waitingCount).toBe(list.counts.waiting);
    expect(avalonWaitingBannerView(view.waiting, view.waitsFor)?.count).toBe(list.counts.waiting);
    expect(view.waitsFor.map((group) => [group.name, group.items.length])).toEqual([["Zoya", 1]]);

    // Needs attention: every row the list counts, in its order, money leading as one row.
    const listed = avalonOpenNeeds(list, {
      owed: null,
      chats: [],
      agentNames: new Map(),
      names,
      now,
    });
    const open = avalonAttention(listed.facts, { scope: { type: "all" }, names: new Map(), now });
    const split = avalonTasksAttention(open.open);
    const needs = [...(split.moneyRow === null ? [] : [split.moneyRow]), ...listed.needs];
    expect(split.rows.map((row) => row.id)).toEqual([urgent.key, deal.key]);
    expect(needs.map((row) => row.id)).toEqual([
      "attention:money",
      "task:W-2",
      "waiting:wait-confirm",
      "waiting:wait-question",
      "waiting:wait-draft",
      "task:W-3",
      "task:W-4",
    ]);
    const block = avalonTasksBlock({
      ownerLevel: true,
      onMe: new Set(),
      attention: split.rows,
      needs,
      hidden: listed.hidden,
      handled: 0,
      expanded: false,
    });
    expect(block?.total).toBe(list.counts.needsYou);
    // What waits on the viewer is never cut from the first rows.
    expect(block?.needs.filter((row) => row.kind === "waiting")).toHaveLength(3);
    expect(needs.find((row) => row.id === "task:W-2")?.detail).toMatch(/^W-2 · Late · Due /);
    expect(needs.find((row) => row.id === "task:W-4")?.detail).toBe("W-4");

    // The Tasks badge and heading: Tasks' tasks, the late one its fact stands for included, and
    // the deal fact; never the cards or the invoice.
    expect(avalonOpenTasksCount(list, { ownerLevel: true, me: rhea })).toBe(5);

    // Money's own section: only its money, from the same rows.
    const money = avalonAttention(avalonOpenAttention({ asOf, total: 0, facts: [] }, list), {
      scope: { type: "money" },
      names: new Map(),
      now,
    });
    expect(money.open.map((row) => row.id)).toEqual([owedFact.key]);

    // Each counted row is in exactly one of the parts.
    const facts = list.rows.filter((row) => row.item._tag === "fact").length;
    const tasks = list.rows.filter((row) => row.item._tag === "task").length;
    expect(facts + tasks + view.waitingCount).toBe(list.counts.needsYou);
  });

  it("keeps an asking row openable, without counting it until the turn ends", () => {
    const turn = { agentId: AvalonAgentId.make("chief"), wakeupId: AvalonWakeupId.make("w1") };
    const ask = {
      ...question,
      messageId: AvalonMessageId.make("ask-anchor"),
      ordinaryTurnAsk: turn,
    };
    const chat: AvalonChatSummary = {
      orgId,
      chatId: AvalonChatId.make("chat-chief"),
      title: "Chief of staff",
      kind: "direct",
      teamId: null,
      lastSeq: 1,
      lastMessageAt: ask.createdAt,
      createdAt: ask.createdAt,
      lastMessage: null,
      archivedAt: null,
      leadAgentId: turn.agentId,
      unread: 1,
      working: true,
      activeWakeups: [turn],
      members: [],
    };
    const read = { asOf, counts: { needsYou: 1, waiting: 1 }, rows: [waitingRow(ask)] };
    const namesById = new Map();
    for (const held of [true, false]) {
      const chats = [held ? chat : { ...chat, working: false, activeWakeups: undefined }];
      const shown = selectAvalonInboxView(avalonInboxWithOpen({ ...inbox, chats }, orgId, read));
      expect(shown.waiting).toEqual([ask]);
      expect(shown.waitingCount).toBe(held ? 0 : 1);
      expect(shown.unreadCount).toBe(1);
      expect(shown.rows[0]).toMatchObject({ fold: "needsYou", waitingCount: 1 });
      expect(avalonWaitingBannerView(shown.waiting, shown.waitsFor, chats)).toMatchObject({
        count: held ? 0 : 1,
        summary: held ? "" : "1 question",
      });
      expect(avalonWaitingRowView(ask, chats, namesById)).toMatchObject({
        text: "Send it Monday?",
        asking: held ? "Asking now…" : null,
      });
      const listed = avalonOpenNeeds(read, {
        owed: null,
        chats,
        agentNames: namesById,
        names,
        now,
      });
      expect(listed.hidden).toBe(0);
      const block = avalonTasksBlock({
        ownerLevel: true,
        onMe: new Set(),
        attention: [],
        needs: listed.needs,
        hidden: listed.hidden,
        handled: 0,
        expanded: true,
      });
      expect(block?.total).toBe(held ? 0 : 1);
      expect(block?.needs).toMatchObject([
        {
          detail: "Send it Monday?",
          asking: held ? "Asking now…" : null,
          open: { type: "chat", chatId: chat.chatId, messageId: ask.messageId },
        },
      ]);
    }
  });

  it("an answer leaves every place at once, and an older host's surfaces stay their own", () => {
    const shown = avalonOpenShown(list, new Set([urgent.key]));
    expect(shown.counts.needsYou).toBe(list.counts.needsYou - 1);
    expect(shown.rows.some((row) => row.id === `fact:${urgent.key}`)).toBe(false);
    const listed = avalonOpenNeeds(shown, {
      owed: null,
      chats: [],
      agentNames: new Map(),
      names,
      now,
    });
    expect(listed.hidden).toBe(0);
    expect(avalonOpenShown(list, new Set())).toBe(list);
    // No list from the host: Waiting on you is the inbox's, as before.
    expect(avalonInboxWithOpen(inbox, orgId, undefined)).toBe(inbox);
    expect(avalonInboxWithOpen(inbox, orgId, null)).toBe(inbox);
    expect(
      avalonOpenTasksCount(
        { ...list, counts: { needsYou: 9, waiting: 3 } },
        {
          ownerLevel: true,
          me: rhea,
        },
      ),
    ).toBeNull();
  });

  it("counts what the host counted past the rows it sent, and says so", () => {
    const capped = { ...list, counts: { ...list.counts, needsYou: 250 } };
    const listed = avalonOpenNeeds(capped, {
      owed: null,
      chats: [],
      agentNames: new Map(),
      names,
      now,
    });
    expect(listed.hidden).toBe(250 - 9);
    // Cards cut past the host's cap: Waiting on you keeps the inbox's, which holds them all.
    const cut = { ...list, counts: { ...list.counts, waiting: 5 } };
    expect(avalonInboxWithOpen(inbox, orgId, cut)).toBe(inbox);
  });
});
