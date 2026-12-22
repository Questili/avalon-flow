// oxlint-disable effecttsgo/global-date -- Fixtures build times relative to a fixed clock.
import * as Cause from "effect/Cause";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_DEFAULT_HOME_CURRENCY,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDealNumbers,
  type AvalonDealRow,
  type AvalonRecordChange,
  formatAvalonWhen,
  STORED_ID,
} from "@t3tools/contracts";

import {
  avalonDealChangeText,
  avalonDealMoves,
  avalonDealNext,
  avalonDealNextStage,
  avalonDealsByStage,
  avalonDealsNotRead,
  AVALON_DEALS,
  avalonDealEditDraft,
  avalonDealEditRequest,
  avalonDealValueRead,
  avalonDealQuoteChoices,
  avalonDealsHeader,
  avalonDealsQuery,
  avalonDealsRaisedInput,
  avalonDealsStartFilter,
  avalonDealStagesAfter,
  avalonDealStagesProblem,
  avalonDealStepHint,
  avalonDealWhen,
  avalonDealFigures,
  avalonDealMonthRows,
  avalonDealPeopleRows,
  avalonDealWeekGroups,
  avalonWinRateText,
  avalonDealsMatching,
  avalonDealChangeWhen,
} from "./avalonDeals.ts";
import type { AvalonWorkNames } from "./avalonWork.ts";

const zoya = AvalonPersonId.make("person-zoya");
const rhea = AvalonPersonId.make("person-rhea");
const names: AvalonWorkNames = {
  people: new Map([
    [zoya, "Zoya"],
    [rhea, "Rhea"],
  ]),
  agents: new Map(),
  me: rhea,
  zone: "Asia/Kolkata",
};
const now = new Date("2026-11-20T06:00:00.000Z");
const stages = [
  { id: "new", name: "New" },
  { id: "in-talks", name: "In talks" },
  { id: "proposal", name: "Proposal" },
];

const deal = (n: number, over: Partial<AvalonDealRow> = {}): AvalonDealRow => ({
  recordId: AvalonRecordId.make(`rec-${n}`),
  key: AvalonRecordKey.make(`DL-${n}`),
  title: `Deal ${n}`,
  state: "open",
  stage: "new",
  expectedAt: null,
  expectedAllDay: false,
  party: {
    recordId: AvalonRecordId.make("rec-c"),
    key: AvalonRecordKey.make("C-1"),
    title: "Brightwater Clinics",
  },
  owner: { _tag: "person", personId: zoya },
  sensitive: false,
  next: null,
  can: { edit: true, move: true, give: false, mark: false },
  rev: 1,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  closedAt: null,
  ...over,
});

describe("avalonDealsByStage", () => {
  it("groups open deals by stage, totals each currency apart, and keeps a removed stage's deals in the first", () => {
    const columns = avalonDealsByStage(
      stages,
      [
        deal(1, { value: { minor: 900_000, currency: "EUR" } }),
        deal(2, { stage: "gone", value: { minor: 1_200_000, currency: "EUR" } }),
        deal(3, { stage: "proposal", value: { minor: 24_000_000, currency: "NOK" } }),
        deal(4, { stage: "proposal", value: { minor: 1_000_000, currency: "EUR" } }),
        deal(5, { state: "won", stage: "proposal" }),
      ],
      names,
      now,
    );
    expect(columns.map((column) => [column.name, column.count])).toEqual([
      ["New", 2],
      ["In talks", 0],
      ["Proposal", 2],
    ]);
    expect(columns[0]?.total).toBe("€21,000");
    // Never one figure across currencies.
    expect(columns[2]?.total).toMatch(/NOK.*·.*€10,000|€10,000.*·.*NOK/);
  });
});

describe("avalonDealsMatching", () => {
  it("keeps a deal whose title or client has the words, or whose key is typed whole", () => {
    const deals = [deal(1), deal(12, { title: "Invented stock system" })];
    const keys = (text: string) => avalonDealsMatching(deals, text).map((one) => one.key);
    expect(keys("")).toEqual(["DL-1", "DL-12"]);
    expect(keys(" dl-1 ")).toEqual(["DL-1"]);
    expect(keys("DL-12")).toEqual(["DL-12"]);
    expect(keys("stock")).toEqual(["DL-12"]);
    expect(keys("brightwater")).toEqual(["DL-1", "DL-12"]);
    expect(keys("DL-9")).toEqual([]);
  });
});

