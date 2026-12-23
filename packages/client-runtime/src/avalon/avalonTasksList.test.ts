// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonWidgetId,
  avalonWorkHandedBackOpen,
  avalonWorkMoveUnder,
  type AvalonPulseFact,
  type AvalonRecord,
  type AvalonRecordDetail,
  type AvalonWorkMoveCard,
  type AvalonWorkRowMove,
  type AvalonWorkSummary,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { avalonEntryFacts } from "./avalonAttention.ts";
import { avalonMayHaveGoneLine } from "./avalonChoicePresentation.ts";
import { avalonRecordMove } from "./avalonTaskRecord.ts";
import {
  AVALON_PERSON_TASKS,
  avalonNeedsYouCount,
  avalonPersonTasksCount,
  avalonTaskLine,
  avalonTaskFilter,
  avalonTaskRowMenu,
  avalonTaskRowMenuPick,
  avalonTasksNarrowedTo,
  avalonTasksExcludeMine,
  avalonTasksScope,
  avalonTasksScoped,
  avalonTasksScopeTotals,
  avalonTasksSharedAbout,
  avalonTaskStep,
  avalonTaskRowStep,
  avalonTaskStepStatusShown,
  avalonTasksByMove,
  avalonTasksDealFacts,
  avalonTasksDealFactsOf,
  avalonTaskFilterProjects,
  avalonTasksGroupedBy,
  avalonTasksMostUrgent,
  avalonTasksOnCount,
  avalonTasksTick,
  avalonTasksTickedShown,
  avalonTasksWithFacts,
  avalonTasksWithTicked,
  avalonTaskAudienceWord,
  type AvalonTaskTicked,
} from "./avalonTasksList.ts";
import type { AvalonWorkNotice } from "./avalonWorkChanges.ts";
import {
  AVALON_WORK_DEFAULT_FILTER,
  avalonWorkOverview,
  avalonWorkRow,
  type AvalonWorkFilter,
  type AvalonWorkNames,
  type AvalonWorkRef,
} from "./avalonWork.ts";

// Ambermill, invented: owner Rhea; Meera, Zoya; agents Chief of staff and Finance.
const rhea = { _tag: "person", personId: AvalonPersonId.make("ambermill-rhea") } as const;
const meera = { _tag: "person", personId: AvalonPersonId.make("ambermill-meera") } as const;
const zoya = { _tag: "person", personId: AvalonPersonId.make("ambermill-zoya") } as const;
const chief = { _tag: "agent", agentId: AvalonAgentId.make("ambermill-chief") } as const;
const names: AvalonWorkNames = {
  people: new Map([
    [rhea.personId, "Rhea"],
    [meera.personId, "Meera Rao"],
    [zoya.personId, "Zoya"],
  ]),
  agents: new Map([[chief.agentId, "Chief of staff"]]),
  me: rhea.personId,
  owner: rhea.personId,
  zone: "UTC",
};
const asZoya: AvalonWorkNames = { ...names, me: zoya.personId };
const now = new Date("2026-11-18T09:00:00.000Z");

const row = (key: string, patch: Partial<AvalonRecord> = {}): AvalonRecord => ({
  recordId: AvalonRecordId.make(`rec-${key}`),
  orgId: AvalonOrgId.make("ambermill"),
  key,
  title: `Invented task ${key}`,
  state: "open",
  waitingOn: null,
  owner: rhea,
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-01T09:00:00.000Z",
  closedAt: null,
  ...patch,
});
const late = (due: string) => ({ late: true, dueAt: due });
const card = (patch: Partial<AvalonWorkMoveCard> = {}): AvalonWorkMoveCard => ({
  kind: "send",
  chatId: AvalonChatId.make("ambermill-chat"),
  messageId: AvalonMessageId.make("ambermill-message"),
  widgetId: AvalonWidgetId.make("ambermill-card"),
  preview: "To accounts@orbit.invalid: October invoice",
  files: [],
  at: "2026-11-18T08:00:00.000Z",
  revision: 2,
  options: [
    { optionId: "cancel", label: "Cancel", kind: "no" },
    { optionId: "confirm", label: "Confirm", kind: "yes" },
  ],
  ...patch,
});
const detail = (patch: Partial<AvalonRecordDetail>): AvalonRecordDetail => ({
  ...row("W-1"),
  notes: "",
  source: { chatId: null, messageId: null },
  assignedBy: null,
  assignedAt: null,
  createdBy: rhea,
  links: [],
  changes: [],
  ...patch,
});

describe("whose move a task is (avalonRecordMove, the rule Tasks and the record share)", () => {
  it.each([
    ["a draft waits on you about it", detail({ owner: chief, waiting: card() }), true, "needsYou"],
    ["you hold it", detail({ owner: rhea }), true, "needsYou"],
    [
      "it waits on you",
      detail({ owner: meera, state: "waiting", waitingOn: rhea }),
      true,
      "needsYou",
    ],
    [
      "you hold it and it waits on you",
      detail({ state: "waiting", waitingOn: rhea }),
      true,
      "needsYou",
    ],
    [
      "someone holds it and it waits on them",
      detail({ owner: meera, createdBy: meera, state: "waiting", waitingOn: meera }),
      true,
      "rest",
    ],
    [
      "you hold it and it waits on someone",
      detail({ state: "waiting", waitingOn: meera }),
      true,
      "waiting",
    ],
    [
      "you hold it, it waits on someone, and it is late",
      detail({ state: "waiting", waitingOn: meera, ...late("2026-11-10T00:00:00.000Z") }),
      true,
      "needsYou",
    ],
    ["you asked someone", detail({ owner: meera }), true, "waiting"],
    [
      "you asked someone and it is late",
      detail({ owner: meera, ...late("2026-11-10T00:00:00.000Z") }),
      true,
      "needsYou",
    ],
    ["someone else's own", detail({ owner: meera, createdBy: meera }), true, "rest"],
    ["you are on it", detail({ owner: meera, createdBy: meera, alsoOn: [rhea] }), true, "waiting"],
    [
      "you are on it and it is late",
      detail({
        owner: meera,
        createdBy: meera,
        alsoOn: [rhea],
        ...late("2026-11-10T00:00:00.000Z"),
      }),
      true,
      "needsYou",
    ],
    [
      "an agent's suggestion, for the owner level",
      detail({ owner: chief, createdBy: chief, confirmed: false }),
      true,
      "needsYou",
    ],
    [
      "an agent's suggestion, for a teammate",
      detail({ owner: chief, createdBy: chief, confirmed: false }),
      false,
      "rest",
    ],
    ["closed", detail({ state: "done" }), true, null],
  ] as const)("%s", (_name, item, ownerLevel, expected) => {
    expect(avalonRecordMove(item, names, ownerLevel)).toBe(expected);
  });
});

