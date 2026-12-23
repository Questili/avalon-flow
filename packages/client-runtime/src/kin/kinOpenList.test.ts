// oxlint-disable effecttsgo/global-date -- Fixtures read due days against a fixed date.
import {
  KinAgentId,
  KinChatId,
  KinMessageId,
  KinWakeupId,
  type KinChatSummary,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type KinOpenRead,
  type KinOpenRow,
  type KinPulseFact,
  type KinWaitingItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { kinAttention } from "./kinAttention.ts";
import { type KinInboxState, selectKinInboxView } from "./kinInboxModel.ts";
import {
  kinInboxWithOpen,
  kinOpenAttention,
  kinOpenShown,
  kinOpenTasksCount,
} from "./kinOpenList.ts";
import { kinWaitingBannerView, kinWaitingRowView } from "./kinScreenState.ts";

// Ambermill, invented: Rhea owns it; Zoya is a teammate.
const orgId = KinOrgId.make("ambermill");
const rhea = KinPersonId.make("rhea");
const zoya = KinPersonId.make("zoya");
const asOf = DateTime.makeUnsafe(Date.UTC(2026, 10, 24, 9));
const now = new Date(Date.UTC(2026, 10, 24, 9));
const fact = (sense: KinPulseFact["sense"], key: string, family = "work"): KinPulseFact =>
  ({
    sense,
    family,
    key: `${sense}:${key}`,
    subject: { kind: "record", key, title: `Invented ${key}`, recordId: KinRecordId.make(key) },
    scope: {},
    since: asOf,
    consequence: `${key} needs someone`,
    actor: { _tag: "owner" },
    sensitive: false,
    wake: "sweep",
    handled: null,
  }) as KinPulseFact;

const card = (id: string, minute: number, extra: Partial<KinWaitingItem> = {}): KinWaitingItem =>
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
  }) as KinWaitingItem;

const factRow = (one: KinPulseFact, late = false): KinOpenRow => ({
  id: `fact:${one.key}`,
  late,
  item: { _tag: "fact", fact: one },
});
const taskRow = (key: string, late: boolean, dueAt?: number): KinOpenRow => ({
  id: `task:${key}`,
  late,
  item: {
    _tag: "task",
    key: KinRecordKey.make(key),
    title: `Invented ${key}`,
    ...(dueAt === undefined ? {} : { dueAt: DateTime.makeUnsafe(dueAt) }),
  },
});
const waitingRow = (item: KinWaitingItem): KinOpenRow => ({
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
const list: KinOpenRead = {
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
const inbox: KinInboxState = {
  chats: [],
  waiting: [confirm, card("wait-settled", 0, { reason: "approval" }), question],
};

describe("one list behind every Needs you", () => {
  it("filters older hosts’ computer notices without hiding personal reminders or inflating the cap", () => {
    const notices = [
      card("host", 1, { messageId: KinMessageId.make("kin-reminder-failed:1") }),
      card("private", 2, { chatId: KinChatId.make("kin-notices:rhea") }),
    ];
    const personal = card("reminder", 3, { messageId: KinMessageId.make("kin-run-skipped:2") });
    expect(kinWaitingBannerView(notices)).toBeNull();
    expect(kinWaitingBannerView(notices, [{ name: "Zoya", items: [hers] }])).toEqual(
      kinWaitingBannerView([], [{ name: "Zoya", items: [hers] }]),
    );
    expect(kinWaitingBannerView([...notices, personal])?.count).toBe(1);
    const read = {
      asOf,
      counts: { needsYou: 4, waiting: 3 },
      rows: [
        ...notices,
        personal,
        { ...hers, messageId: KinMessageId.make("kin-host:others") },
      ].map(waitingRow),
    };
    const shown = kinOpenShown(read, new Set());
    expect(shown.counts).toEqual({ needsYou: 2, waiting: 1 });
    expect(shown.rows).toEqual([waitingRow(personal)]);
  });

  it("gives each surface its filter, and the counts agree with each other", () => {
    // Waiting on you, its banner and the chats it marks: the list's own cards, oldest first.
    const view = selectKinInboxView(kinInboxWithOpen(inbox, orgId, list));
    expect(view.waiting.map((item) => item.waitingId)).toEqual([
      "wait-confirm",
      "wait-question",
      "wait-draft",
    ]);
    expect(view.waitingCount).toBe(list.counts.waiting);
    expect(kinWaitingBannerView(view.waiting, view.waitsFor)?.count).toBe(list.counts.waiting);
    expect(view.waitsFor.map((group) => [group.name, group.items.length])).toEqual([["Zoya", 1]]);
    // The Tasks badge and heading: Tasks' tasks, the late one its fact stands for included, and
    // the deal fact; never the cards or the invoice.
    expect(kinOpenTasksCount(list, { ownerLevel: true, me: rhea })).toBe(5);

    // Money's own section: only its money, from the same rows.
    const money = kinAttention(kinOpenAttention({ asOf, total: 0, facts: [] }, list), {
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
    const turn = { agentId: KinAgentId.make("chief"), wakeupId: KinWakeupId.make("w1") };
    const ask = {
      ...question,
      messageId: KinMessageId.make("ask-anchor"),
      ordinaryTurnAsk: turn,
    };
    const chat: KinChatSummary = {
      orgId,
      chatId: KinChatId.make("chat-chief"),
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
      const shown = selectKinInboxView(kinInboxWithOpen({ ...inbox, chats }, orgId, read));
      expect(shown.waiting).toEqual([ask]);
      expect(shown.waitingCount).toBe(held ? 0 : 1);
      expect(shown.unreadCount).toBe(1);
      expect(shown.rows[0]).toMatchObject({ fold: "needsYou", waitingCount: 1 });
      expect(kinWaitingBannerView(shown.waiting, shown.waitsFor, chats)).toMatchObject({
        count: held ? 0 : 1,
        summary: held ? "" : "1 question",
      });
      expect(kinWaitingRowView(ask, chats, namesById)).toMatchObject({
        text: "Send it Monday?",
        asking: held ? "Asking now…" : null,
      });
    }
  });

  it("an answer leaves every place at once, and an older host's surfaces stay their own", () => {
    const shown = kinOpenShown(list, new Set([urgent.key]));
    expect(shown.counts.needsYou).toBe(list.counts.needsYou - 1);
    expect(shown.rows.some((row) => row.id === `fact:${urgent.key}`)).toBe(false);
    expect(kinOpenShown(list, new Set())).toBe(list);
    // No list from the host: Waiting on you is the inbox's, as before.
    expect(kinInboxWithOpen(inbox, orgId, undefined)).toBe(inbox);
    expect(kinInboxWithOpen(inbox, orgId, null)).toBe(inbox);
    expect(
      kinOpenTasksCount(
        { ...list, counts: { needsYou: 9, waiting: 3 } },
        {
          ownerLevel: true,
          me: rhea,
        },
      ),
    ).toBeNull();
  });

  it("keeps the inbox’s own cards where the host cut the list short", () => {
    // Cards cut past the host's cap: Waiting on you keeps the inbox's, which holds them all.
    const cut = { ...list, counts: { ...list.counts, waiting: 5 } };
    expect(kinInboxWithOpen(inbox, orgId, cut)).toBe(inbox);
  });
});