describe("avalonDealNext", () => {
  it.each([
    [null, "missing", "No next step"],
    [{ late: true, title: "Send the revised proposal" }, "late", "Late: Send the revised proposal"],
    [{ late: false, title: "Call Ingrid" }, "plain", "Next: Call Ingrid"],
  ] as const)("%j reads %s", (next, tone, text) => {
    const view = avalonDealNext(
      deal(1, {
        next:
          next === null
            ? null
            : {
                key: AvalonRecordKey.make("T-9"),
                title: next.title,
                dueAt: null,
                dueAllDay: false,
                late: next.late,
              },
      }),
      names,
      now,
    );
    expect(view).toEqual({ tone, text });
  });

  it("says a step the reader isn't shown is not shared, plainly, and nothing of it", () => {
    expect(avalonDealNext(deal(1, { next: null, nextHidden: true }), names, now)).toEqual({
      tone: "plain",
      text: "Next step isn't shared with you",
    });
  });

  it("says nothing of a won or lost deal", () => {
    expect(avalonDealNext(deal(1, { state: "lost" }), names, now)).toBeNull();
  });
});

describe("moves", () => {
  it("offers each stage, Won and Lost while open, only Reopen once closed", () => {
    expect(
      avalonDealMoves(deal(1, { stage: "in-talks" }), stages).map((m) => [m.label, m.current]),
    ).toEqual([
      ["New", false],
      ["In talks", true],
      ["Proposal", false],
      ["Won", false],
      ["Lost…", false],
    ]);
    expect(avalonDealMoves(deal(1, { state: "won" }), stages).map((m) => m.to)).toEqual([
      { _tag: "reopen" },
    ]);
  });

  it("moves forward one stage at a time", () => {
    expect(avalonDealNextStage(deal(1), stages)?.name).toBe("In talks");
    expect(avalonDealNextStage(deal(1, { stage: "proposal" }), stages)).toBeNull();
  });
});

describe("avalonDealStepHint", () => {
  it.each([
    ["no step yet", "", false, AVALON_DEALS.stepNeeded],
    ["only spaces", "  ", false, AVALON_DEALS.stepNeeded],
    ["a step", "Call Rhea", false, undefined],
    ["None yet", "", true, undefined],
  ])("%s", (_name, step, noneYet, expected) => {
    expect(avalonDealStepHint(step, noneYet)).toBe(expected);
  });
});

describe("avalonDealWhen", () => {
  it("reads the expected day in the owner's zone, and the day it closed", () => {
    // 23:59 in Kolkata on 15 Jan is still 15 Jan there, though it is 18:29 UTC.
    expect(
      avalonDealWhen(
        deal(1, { expectedAt: "2027-01-15T18:29:59.999Z", expectedAllDay: true }),
        names,
        now,
      ),
    ).toMatch(/^expected (?=.*Jan)(?=.*15)/);
    expect(
      avalonDealWhen(deal(1, { state: "won", closedAt: "2026-11-18T09:00:00.000Z" }), names, now),
    ).toMatch(/^won (?=.*Nov)(?=.*18)/);
  });
});

describe("avalonDealsHeader", () => {
  it("estimates a single figure only across currencies, and only with every rate", () => {
    const rates = {
      home: "EUR",
      rates: [{ currency: "NOK", rate: "0.085", asOf: "2026-11-17" }],
    };
    const one = avalonDealsHeader({ count: 2, values: [{ minor: 100, currency: "EUR" }] }, rates);
    expect(one.estimate).toBeNull();
    const two = avalonDealsHeader(
      {
        count: 3,
        values: [
          { minor: 1_000_000, currency: "EUR" },
          { minor: 10_000_000, currency: "NOK" },
        ],
      },
      rates,
    );
    expect(two.values).toHaveLength(2);
    expect(two.estimate).toMatch(/^about €/);
    expect(
      avalonDealsHeader(
        { count: 3, values: two.values.map(() => ({ minor: 1, currency: "USD" })) },
        null,
      ).estimate,
    ).toBeNull();
  });
});