describe("avalonWorkMoveUnder: Needs you holds only the coming week, what is late and what asks you", () => {
  const at = now.getTime();
  const inDays = (days: number) => new Date(at + days * 24 * 60 * 60 * 1000).toISOString();
  const under = (
    record: AvalonRecord,
    extra: { card?: boolean; ownerLevel?: boolean; askedToday?: boolean } = {},
  ) =>
    avalonWorkMoveUnder(
      {
        state: record.state,
        owner: record.owner,
        waitingOn: record.waitingOn,
        late: record.late,
        confirmed: record.confirmed,
        askedBy: null,
        givenBy: record.givenBy ?? null,
        card: extra.card ?? false,
        handedBackOpen: avalonWorkHandedBackOpen(
          record.handedBack === undefined ? null : Date.parse(record.handedBack.at),
          Date.parse(record.updatedAt),
        ),
        askedToday: extra.askedToday ?? false,
        dueMs: record.dueAt === null ? null : Date.parse(record.dueAt),
      },
      { personId: rhea.personId, ownerLevel: extra.ownerLevel ?? true },
      at,
    );
  it.each([
    ["due in 6 days stays", row("A", { dueAt: inDays(6) }), {}, null],
    ["due in 32 days is coming up", row("B", { dueAt: inDays(32) }), {}, "comingUp"],
    ["no date is its own group", row("C"), {}, "noDate"],
    ["a card waiting on you stays", row("D", { dueAt: inDays(32) }), { card: true }, null],
    ["late never leaves", row("E", late(inDays(-2))), {}, null],
    ["a suggestion to keep stays", row("F", { dueAt: inDays(32), confirmed: false }), {}, null],
    [
      "waiting on you stays",
      row("G", { owner: meera, state: "waiting", waitingOn: rhea, dueAt: inDays(32) }),
      {},
      null,
    ],
    ["someone else's is not moved", row("H", { owner: meera, givenBy: rhea }), {}, null],
    // A hand-back and a nudge ask the holder something: they stay until acted on, or today.
    [
      "undated and handed back to you stays",
      row("I", { handedBack: { by: meera, at: inDays(-1) }, updatedAt: inDays(-1) }),
      {},
      null,
    ],
    [
      "handed back, then changed since, follows the plain rule",
      row("J", { handedBack: { by: meera, at: inDays(-1) }, updatedAt: inDays(-0.5) }),
      {},
      "noDate",
    ],
    [
      "due in 32 days, asked today where it stands, stays",
      row("K", { dueAt: inDays(32) }),
      { askedToday: true },
      null,
    ],
  ] as const)("%s", (_name, record, extra, expected) => {
    expect(under(record, extra)).toBe(expected);
  });
});

describe("avalonTasksByMove", () => {
  const groups = (items: ReturnType<typeof avalonTasksByMove>) =>
    items.map((item) =>
      item.type === "heading"
        ? `${item.title} ${item.count ?? "-"}`
        : item.type === "task"
          ? item.key
          : item.type,
    );

  it("places and orders rows itself on an older host: late, then soonest due, then no date", () => {
    const records = [
      row("A"),
      row("B", { dueAt: "2026-11-20T00:00:00.000Z" }),
      row("C", late("2026-11-15T00:00:00.000Z")),
      row("D", { owner: meera, givenBy: rhea }),
      row("E", { owner: zoya }),
      row("F", late("2026-11-12T00:00:00.000Z")),
    ];
    expect(
      groups(
        avalonTasksByMove({
          records,
          moves: new Map(),
          counts: null,
          needsYou: null,
          ownerLevel: true,
          names,
          read: true,
        }),
      ),
    ).toEqual([
      "Waiting on you -",
      "F",
      "C",
      "B",
      "A",
      "Waiting on others -",
      "D",
      "Rest of the team -",
      "E",
    ]);
    // Mine leaves the rest of the team's tasks to Team, and folds what waits on others below the
    // reader's own work until it is opened.
    const mine = (delegatedOpen: boolean) =>
      groups(
        avalonTasksByMove({
          records,
          moves: new Map(),
          counts: null,
          needsYou: null,
          ownerLevel: true,
          names,
          read: true,
          mine: true,
          delegatedOpen,
        }),
      );
    expect(mine(false)).toEqual(["Waiting on you -", "F", "C", "B", "A", "Waiting on others 1"]);
    expect(mine(true).slice(-2)).toEqual(["Waiting on others 1", "D"]);
  });

  it("puts Mine's own work first and keeps what waits on others folded under it", () => {
    const records = [row("L", late("2026-11-15T00:00:00.000Z")), row("D"), row("F"), row("N")];
    const moves = new Map<string, AvalonWorkRowMove>([
      ["L", { key: "L", group: "needsYou" }],
      ["D", { key: "D", group: "waiting" }],
      ["F", { key: "F", group: "needsYou", under: "comingUp" }],
      ["N", { key: "N", group: "needsYou", under: "noDate" }],
    ]);
    const counts = { needsYou: 1, waiting: 1, rest: 3, doneRecently: 0, noDate: 1, comingUp: 1 };
    const mine = (delegatedOpen?: boolean) =>
      avalonTasksByMove({
        records,
        moves,
        counts,
        needsYou: 1,
        ownerLevel: true,
        names,
        read: true,
        mine: true,
        ...(delegatedOpen === undefined ? {} : { delegatedOpen }),
      });
    expect(groups(mine())).toEqual([
      "Waiting on you 1",
      "L",
      "Coming up 1",
      "F",
      "No date 1",
      "N",
      "Waiting on others 1",
    ]);
    expect(mine().find((item) => item.key === "group:waiting")).toMatchObject({
      fold: { open: false },
    });
    expect(groups(mine(true)).slice(-2)).toEqual(["Waiting on others 1", "D"]);
    expect(mine(true).find((item) => item.key === "group:waiting")).toMatchObject({
      fold: { open: true },
    });
  });

  it("says all clear above folded work waiting on others when nothing of the reader's is open", () => {
    const items = avalonTasksByMove({
      records: [row("D")],
      moves: new Map([["D", { key: "D", group: "waiting" }]]),
      counts: { needsYou: 0, waiting: 1, rest: 0, doneRecently: 0, noDate: 0, comingUp: 0 },
      needsYou: 0,
      ownerLevel: true,
      names,
      read: true,
      mine: true,
    });
    expect(groups(items)).toEqual(["Waiting on you 0", "clear", "Waiting on others 1"]);
  });

  it.each([
    ["UTC", ["U", "V", "B", "X", "A"]],
    // In Auckland V falls due the next day, so it no longer leads B's.
    ["Pacific/Auckland", ["U", "B", "V", "X", "A"]],
  ] as const)("an urgent task leads its own due day where the company is (%s)", (zone, order) => {
    const records = [
      row("A"),
      row("B", { dueAt: "2026-11-20T00:00:00.000Z" }),
      row("U", { dueAt: "2026-11-20T09:00:00.000Z", urgent: true }),
      row("V", { dueAt: "2026-11-20T12:00:00.000Z", urgent: true }),
      row("X", { urgent: true }),
    ];
    const items = avalonTasksByMove({
      records,
      moves: new Map(),
      counts: null,
      needsYou: null,
      ownerLevel: true,
      names: { ...names, zone },
      read: true,
    });
    expect(groups(items)).toEqual(["Waiting on you -", ...order]);
    // Its flag is on its row; urgent alone puts nothing else in Needs you.
    expect(avalonTaskLine(records[2]!, names, now).urgent).toBe(true);
    expect(avalonTaskLine(records[1]!, names, now).urgent).toBe(false);
  });

  it("keeps host order and counts without an empty group above real tasks", () => {
    const records = [row("D", { owner: meera }), row("E", { owner: zoya })];
    const moves = new Map<string, AvalonWorkRowMove>([
      ["D", { key: "D", group: "waiting" }],
      ["E", { key: "E", group: "rest" }],
    ]);
    const counts = { needsYou: 0, waiting: 60, rest: 1, doneRecently: 16 };
    expect(
      groups(
        avalonTasksByMove({
          records,
          moves,
          counts,
          needsYou: 0,
          ownerLevel: true,
          names,
          read: true,
        }),
      ),
    ).toEqual(["Waiting on others 60", "D", "Rest of the team 1", "E", "done"]);
    const mine = {
      records: [records[1]!],
      moves,
      counts: { ...counts, waiting: 0 },
      needsYou: 0,
      ownerLevel: true,
      names,
      read: true,
      mine: true,
    };
    expect(groups(avalonTasksByMove(mine))).toEqual(["Waiting on you 0", "clear", "done"]);
    expect(groups(avalonTasksByMove({ ...mine, needsYou: 1 }))).toEqual([
      "Waiting on you 1",
      "done",
    ]);
    // Nothing read yet, as offline before the first answer: no group, so not all clear either.
    expect(
      avalonTasksByMove({
        records: [],
        moves: new Map(),
        counts: null,
        needsYou: null,
        ownerLevel: true,
        names,
        read: false,
      }),
    ).toEqual([]);
  });

  it("draws your own undated tasks under Needs you and far-off ones after Waiting, uncounted", () => {
    const records = [
      row("L", late("2026-11-15T00:00:00.000Z")),
      row("N"),
      row("D", { owner: meera }),
      row("F", { dueAt: "2026-12-20T00:00:00.000Z" }),
      row("E", { owner: zoya }),
    ];
    const moves = new Map<string, AvalonWorkRowMove>([
      ["L", { key: "L", group: "needsYou" }],
      ["N", { key: "N", group: "needsYou", under: "noDate" }],
      ["D", { key: "D", group: "waiting" }],
      ["F", { key: "F", group: "needsYou", under: "comingUp" }],
      ["E", { key: "E", group: "rest" }],
    ]);
    const counts = { needsYou: 1, waiting: 1, rest: 1, doneRecently: 0, noDate: 4, comingUp: 2 };
    expect(
      groups(
        avalonTasksByMove({
          records,
          moves,
          counts,
          needsYou: 1,
          ownerLevel: true,
          names,
          read: true,
        }),
      ),
    ).toEqual([
      "Waiting on you 1",
      "L",
      "Waiting on others 1",
      "D",
      "Coming up 2",
      "F",
      "No date 4",
      "N",
      "Rest of the team 1",
      "E",
    ]);
  });

  it("puts dated tasks before undated ones, and heads no group the page holds none of", () => {
    // The host's first page ran out inside No date: Coming up is counted but none of its rows came
    // yet, so it draws nothing until Show more brings them. Waiting on others stays as its fold.
    const records = [row("L", late("2026-11-15T00:00:00.000Z")), row("N"), row("M")];
    const moves = new Map<string, AvalonWorkRowMove>([
      ["L", { key: "L", group: "needsYou" }],
      ["N", { key: "N", group: "needsYou", under: "noDate" }],
      ["M", { key: "M", group: "needsYou", under: "noDate" }],
    ]);
    const counts = { needsYou: 1, waiting: 5, rest: 0, doneRecently: 0, noDate: 310, comingUp: 1 };
    expect(
      groups(
        avalonTasksByMove({
          records,
          moves,
          counts,
          needsYou: 1,
          ownerLevel: true,
          names,
          read: true,
          mine: true,
        }),
      ),
    ).toEqual(["Waiting on you 1", "L", "No date 310", "N", "M", "Waiting on others 5"]);
  });

  it("gives a teammate their projects and the line on what they see", () => {
    const moves = new Map<string, AvalonWorkRowMove>([["K", { key: "K", group: "rest" }]]);
    const counts = { needsYou: 2, waiting: 0, rest: 1, doneRecently: 0 };
    expect(
      groups(
        avalonTasksByMove({
          records: [row("K", { owner: chief })],
          moves,
          counts,
          needsYou: 2,
          ownerLevel: false,
          names: asZoya,
          read: true,
        }),
      ),
    ).toEqual(["Waiting on you 2", "Your projects 1", "K", "foot"]);
  });
});

describe("a ticked row stays in its place while its Undo can be reached", () => {
  const moves = new Map<string, AvalonWorkRowMove>([
    ["A", { key: "A", group: "needsYou" }],
    ["B", { key: "B", group: "needsYou" }],
    ["C", { key: "C", group: "needsYou" }],
  ]);
  const counts = { needsYou: 3, waiting: 0, rest: 0, doneRecently: 0 };
  const listed = (records: ReadonlyArray<AvalonRecord>) =>
    avalonTasksByMove({ records, moves, counts, needsYou: 3, ownerLevel: true, names, read: true });
  const shape = (items: ReturnType<typeof listed>) =>
    items.flatMap((item) =>
      item.type === "task"
        ? [
            `${item.key}:${item.record.state}${item.ticked ? "~" : ""}${item.first ? "^" : ""}${item.last ? "$" : ""}`,
          ]
        : [],
    );
  const done = (record: AvalonRecord): AvalonRecord => ({ ...record, state: "done" });
  const notice: AvalonWorkNotice = {
    key: "A",
    kind: "saved",
    text: "Marked done.",
    undo: { type: "state", state: "open", waitingOn: null },
  };

  it("holds a ticked row under the line it sat under once the host drops it, then lets it go", () => {
    const before = listed([row("A"), row("B"), row("C")]);
    const first = avalonTasksTick({
      held: [],
      items: before,
      key: "B",
      action: { type: "state", state: "done" },
      notice: null,
    });
    expect(first.undo).toBe(false);
    // The host's next read leaves B out: without the hold, C would slide up under the thumb.
    const after = listed([row("A"), row("C")]);
    expect(shape(after)).toEqual(["A:open^", "C:open$"]);
    const held = avalonTasksTickedShown(first.ticked, { pending: {} }, { ...notice, key: "B" });
    expect(shape(avalonTasksWithTicked(after, held, done))).toEqual([
      "A:open^",
      "B:done~",
      "C:open$",
    ]);
    // A second quick tick holds both, each in its own place.
    const second = avalonTasksTick({
      held,
      items: avalonTasksWithTicked(after, held, done),
      key: "C",
      action: { type: "state", state: "done" },
      notice: null,
    });
    const both = avalonTasksTickedShown(second.ticked, { pending: { C: { state: "done" } } }, null);
    expect(shape(avalonTasksWithTicked(listed([row("A")]), both, done))).toEqual([
      "A:open^",
      "B:done~",
      "C:done~$",
    ]);
    // The Undo bar went: nothing is held, and the rows leave together.
    expect(avalonTasksTickedShown(second.ticked, { pending: {} }, null)).toEqual([]);
  });

  it("holds the last task's group until Undo goes away, without an all-clear", () => {
    const { ticked } = avalonTasksTick({
      held: [],
      items: listed([row("A")]),
      key: "A",
      action: { type: "state", state: "done" },
      notice: null,
    });
    const refresh = (held: typeof ticked, other: boolean) => {
      const items = avalonTasksByMove({
        records: other ? [row("B")] : [],
        moves: new Map([["B", { key: "B", group: "waiting" }]]),
        counts: { ...counts, needsYou: 0, waiting: other ? 1 : 0 },
        needsYou: 0,
        ownerLevel: true,
        names,
        read: true,
        held,
      });
      return avalonTasksWithTicked(items, held, done).map((item) => item.key);
    };
    expect(refresh(ticked, true)).toEqual(["group:needsYou", "A", "group:waiting", "B"]);
    expect(refresh([], true)).toEqual(["group:waiting", "B"]);
    expect(refresh(ticked, false)).toEqual(["group:needsYou", "A"]);
    expect(refresh([], false)).toEqual(["group:needsYou", "clear"]);
  });

  it("puts a row the host still lists as it is, and drops one whose line has gone", () => {
    const before = listed([row("A"), row("B")]);
    const ticked = avalonTasksTick({
      held: [],
      items: before,
      key: "B",
      action: { type: "state", state: "done" },
      notice: null,
    }).ticked;
    expect(shape(avalonTasksWithTicked(listed([row("A"), done(row("B"))]), ticked, done))).toEqual([
      "A:open^",
      "B:done~$",
    ]);
    const orphan: ReadonlyArray<AvalonTaskTicked<AvalonRecord>> = ticked.map((one) => ({
      ...one,
      after: "gone",
    }));
    expect(shape(avalonTasksWithTicked(listed([row("A")]), orphan, done))).toEqual(["A:open^$"]);
  });

  it("takes the Undo when the held row is ticked again, and nothing else is an undo", () => {
    const items = listed([row("A")]);
    const reopen = { type: "state", state: "open" } as const;
    expect(avalonTasksTick({ held: [], items, key: "A", action: reopen, notice }).undo).toBe(true);
    expect(avalonTasksTick({ held: [], items, key: "C", action: reopen, notice }).undo).toBe(false);
    expect(
      avalonTasksTick({
        held: [],
        items,
        key: "A",
        action: reopen,
        notice: { ...notice, undo: null },
      }).undo,
    ).toBe(false);
  });
});