describe("avalonDealsQuery", () => {
  const orgId = AvalonOrgId.make("org-ambermill");
  it.each([
    [{ _tag: "everyone" } as const, undefined],
    [{ _tag: "me" } as const, { _tag: "person", personId: rhea }],
    [{ _tag: "person", personId: zoya } as const, { _tag: "person", personId: zoya }],
  ])("%j asks for %j", (who, owner) => {
    const query = avalonDealsQuery(orgId, { who, state: "won" }, null, rhea);
    expect(query?.input.owner).toEqual(owner);
    // A row of What we hear counts every state of the same whose, so it opens them all.
    expect(avalonDealsRaisedInput(query!.input, "Price")).toEqual({
      orgId,
      ...(owner === undefined ? {} : { owner }),
      concern: "Price",
    });
  });

  it("starts an owner known late on Everyone without ever asking for Mine, and a teammate on theirs", () => {
    // Each render's answer while the host is asked who the viewer is, then answers.
    const asked = (
      renders: ReadonlyArray<[Parameters<typeof avalonDealsStartFilter>[0], AvalonPersonId | null]>,
    ) =>
      renders.map(([access, me]) =>
        avalonDealsQuery(orgId, null, avalonDealsStartFilter(access), me),
      );
    const owner = asked([
      [undefined, null],
      [undefined, rhea],
      ["owner", rhea],
    ]);
    expect(owner.slice(0, 2)).toEqual([null, null]);
    expect(owner.at(-1)).toEqual({
      filter: { who: { _tag: "everyone" }, state: "open" },
      input: { orgId, state: "open" },
    });
    expect(asked([["co_owner", null]])[0]?.input.owner).toBeUndefined();
    expect(owner.every((read) => read?.input.owner === undefined)).toBe(true);
    const teammate = asked([
      [undefined, null],
      ["member", null],
      ["member", zoya],
    ]);
    expect(teammate.slice(0, 2)).toEqual([null, null]);
    expect(teammate[2]?.input.owner).toEqual({ _tag: "person", personId: zoya });
    // A choice of their own wins over where it started.
    const everyone = { who: { _tag: "everyone" }, state: "won" } as const;
    expect(
      avalonDealsQuery(orgId, everyone, avalonDealsStartFilter("member"), zoya)?.input,
    ).toEqual({
      orgId,
      state: "won",
    });
  });
});