describe("avalonTasksDealFacts", () => {
  const fact = (
    sense: AvalonPulseFact["sense"],
    key: string,
    actor: AvalonPulseFact["actor"],
    patch: Partial<AvalonPulseFact> = {},
  ): AvalonPulseFact => ({
    sense,
    family: "work",
    key: `${sense}:${key}`,
    subject: { kind: "record", key, title: `Invented ${key}` },
    scope: { clientKey: "C-1", clientTitle: "Corran Tiles" },
    since: DateTime.makeUnsafe(Date.UTC(2026, 10, 16, 9)),
    consequence: `Invented ${key} for Corran Tiles has no next step.`,
    actor,
    sensitive: false,
    wake: "sweep",
    handled: null,
    ...patch,
  });
  const pulseOf = (...facts: ReadonlyArray<AvalonPulseFact>) => ({
    asOf: DateTime.makeUnsafe(now.getTime()),
    total: facts.length,
    facts,
  });
  const owner = { _tag: "owner" } as const;
  const everything = pulseOf(
    fact("deal_no_next_step", "DL-1", zoya),
    fact("deal_quiet", "DL-2", zoya),
    fact("deal_date_passed", "DL-3", rhea),
    fact("deal_no_next_step", "C-4", owner),
    fact("deal_quiet", "DL-5", zoya, {
      handled: {
        by: zoya,
        at: DateTime.makeUnsafe(Date.UTC(2026, 10, 17)),
        until: null,
        note: null,
      },
    }),
    fact("task_late", "W-9", zoya),
    fact("client_quiet", "C-1", owner),
    fact("entry_late", "BK-1", zoya, { consequence: "Next delivery: Nov 16, passed 2 days ago." }),
    fact("entry_check", "STK-2", owner, { consequence: "On hand is 3, below Reorder point (10)." }),
    fact("mail_gap", "arr_gap1", owner, {
      family: "system",
      subject: {
        kind: "mailbox",
        key: "accounts@corran.example",
        title: "accounts@corran.example",
      },
      scope: {},
    }),
  );
  const keys = (rows: ReturnType<typeof avalonTasksDealFacts>) => rows.map((one) => one.factKey);

  it("lists a person's own deal and prospect facts, and the owner's own and those that fall to him, mailbox gaps too", () => {
    expect(
      keys(avalonTasksDealFacts({ ownerLevel: false, names: asZoya, now, pulse: everything })),
    ).toEqual(["deal_no_next_step:DL-1", "deal_quiet:DL-2", "entry_late:BK-1"]);
    expect(keys(avalonTasksDealFacts({ ownerLevel: true, names, now, pulse: everything }))).toEqual(
      ["deal_date_passed:DL-3", "deal_no_next_step:C-4", "entry_check:STK-2", "mail_gap:arr_gap1"],
    );
    // A list entry that is late or off its check is its holder's, as a late task is, and opens it.
    expect(
      avalonTasksDealFacts({ ownerLevel: false, names: asZoya, now, pulse: everything })[2],
    ).toMatchObject({
      detail: "Next delivery: Nov 16, passed 2 days ago.",
      open: { type: "record", key: "BK-1" },
    });
    expect(avalonEntryFacts(everything)).toEqual(
      new Map([
        ["BK-1", ["Next delivery: Nov 16, passed 2 days ago."]],
        ["STK-2", ["On hand is 3, below Reorder point (10)."]],
      ]),
    );
    // A deal with no next step carries "What's next?"; a prospect's opens the prospect.
    const [deal] = avalonTasksDealFacts({
      ownerLevel: false,
      names: asZoya,
      now,
      pulse: everything,
    });
    expect(deal).toMatchObject({ whatsNext: "DL-1", open: { type: "record", key: "DL-1" } });
    const prospect = avalonTasksDealFacts({ ownerLevel: true, names, now, pulse: everything })[1];
    expect(prospect).toMatchObject({ whatsNext: null, open: { type: "record", key: "C-4" } });
  });

  it("drops a fact once it clears, and has none while the pulse loads", () => {
    expect(
      avalonTasksDealFacts({ ownerLevel: false, names: asZoya, now, pulse: pulseOf() }),
    ).toEqual([]);
    expect(avalonTasksDealFacts({ ownerLevel: true, names, now, pulse: null })).toEqual([]);
    expect(avalonTasksDealFacts({ ownerLevel: true, names, now })).toEqual([]);
    // Needs you counts them beside the tasks, as the badge does.
    const counts = { needsYou: 3, waiting: 0, rest: 0, doneRecently: 0 };
    const dealFacts = avalonTasksDealFactsOf(everything, {
      ownerLevel: false,
      me: asZoya.me,
    }).length;
    expect(avalonNeedsYouCount({ counts, dealFacts })).toBe(6);
    expect(avalonNeedsYouCount({ counts: null, dealFacts })).toBeNull();
  });

  it("puts them first under Needs you, so it is not all clear", () => {
    const facts = avalonTasksDealFacts({
      ownerLevel: false,
      names: asZoya,
      now,
      pulse: everything,
    });
    const items = avalonTasksByMove({
      records: [row("K", { owner: zoya })],
      moves: new Map([["K", { key: "K", group: "needsYou" }]]),
      counts: { needsYou: 0, waiting: 0, rest: 0, doneRecently: 0 },
      needsYou: 3,
      ownerLevel: false,
      names: asZoya,
      facts,
      read: true,
    });
    expect(
      items.map((item) =>
        item.type === "fact"
          ? `${item.key} ${item.first} ${item.last}`
          : item.type === "task"
            ? `${item.key} ${item.first} ${item.last}`
            : item.type,
      ),
    ).toEqual([
      "heading",
      "deal_no_next_step:DL-1 true false",
      "deal_quiet:DL-2 false false",
      "entry_late:BK-1 false false",
      "K false true",
      "foot",
    ]);
    const alone = avalonTasksByMove({
      records: [],
      moves: new Map(),
      counts: { needsYou: 0, waiting: 0, rest: 0, doneRecently: 0 },
      needsYou: 1,
      ownerLevel: false,
      names: asZoya,
      facts: facts.slice(0, 1),
      read: true,
    });
    expect(alone.map((item) => item.type)).toEqual(["heading", "fact", "foot"]);
  });

  it("keeps a client's or a search's decisions on the reader in view, even with no tasks there", () => {
    const willow = { key: "C-9", title: "Willow & Co" };
    const pulse = pulseOf(
      fact("deal_no_next_step", "DL-1", zoya, {
        subject: { kind: "record", key: "DL-1", title: "Summer catalogue" },
        scope: { clientKey: willow.key, clientTitle: willow.title },
      }),
      fact("deal_quiet", "DL-2", zoya),
    );
    const narrowed = (filter: Partial<AvalonWorkFilter>) =>
      keys(
        avalonTasksDealFacts({
          ownerLevel: false,
          names: asZoya,
          now,
          pulse,
          filter: { ...AVALON_WORK_DEFAULT_FILTER, ...filter },
        }),
      );
    expect(narrowed({ party: willow })).toEqual(["deal_no_next_step:DL-1"]);
    expect(narrowed({ text: "summer" })).toEqual(["deal_no_next_step:DL-1"]);
    expect(narrowed({ text: "willow cata" })).toEqual(["deal_no_next_step:DL-1"]);
    expect(narrowed({ text: "corran" })).toEqual(["deal_quiet:DL-2"]);
    expect(narrowed({ party: willow, text: "corran" })).toEqual([]);
    // Mine narrowed to the reader still shows them; another person's tasks, Done or Late do not.
    expect(narrowed({ party: willow, owner: zoya })).toEqual(["deal_no_next_step:DL-1"]);
    expect(narrowed({ party: willow, owner: meera })).toEqual([]);
    expect(narrowed({ party: willow, view: "closed" })).toEqual([]);
    expect(narrowed({ party: willow, view: "late" })).toEqual([]);

    const facts = avalonTasksDealFacts({
      ownerLevel: false,
      names: asZoya,
      now,
      pulse,
      filter: { ...AVALON_WORK_DEFAULT_FILTER, party: willow },
    });
    const shape = (items: ReturnType<typeof avalonTasksWithFacts>) =>
      items.map((item) => (item.type === "heading" ? item.title : `${item.type}:${item.key}`));
    // Zero tasks for Willow: the decision still shows, so the list is not "Nothing open".
    expect(shape(avalonTasksWithFacts([], facts))).toEqual([
      "Waiting on you",
      "fact:deal_no_next_step:DL-1",
    ]);
    const task = {
      type: "task" as const,
      key: "K",
      record: row("K", { owner: zoya }),
      move: null,
      inProject: false,
      first: true,
      last: true,
    };
    expect(shape(avalonTasksWithFacts([task], facts))).toEqual([
      "Waiting on you",
      "fact:deal_no_next_step:DL-1",
      "Tasks",
      "task:K",
    ]);
    expect(avalonTasksWithFacts([task], [])).toEqual([task]);
  });
});

describe("avalonTaskStep", () => {
  it.each([
    [
      "a draft: Approve and send taps its Confirm",
      row("A", {
        owner: chief,
        party: {
          recordId: AvalonRecordId.make("c"),
          key: "C-1",
          title: "Orbit Dental",
          kind: "client",
        },
      } as Partial<AvalonRecord>),
      { key: "A", group: "needsYou", card: card() },
      { kind: "send", approveId: "confirm", to: "Orbit Dental", gone: null },
    ],
    [
      "a draft whose earlier try may have gone: only Review, which holds the tick, and why",
      row("M", { owner: chief }),
      {
        key: "M",
        group: "needsYou",
        card: card({ mayHaveGone: { tryId: "ask-1", at: "2026-11-18T07:00:00.000Z" } }),
      },
      {
        kind: "send",
        approveId: null,
        to: null,
        gone: avalonMayHaveGoneLine({ at: "2026-11-18T07:00:00.000Z" }, now),
      },
    ],
    [
      "a draft whose earlier try Avalon found in sent mail: the line says when it went",
      row("M", { owner: chief }),
      {
        key: "M",
        group: "needsYou",
        card: card({
          mayHaveGone: {
            tryId: "ask-1",
            at: "2026-11-18T07:00:00.000Z",
            seenInSentAt: "2026-11-18T06:59:40.000Z",
          },
        }),
      },
      {
        kind: "send",
        approveId: null,
        to: null,
        gone: avalonMayHaveGoneLine(
          { at: "2026-11-18T07:00:00.000Z", seenInSentAt: "2026-11-18T06:59:40.000Z" },
          now,
        ),
      },
    ],
    [
      "a question: its first three options",
      row("Q", { owner: chief }),
      {
        key: "Q",
        group: "needsYou",
        card: card({
          kind: "question",
          options: ["Tue", "Thu", "Fri", "Mon"].map((label) => ({ optionId: label, label })),
        }),
      },
      { kind: "question", options: ["Tue", "Thu", "Fri"] },
    ],
    [
      "late with a person you asked: Nudge by first name, with their last word",
      row("N", { owner: meera, can: undefined, ...late("2026-11-15T00:00:00.000Z") }),
      { key: "N", group: "needsYou", said: "Waiting on the clinic.", nudgedAt: now.toISOString() },
      { kind: "nudge", name: "Meera", line: "Meera: “Waiting on the clinic.”", nudged: true },
    ],
    [
      "late with an agent: nothing to nudge",
      row("G", { owner: chief, ...late("2026-11-15T00:00:00.000Z") }),
      { key: "G", group: "needsYou" },
      null,
    ],
    [
      "only waiting on others: no step",
      row("W", { owner: meera }),
      { key: "W", group: "waiting" },
      null,
    ],
    [
      "handed back to you: who, and why in their words",
      row("B", { handedBack: { by: meera, at: "2026-11-18T08:30:00.000Z" } }),
      { key: "B", group: "needsYou", handedBackNote: "The clinic wants Zoya on it." },
      { kind: "told", line: "Meera handed this back: “The clinic wants Zoya on it.”" },
    ],
    [
      "handed back to you with no words: who",
      row("C", { handedBack: { by: zoya, at: "2026-11-18T08:30:00.000Z" } }),
      { key: "C", group: "needsYou" },
      { kind: "told", line: "Zoya handed this back" },
    ],
    [
      "handed back, then ticked and its Undo taken: said as before, as the task's page says it",
      row("H", {
        handedBack: { by: zoya, at: "2026-11-18T08:30:00.000Z" },
        updatedAt: "2026-11-18T08:45:00.000Z",
      }),
      { key: "H", group: "needsYou", handedBackNote: "The clinic wants Zoya on it." },
      { kind: "told", line: "Zoya handed this back: “The clinic wants Zoya on it.”" },
    ],
    [
      "yours, and someone asked today where it stands",
      row("D", { ...late("2026-11-15T00:00:00.000Z") }),
      { key: "D", group: "needsYou", askedBy: meera.personId },
      { kind: "told", line: "Meera asked where this stands" },
    ],
    [
      "handed back by a coding agent",
      row("KB", { handedBack: { by: zoya, at: "2026-11-18T08:30:00.000Z" } }),
      {
        key: "KB",
        group: "needsYou",
        handedBackByCodingAgent: true,
        handedBackNote: "I need the samples first.",
      },
      { kind: "told", line: "Zoya (coding agent) handed this back: “I need the samples first.”" },
    ],
    [
      "asked where it stands by a coding agent",
      row("KD"),
      { key: "KD", group: "needsYou", askedBy: meera.personId, askedByCodingAgent: true },
      { kind: "told", line: "Meera (coding agent) asked where this stands" },
    ],
    [
      "yours, nothing told: no step",
      row("E", { ...late("2026-11-15T00:00:00.000Z") }),
      { key: "E", group: "needsYou" },
      null,
    ],
  ] as const)("%s", (_name, record, move, expected) => {
    const step = avalonTaskStep(record, move as AvalonWorkRowMove, names, now);
    if (expected === null) return expect(step).toBeNull();
    expect(step?.kind).toBe(expected.kind);
    if (step?.kind === "send" && "approveId" in expected) {
      expect(step.approve?.optionId ?? null).toBe(expected.approveId);
      expect(step.to).toBe(expected.to);
      expect(step.mayHaveGone).toBe(expected.gone);
    }
    if (step?.kind === "question" && "options" in expected)
      expect(step.options.map((option) => option.label)).toEqual(expected.options);
    if (step?.kind === "told" && "line" in expected) expect(step.line).toBe(expected.line);
    if (step?.kind === "nudge" && "name" in expected)
      expect({ name: step.name, line: step.line, nudged: step.nudged }).toEqual({
        name: expected.name,
        line: expected.line,
        nudged: expected.nudged,
      });
  });
});