describe("avalonDealEditRequest", () => {
  const held = deal(7, {
    title: "Clinic scheduling pilot",
    value: { minor: 1_800_000, currency: "NOK" },
    expectedAt: "2027-01-15T18:29:59.999Z",
    expectedAllDay: true,
    source: "Trade fair",
  });

  it("sends only what changed, clears what was emptied, and keeps the deal's own currency", () => {
    const draft = avalonDealEditDraft(held, names);
    expect(draft).toMatchObject({ title: "Clinic scheduling pilot", expected: "2027-01-15" });
    expect(avalonDealEditRequest(held, draft, names, "EUR")).toEqual({
      ok: true,
      input: { key: held.key, rev: 1 },
    });
    expect(
      avalonDealEditRequest(
        held,
        { ...draft, title: " Pilot ", value: "20000", expected: null, source: "", quote: null },
        names,
        "EUR",
      ),
    ).toEqual({
      ok: true,
      input: {
        key: held.key,
        rev: 1,
        title: "Pilot",
        value: { minor: 2_000_000, currency: "NOK" },
        expectedOn: null,
        source: null,
      },
    });
    expect(avalonDealEditRequest(held, { ...draft, value: "" }, names, "EUR")).toMatchObject({
      input: { value: null },
    });
    const unpriced = deal(8, { title: "Unpriced deal" });
    const enter = (value: string, home: string | null) =>
      avalonDealEditRequest(
        unpriced,
        { ...avalonDealEditDraft(unpriced, names), value },
        names,
        home,
      );
    expect(enter("2500", AVALON_DEFAULT_HOME_CURRENCY)).toEqual({
      ok: true,
      input: {
        key: unpriced.key,
        rev: 1,
        value: { minor: 250_000, currency: AVALON_DEFAULT_HOME_CURRENCY },
      },
    });
    expect(enter("2500", null)).toMatchObject({ ok: false });
    expect(avalonDealValueRead("2500", undefined)).toMatchObject({ bad: true, money: null });
    expect(enter("2500 EUR", null)).toMatchObject({
      ok: true,
      input: { value: { minor: 250_000, currency: "EUR" } },
    });
    expect(avalonDealValueRead("2500", "JPY").money).toEqual({ minor: 2500, currency: "JPY" });
    expect(avalonDealValueRead("", undefined)).toMatchObject({ bad: false, money: null });
    const linked = avalonDealEditRequest(
      held,
      { ...draft, quote: AvalonRecordKey.make("QT-3") },
      names,
      "EUR",
    );
    expect(linked).toMatchObject({ input: { quote: "QT-3" } });
    // The notes go only when changed, and emptied ones go as empty.
    const noted = { ...held, notes: "Said about 18k" };
    const withNotes = avalonDealEditDraft(noted, names);
    expect(withNotes.notes).toBe("Said about 18k");
    expect(avalonDealEditRequest(noted, withNotes, names, "EUR")).toEqual({
      ok: true,
      input: { key: held.key, rev: 1 },
    });
    expect(
      avalonDealEditRequest(noted, { ...withNotes, notes: " Said 20k, firm " }, names, "EUR"),
    ).toMatchObject({ input: { notes: "Said 20k, firm" } });
    expect(avalonDealEditRequest(noted, { ...withNotes, notes: "" }, names, "EUR")).toMatchObject({
      input: { notes: "" },
    });
    // Keep private goes only when switched, both ways.
    expect(avalonDealEditRequest(held, { ...draft, private: true }, names, "EUR")).toEqual({
      ok: true,
      input: { key: held.key, rev: 1, sensitive: true },
    });
    const kept = { ...held, sensitive: true };
    expect(avalonDealEditDraft(kept, names).private).toBe(true);
    expect(
      avalonDealEditRequest(
        kept,
        { ...avalonDealEditDraft(kept, names), private: false },
        names,
        "EUR",
      ),
    ).toMatchObject({ input: { sensitive: false } });
  });

  it("refuses an empty title and an amount it can't read", () => {
    const draft = avalonDealEditDraft(held, names);
    expect(avalonDealEditRequest(held, { ...draft, title: " " }, names, "EUR")).toEqual({
      ok: false,
      problem: null,
    });
    expect(avalonDealEditRequest(held, { ...draft, value: "soon" }, names, "EUR")).toEqual({
      ok: false,
      problem: "That isn't an amount.",
    });
  });
});

describe("avalonDealQuoteChoices", () => {
  const quote = (n: number, accepted = false) => ({
    recordId: AvalonRecordId.make(`rec-q${n}`),
    key: AvalonRecordKey.make(`QT-${n}`),
    title: `Quote ${n}`,
    accepted,
  });

  it("offers None, then the client's quotes, with the linked one checked", () => {
    const linked = deal(1, { quote: quote(2, true) });
    expect(
      avalonDealQuoteChoices({ deal: linked, quotes: [quote(3), quote(2, true)] })?.choices,
    ).toEqual([
      { key: null, label: "None", current: false },
      { key: "QT-3", label: "Quote 3", current: false },
      { key: "QT-2", label: "Quote 2 · accepted", current: true },
    ]);
    // A draft's own pick is what's checked.
    expect(
      avalonDealQuoteChoices({ deal: linked, quotes: [quote(2, true)] }, null)?.choices[0]?.current,
    ).toBe(true);
  });

  it("says there is nothing to link, and offers nothing, when the client has no quotes", () => {
    expect(avalonDealQuoteChoices({ deal: deal(1), quotes: [] })).toEqual({
      choices: [],
      empty: "No quotes for Brightwater Clinics to link.",
    });
    // Without a list to pick from a linked quote can still be taken off; with neither, someone
    // who doesn't read quotes (no Money) has no Quote row, and nothing says there are none.
    expect(
      avalonDealQuoteChoices({ deal: deal(1, { quote: quote(4) }) })?.choices.map((one) => one.key),
    ).toEqual([null, "QT-4"]);
    expect(avalonDealQuoteChoices({ deal: deal(1) })).toBeNull();
  });
});

describe("avalonDealsNotRead", () => {
  it("says Deals need a newer Avalon only for a host without them; a refusal says it is refused", () => {
    expect(avalonDealsNotRead({ _tag: "refused" })).toBe(AVALON_DEALS.refused);
    expect(
      avalonDealsNotRead({
        _tag: "failed",
        cause: Cause.die("Unknown request tag: avalon.work.deals"),
      }),
    ).toBe(AVALON_DEALS.olderHost);
    // Any other failure offers Retry, as every list does.
    expect(
      avalonDealsNotRead({ _tag: "failed", cause: Cause.die(new Error("Broken")) }),
    ).toBeNull();
    expect(avalonDealsNotRead({ _tag: "loading" })).toBeNull();
  });
});