describe("avalonTaskStepStatusShown", () => {
  it("keeps a step's outcome only while the row still offers the card it answered", () => {
    const sent = { kind: "done", text: "Sent to Orbit Dental", widgetId: "w-1" } as const;
    const step = (widgetId: string) =>
      avalonTaskStep(
        row("A", { owner: chief }),
        { key: "A", group: "needsYou", card: card({ widgetId: AvalonWidgetId.make(widgetId) }) },
        names,
        now,
      );
    expect(avalonTaskStepStatusShown(sent, step("w-1"))).toBe(sent);
    expect(avalonTaskStepStatusShown(sent, null)).toBe(sent);
    // The send failed and the same mail came back on a fresh card: the row offers that one.
    expect(avalonTaskStepStatusShown(sent, step("w-2"))).toBeNull();
    const busy = { kind: "busy", id: "confirm" } as const;
    expect(avalonTaskStepStatusShown(busy, step("w-2"))).toBe(busy);
  });

  it("leaves the open task's card to the task beside it, and keeps a nudge on its row", () => {
    const asked = avalonTaskStep(
      row("A", { owner: chief }),
      { key: "A", group: "needsYou", card: card() },
      names,
      now,
    );
    expect(asked).not.toBeNull();
    expect(avalonTaskRowStep(asked, false)).toBe(asked);
    expect(avalonTaskRowStep(asked, true)).toBeNull();
    const told = { kind: "told", line: "Zoya handed it back" } as const;
    expect(avalonTaskRowStep(told, true)).toBe(told);
  });
});

describe("avalonTaskFilter and Mine | Team", () => {
  const counts = { open: 9, doing: 1, waiting: 2, late: 3, dueThisWeek: 4 };
  const summary = {
    ...counts,
    closed: 5,
    owners: [{ owner: rhea, open: 6, doing: 0, waiting: 1, late: 2, dueThisWeek: 3 }],
    seq: 1,
    asOf: now.toISOString(),
  } as unknown as AvalonWorkSummary;
  const sheet = (filter: AvalonWorkFilter, shown: number | null = null, of: number | null = null) =>
    avalonTaskFilter({
      filter,
      overview: avalonWorkOverview(summary, filter, names),
      names,
      shown,
      of,
      scope: null,
    });

  it("holds Open or Done, one view at a time that a second tap takes off, and a counted chip", () => {
    const open = sheet(AVALON_WORK_DEFAULT_FILTER, 9, 9);
    expect(open.status.map((one) => [one.label, one.count, one.selected])).toEqual([
      ["Open", 9, true],
      ["Closed", 5, false],
    ]);
    expect(open.only.map((one) => [one.label, one.count, one.selected])).toEqual([
      ["Late", 3, false],
      ["Due this week", 4, false],
      ["Marked waiting", 2, false],
      ["In progress", 1, false],
    ]);
    expect(open).toMatchObject({ showing: "Showing 9 of 9", chip: null, reset: null });

    const late = sheet(open.only[0]!.next, 3, 9);
    expect(late.only[0]).toMatchObject({ selected: true, next: { view: "open" } });
    expect(late).toMatchObject({ showing: "Showing 3 of 9", chip: "Late · 3 of 9" });
    expect(late.reset).toMatchObject({ view: "open", owner: null });
    // Done has nothing to narrow to; before the host's total there is no count.
    expect(sheet({ ...AVALON_WORK_DEFAULT_FILTER, view: "closed" }).only).toEqual([]);
    expect(sheet(open.only[0]!.next)).toMatchObject({ showing: null, chip: "Late" });
  });

  it("switches Mine and Team by grouping, keeping the rest of the filter, with their totals", () => {
    const mine = { ...AVALON_WORK_DEFAULT_FILTER, groupBy: "me" as const, view: "late" as const };
    expect(avalonTasksScope(mine)).toBe("mine");
    const team = avalonTasksScoped(mine, "team", names.me);
    expect(team).toMatchObject({ groupBy: "person", view: "late" });
    expect(avalonTasksScope({ ...team, groupBy: "project" })).toBe("team");
    expect(avalonTasksScoped(team, "mine", names.me).groupBy).toBe("me");
    // Mine counts tasks the reader is on, which the host counts under their holders.
    const onIt = [
      row("M1", { owner: zoya, alsoOn: [rhea] }),
      row("M2", { owner: zoya, alsoOn: [rhea], state: "done" }),
      row("M3", { owner: rhea }),
    ];
    expect(avalonTasksOnCount(onIt, names.me)).toBe(1);
    const unnarrowed = avalonWorkOverview(summary, AVALON_WORK_DEFAULT_FILTER, names);
    // Mine says how many tasks its groups show, from the by-move read's counts.
    expect(
      avalonTasksScopeTotals(
        unnarrowed,
        {
          needsYou: 2,
          waiting: 1,
          rest: 4,
          doneRecently: 3,
          noDate: 1,
          comingUp: 2,
        },
        names.me,
        summary,
      ),
    ).toEqual({ mine: 6, team: 3 });
    // On Team there is no by-move read, so Mine shows no number rather than a different one.
    expect(avalonTasksScopeTotals(unnarrowed, null, names.me, summary)).toEqual({
      mine: null,
      team: 3,
    });
    // Without `me`, Team keeps the full open count.
    expect(avalonTasksScopeTotals(unnarrowed, null)).toEqual({ mine: null, team: 9 });
    // Unnarrowed Team excludes the reader's own tasks; narrowed or explicit owner keeps them.
    expect(avalonTasksExcludeMine({ ...AVALON_WORK_DEFAULT_FILTER, groupBy: "person" })).toBe(true);
    expect(avalonTasksExcludeMine({ ...AVALON_WORK_DEFAULT_FILTER, groupBy: "me" })).toBe(false);
    expect(
      avalonTasksExcludeMine({ ...AVALON_WORK_DEFAULT_FILTER, groupBy: "person", owner: rhea }),
    ).toBe(false);
  });

  it("opens a list narrowed to a client or project on Team, and Mine there is the reader's own", () => {
    const project = { key: "P-1" as AvalonWorkRef["key"], title: "Booking app" };
    const narrowed = avalonTasksNarrowedTo({ party: null, project }, "waiting");
    // It lists everyone's tasks on the project, so the switch says Team.
    expect(narrowed).toMatchObject({ project, party: null, view: "waiting", owner: null });
    expect(avalonTasksScope(narrowed)).toBe("team");
    const mine = avalonTasksScoped(narrowed, "mine", names.me);
    expect(mine).toMatchObject({
      project,
      view: "waiting",
      groupBy: "me",
      owner: { _tag: "person", personId: names.me },
    });
    expect(avalonTasksScope(mine)).toBe("mine");
    // Back to Team lets go of the reader, not of the project.
    expect(avalonTasksScoped(mine, "team", names.me)).toMatchObject({ project, owner: null });
    // Unnarrowed, Mine is the by-move list and never names an owner.
    expect(avalonTasksScoped(AVALON_WORK_DEFAULT_FILTER, "mine", names.me).owner).toBeNull();
  });
});

describe("a waiting task's mark and words, from the reader's seat", () => {
  const asMeera: AvalonWorkNames = { ...names, me: meera.personId };
  const onRhea = row("A", { state: "waiting", waitingOn: rhea });
  it.each([
    ["waits on the reader: an ordinary to-do", onRhea, names, "open", "done", "No date"],
    [
      "the same task, seen by someone else",
      onRhea,
      asMeera,
      "waiting",
      "done",
      "Waiting on Rhea · No date",
    ],
    [
      "waits on someone else",
      row("B", { state: "waiting", waitingOn: zoya }),
      names,
      "waiting",
      "done",
      "Waiting on Zoya · No date",
    ],
    [
      "waits on nobody named",
      row("C", { state: "waiting" }),
      names,
      "waiting",
      "done",
      "Waiting · No date",
    ],
    [
      "late and waiting: the clock still has its words, late stays red text",
      row("D", { state: "waiting", waitingOn: zoya, ...late("2026-11-15T09:00:00.000Z") }),
      names,
      "waiting",
      "done",
      "Waiting on Zoya",
    ],
    ["open", row("E"), names, "open", "done", "No date"],
  ] as const)("%s", (_name, record, who, mark, tick, rest) => {
    const shown = avalonWorkRow(record, who, now);
    const line = avalonTaskLine(record, who, now);
    expect([shown.state, shown.tick, line.rest]).toEqual([mark, tick, rest]);
    // The clock never stands without "Waiting…" beside it, and never says "Waiting on you".
    expect(line.rest.startsWith("Waiting")).toBe(shown.state === "waiting");
    expect(`${line.rest} ${shown.status} ${shown.detail}`).not.toContain("Waiting on you");
  });
});

describe("avalonTaskLine", () => {
  it("drops You on your own list, and the client every row shares", () => {
    const lumen = { recordId: AvalonRecordId.make("rec-C-1"), key: "C-1", title: "Lumen Clinics" };
    const mine = row("A", { party: lumen, dueAt: "2026-11-24T23:59:59.000Z", dueAllDay: true });
    const hers = row("B", { owner: zoya, party: lumen });
    const shared = avalonTasksSharedAbout([mine, hers]);
    expect(shared).toBe("Lumen Clinics");
    expect(avalonTaskLine(mine, names, now, { ownList: true, sharedAbout: shared })).toMatchObject({
      holder: null,
      rest: "Due Tue, Nov 24",
    });
    expect(avalonTaskLine(hers, names, now, { ownList: true, sharedAbout: shared }).holder).toBe(
      "Zoya",
    );
    // Elsewhere, and once one row names another client or none, each row says its own.
    expect(avalonTaskLine(mine, names, now)).toMatchObject({
      holder: "You",
      rest: "Due Tue, Nov 24 · Lumen Clinics",
    });
    expect(avalonTasksSharedAbout([mine, hers, row("C")])).toBeNull();
    expect(avalonTasksSharedAbout([mine])).toBeNull();
  });

  it.each([
    ["late is one red word", row("A", late("2026-11-15T09:00:00.000Z")), "late", "3 days late", ""],
    [
      "an agent at work says so",
      row("B", {
        owner: chief,
        state: "doing",
        dueAt: "2026-11-19T23:59:59.000Z",
        dueAllDay: true,
      }),
      "working",
      "Working on it",
      "Due tomorrow",
    ],
    ["no date says so", row("C"), null, null, "No date"],
    [
      "steps say how many are ticked",
      row("S", { steps: { done: 2, of: 4 } }),
      null,
      null,
      "No date · 2 of 4",
    ],
    [
      "waiting names who it waits on",
      row("D", {
        state: "waiting",
        waitingOn: zoya,
        dueAt: "2026-11-24T23:59:59.000Z",
        dueAllDay: true,
      }),
      null,
      null,
      "Waiting on Zoya · Due Tue, Nov 24",
    ],
  ] as const)("%s", (_name, record, tone, text, rest) => {
    const line = avalonTaskLine(record, names, now);
    expect(line.lead?.tone ?? null).toBe(tone);
    expect(line.lead?.text ?? null).toBe(text);
    expect(line.rest).toBe(rest);
  });

  it.each([
    ["nobody else", row("A", { owner: zoya }), names, null],
    ["one person, by first name", row("B", { owner: zoya, alsoOn: [meera] }), names, "with Meera"],
    [
      "an agent, by its name",
      row("C", { owner: zoya, alsoOn: [chief] }),
      names,
      "with Chief of staff",
    ],
    ["two or more, counted", row("D", { owner: zoya, alsoOn: [meera, chief] }), names, "with 2"],
    ["the reader on it", row("E", { owner: zoya, alsoOn: [meera, rhea] }), names, "with you"],
  ] as const)("says who else is on it after the holder: %s", (_name, record, who, said) => {
    const line = avalonTaskLine(record, who, now);
    expect([line.holder, line.with]).toEqual(["Zoya", said]);
  });
});