describe("avalonDealStagesProblem", () => {
  it.each([
    [["New", "In talks"], null],
    [[], "Keep at least one stage."],
    [["New", " "], "Every stage needs a name."],
    [["New", "new"], "“new” is there twice."],
    [Array.from({ length: 13 }, (_, i) => `S${i}`), "At most 12 stages."],
  ])("%j", (list, problem) => {
    expect(avalonDealStagesProblem(list)).toBe(problem);
  });
});

describe("avalonDealStagesAfter", () => {
  const held = {
    rev: 5,
    stages: [
      { id: "new", name: "New" },
      { id: "in-talks", name: "In talks" },
      { id: "proposal", name: "Proposal" },
    ],
  };
  it("adds a stage at the end and keeps the rest as they are", () => {
    expect(avalonDealStagesAfter(held, { _tag: "add", name: " Signed " })).toEqual({
      rev: 5,
      stages: [...held.stages, { name: "Signed" }],
    });
  });
  it("renames and moves one stage, leaving the others in order", () => {
    expect(
      avalonDealStagesAfter(held, { _tag: "edit", id: "proposal", name: "Quote", place: 0 }).stages,
    ).toEqual([
      { id: "proposal", name: "Quote" },
      { id: "new", name: "New" },
      { id: "in-talks", name: "In talks" },
    ]);
    expect(
      avalonDealStagesAfter(held, { _tag: "edit", id: "new", name: "New", place: 9 }).stages.map(
        (stage) => stage.id,
      ),
    ).toEqual(["in-talks", "proposal", "new"]);
  });
  it("removes a stage, sending its open deals where the person said", () => {
    expect(avalonDealStagesAfter(held, { _tag: "remove", id: "in-talks", moveTo: "new" })).toEqual({
      rev: 5,
      stages: [held.stages[0], held.stages[2]],
      moveTo: { "in-talks": "new" },
    });
    expect(
      avalonDealStagesAfter(held, { _tag: "remove", id: "new", moveTo: null }),
    ).not.toHaveProperty("moveTo");
  });
});

describe("avalonDealChangeWhen", () => {
  it("reads when it happened on this device's clock, as chat does, not the company's", () => {
    const at = "2026-11-19T18:00:00.000Z";
    const clock = formatAvalonWhen(Date.parse(at), "time");
    expect(avalonDealChangeWhen({ at }, new Date(at))).toBe(`today, ${clock}`);
    expect(avalonDealChangeWhen({ at }, new Date(Date.parse(at) + 24 * 60 * 60 * 1000))).toBe(
      `yesterday, ${clock}`,
    );
  });
});

describe("avalonDealChangeText", () => {
  const change = (fields: AvalonRecordChange["fields"]): AvalonRecordChange => ({
    seq: 1,
    at: "2026-11-19T09:00:00.000Z",
    by: { _tag: "person", personId: zoya },
    via: "owner",
    kind: "updated",
    fields,
  });
  it.each([
    [[{ field: "stage", from: "New", to: "In talks" }], "Zoya moved it New → In talks"],
    [[{ field: "state", from: "open", to: "done" }], "Zoya marked it won"],
    [
      [
        { field: "state", from: "open", to: "dropped" },
        { field: "lostReason", from: null, to: "went with someone cheaper" },
      ],
      "Zoya marked it lost: went with someone cheaper",
    ],
    [
      [{ field: "concerns", from: null, to: "Staff confidence: half will never manage it" }],
      "Zoya noted the concerns",
    ],
    [
      [{ field: "concerns", from: "Past failure\nPrice", to: "Past failure" }],
      "Zoya removed the concern Price",
    ],
    [
      [{ field: "concerns", from: "Staff confidence", to: null }],
      "Zoya removed the concern Staff confidence",
    ],
    [
      [{ field: "concerns", from: "Price\nTiming\nStaff confidence\nPast failure", to: null }],
      "Zoya removed the concerns Price, Timing, Staff confidence and 1 more",
    ],
    [
      [{ field: "concerns", from: "Price\nTiming", to: "Timing" }],
      "Zoya removed the concern Price",
    ],
    // Taking one off while adding another is still noting them.
    [[{ field: "concerns", from: "Price", to: "Timing" }], "Zoya noted the concerns"],
    [[{ field: "state", from: "dropped", to: "open" }], "Zoya reopened it"],
    // The next steps its keeper held went with it.
    [
      [
        { field: "owner", from: "person:person-zoya", to: "person:person-rhea" },
        { field: `${STORED_ID.prefix}step`, from: null, to: "W-5 Send revised quote" },
      ],
      "Zoya gave it to you, with its next step W-5 Send revised quote",
    ],
    [
      [
        { field: "owner", from: "person:person-zoya", to: "person:person-rhea" },
        { field: `${STORED_ID.prefix}step`, from: null, to: "W-5" },
        { field: `${STORED_ID.prefix}step`, from: null, to: "W-6" },
      ],
      "Zoya gave it to you, with its next steps W-5 and W-6",
    ],
  ] as const)("%j", (fields, text) => {
    expect(avalonDealChangeText(change(fields), names, now)).toBe(text);
  });
});