describe("a person's page and the project filter", () => {
  it("lists a person's five most urgent open tasks in Tasks' own order", () => {
    const rows = [
      row("W-1"),
      row("W-2", { dueAt: "2026-11-25T09:00:00.000Z" }),
      row("W-3", late("2026-11-16T09:00:00.000Z")),
      row("W-4", { dueAt: "2026-11-20T09:00:00.000Z" }),
      row("W-5", { state: "done", ...late("2026-11-10T09:00:00.000Z") }),
      row("W-6", late("2026-11-12T09:00:00.000Z")),
      row("W-7", { createdAt: "2026-10-01T09:00:00.000Z" }),
    ];
    expect(avalonTasksMostUrgent(rows, 5).map((one) => one.key)).toEqual([
      "W-6",
      "W-3",
      "W-4",
      "W-2",
      "W-7",
    ]);
  });

  it("counts the tasks a person is only on apart from the ones they hold", () => {
    const page = (records: ReadonlyArray<AvalonRecord>, total = records.length) => ({
      total,
      records,
    });
    const held = row("W-1", { owner: meera });
    const on = row("W-2", { owner: zoya, alsoOn: [meera] });
    const who = meera.personId;
    expect(avalonPersonTasksCount(page([held, held]), who)).toBe("2 open tasks");
    expect(avalonPersonTasksCount(page([held, on, on]), who)).toBe("1 open task · on 2 more");
    expect(avalonPersonTasksCount(page([on]), who)).toBe("On 1 open task");
    // A page that doesn't hold them all can't split them: the host's total stands.
    expect(avalonPersonTasksCount(page([held, on], 30), who)).toBe(AVALON_PERSON_TASKS.count(30));
  });

  it("offers a teammate every project of a task they see, not only the ones they are on", () => {
    const theirs = { key: "P-1", title: "Lumen booking app" } as const;
    const other = { recordId: AvalonRecordId.make("p-2"), key: "P-2", title: "Avalon" } as const;
    const rows = [
      row("W-1", { owner: zoya, project: { recordId: AvalonRecordId.make("p-1"), ...theirs } }),
      row("W-2", { owner: zoya, project: other }),
      row("W-3", { owner: zoya, project: other }),
      row("W-4", { owner: zoya }),
    ];
    expect(avalonTaskFilterProjects([theirs], rows)).toEqual([
      theirs,
      { key: "P-2", title: "Avalon" },
    ]);
    expect(avalonTaskFilterProjects([theirs], [rows[0]!])).toEqual([theirs]);
  });
});

describe("avalonNeedsYouCount", () => {
  it("is Tasks' own count, null until it arrives", () => {
    const counts = { needsYou: 4, waiting: 0, rest: 0, doneRecently: 0 };
    expect(avalonNeedsYouCount({ counts })).toBe(4);
    expect(avalonNeedsYouCount({ counts: null })).toBeNull();
  });
});

describe("avalonTasksGroupedBy", () => {
  it("groups by project with the summary's counts, and tasks in none last", () => {
    const project = { recordId: AvalonRecordId.make("p"), key: "P-1", title: "Kestrel onboarding" };
    const summary = {
      projects: [{ project, open: 3, late: 0, health: null }],
      owners: [],
    } as unknown as AvalonWorkSummary;
    const items = avalonTasksGroupedBy({
      records: [
        row("A"),
        row("B", { project, dueAt: "2026-11-25T00:00:00.000Z" }),
        row("C", { project, ...late("2026-11-10T00:00:00.000Z") }),
      ],
      groupBy: "project",
      summary,
      names,
      now,
    });
    expect(
      items.map((item) =>
        item.type === "heading" ? `${item.title} ${item.count ?? "-"}` : item.key,
      ),
    ).toEqual(["Kestrel onboarding 3", "C", "B", "Not in a project -", "A"]);
  });

  it("groups Team by person with the reader first, and excludes the reader when excludeMine is set", () => {
    const teamRecords = [
      row("A", { owner: meera }),
      row("B", { owner: zoya }),
      row("C"),
      row("D", { owner: chief }),
    ];
    const items = avalonTasksGroupedBy({
      records: teamRecords,
      groupBy: "person",
      summary: null,
      names,
      now,
    });
    expect(items.flatMap((item) => (item.type === "heading" ? [item.title] : []))).toEqual([
      "You",
      "Chief of staff",
      "Meera Rao",
      "Zoya",
    ]);
    const teamOnly = avalonTasksGroupedBy({
      records: teamRecords,
      groupBy: "person",
      summary: null,
      names,
      now,
      excludeMine: true,
    });
    expect(teamOnly.flatMap((item) => (item.type === "heading" ? [item.title] : []))).toEqual([
      "Chief of staff",
      "Meera Rao",
      "Zoya",
    ]);
  });
});

describe("avalonTaskAudienceWord", () => {
  it("says who sees a task only where that isn't its project's usual audience", () => {
    expect(avalonTaskAudienceWord(row("A"))).toBeNull();
    expect(avalonTaskAudienceWord(row("A", { shared: true }))).toBe("Shared with team");
    expect(avalonTaskAudienceWord(row("A", { sensitive: true }))).toBe("Private");
    // Private because its project or client is: that is the project's own audience.
    expect(
      avalonTaskAudienceWord(row("A", { sensitive: true, sensitiveInherited: true })),
    ).toBeNull();
    expect(avalonTaskAudienceWord(row("A", { shared: true, state: "done" }))).toBeNull();
    expect(avalonTaskLine(row("A", { owner: meera, shared: true }), names, now)).toMatchObject({
      holder: "Meera Rao",
      audience: "Shared with team",
    });
  });
});

describe("avalonTaskRowMenu", () => {
  const can = {
    states: [],
    edit: true,
    party: false,
    project: false,
    clearProject: false,
    give: true,
    takeBack: false,
    mark: false,
    unmark: false,
    share: false,
    confirm: false,
  } as const;

  it("offers Due, Give to and Urgent from the list, each only where the host says", () => {
    const menu = avalonTaskRowMenu({
      record: row("T-1", { can }),
      now,
      zone: "UTC",
      give: true,
    });
    expect(menu.map((entry) => entry.id)).toEqual(["due", "give", "urgent"]);
    // Wednesday: today, tomorrow, Friday, next Monday, two weeks; no "No date" with none set.
    expect(menu[0]?.subactions?.map((one) => one.title)).toEqual([
      "Today",
      "Tomorrow",
      "Friday",
      "Next Monday",
      "In two weeks",
    ]);
    expect(avalonTaskRowMenuPick(menu, "due:2026-11-19")).toEqual({
      type: "due",
      day: "2026-11-19",
    });
    expect(avalonTaskRowMenuPick(menu, "give")).toBe("give");
    expect(avalonTaskRowMenuPick(menu, "urgent")).toEqual({ type: "urgent", urgent: true });

    const dated = avalonTaskRowMenu({
      record: row("T-2", { can, urgent: true, dueAt: "2026-11-20T00:00:00.000Z" }),
      now,
      zone: "UTC",
      give: false,
    });
    expect(dated.map((entry) => entry.id)).toEqual(["due", "urgent"]);
    expect(avalonTaskRowMenuPick(dated, "due:none")).toEqual({ type: "due", day: null });
    expect(dated[1]?.title).toBe("Not urgent");
    expect(avalonTaskRowMenuPick(dated, "urgent")).toEqual({ type: "urgent", urgent: false });

    // Assign-only session (`edit: false`, `give: true`) offers Give to without Due or Urgent.
    const giveOnly = avalonTaskRowMenu({
      record: row("T-2c", { can }),
      now,
      zone: "UTC",
      edit: false,
      give: true,
    });
    expect(giveOnly.map((entry) => entry.id)).toEqual(["give"]);
  });

  it("offers nothing on a closed task, one the reader can't edit or give, or from an older host", () => {
    const quiet = (record: AvalonRecord) =>
      avalonTaskRowMenu({ record, now, zone: "UTC", give: true }).map((entry) => entry.id);
    expect(quiet(row("T-3", { can, state: "done" }))).toEqual([]);
    expect(quiet(row("T-4", { can: { ...can, edit: false, give: false } }))).toEqual([]);
    expect(quiet(row("T-5", { can: { ...can, edit: false } }))).toEqual(["give"]);
    expect(quiet(row("T-6"))).toEqual([]);
  });
});