describe("the figures", () => {
  const eur = (count: number, minor: number) => ({
    count,
    values: [{ minor, currency: "EUR" }],
  });
  const numbers: AvalonDealNumbers = {
    month: "2026-11",
    lastMonth: "2026-10",
    weekStart: "2026-11-16",
    open: eur(2, 1_900_000),
    stages: [],
    wonThisMonth: eur(1, 200_000),
    lostThisMonth: { count: 0, values: [] },
    winRate: { won: 2, decided: 3 },
    sources: [{ source: null, count: 1 }],
    week: {
      won: [],
      lost: [],
      new: [],
      moved: [
        {
          key: AvalonRecordKey.make("DL-1"),
          title: "warehouse app",
          party: "Kestrel Freight",
          owner: { _tag: "person", personId: zoya },
          value: { minor: 1_800_000, currency: "EUR" },
          from: "New",
          to: "Proposal",
        },
      ],
      counts: { won: 0, lost: 0, new: 3, moved: 1 },
    },
    people: [
      {
        owner: { _tag: "person", personId: zoya },
        open: eur(1, 1_800_000),
        wonThisMonth: { count: 0, values: [] },
        late: 1,
      },
    ],
  };

  it("names the month, says the week in one line, and nothing at all without figures", () => {
    expect(avalonDealFigures(undefined)).toBeNull();
    const figures = avalonDealFigures(numbers)!;
    expect(figures.won).toEqual({ label: "Won in November", values: ["€2,000"], count: "1 deal" });
    expect(figures.week).toBe("+3 new · 0 won · 0 lost");
  });

  it("gives a rate only from five decided deals, a count below that", () => {
    expect(avalonWinRateText({ won: 0, decided: 0 })).toBe("None decided yet");
    expect(avalonWinRateText({ won: 2, decided: 3 })).toBe("2 won of 3");
    expect(avalonWinRateText({ won: 2, decided: 5 })).toBe("40% (2 won of 5)");
    expect(avalonDealMonthRows(numbers).rows).toContainEqual({
      label: "Win rate, 90 days",
      value: "2 won of 3",
    });
    expect(avalonDealMonthRows(numbers).sources).toEqual([
      { label: "Source not recorded", value: "1" },
    ]);
  });

  it("lists a move with its stages and who looks after it, and each person's own filter", () => {
    const moved = avalonDealWeekGroups(numbers, names).find((group) => group.id === "moved")!;
    expect(moved.title).toBe("Moved · 1");
    expect(moved.rows[0]).toMatchObject({
      title: "Kestrel Freight: warehouse app",
      line: "New → Proposal · Zoya",
    });
    expect(avalonDealWeekGroups(numbers, names).find((group) => group.id === "new")!.more).toBe(3);
    expect(avalonDealPeopleRows(numbers, names)[0]).toMatchObject({
      name: "Zoya",
      open: ["€18,000"],
      won: ["0"],
      late: 1,
      filter: { who: { _tag: "person", personId: zoya }, state: "open" },
    });
    expect(avalonDealPeopleRows(numbers, { ...names, me: zoya })[0]).toMatchObject({
      name: "You",
      filter: { who: { _tag: "me" }, state: "open" },
    });
  });
});
