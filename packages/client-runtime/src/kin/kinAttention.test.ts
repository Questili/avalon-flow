// oxlint-disable effecttsgo/global-date -- Fixtures read days relative to a fixed local date.
import {
  KinAgentId,
  KinPersonId,
  KinRecordId,
  type KinGoal,
  type KinPulseFact,
  type KinPulseRead,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_ATTENTION,
  kinAsideOf,
  kinAttention,
  kinAttentionMenu,
  kinGoalDraft,
  kinGoalView,
  kinGotItCall,
  kinNotNowCall,
  kinPlainDates,
  kinSetAsideDays,
  kinTaskReminders,
} from "./kinAttention.ts";
import { kinRateDay } from "./kinCurrency.ts";

// Invented projects, clients and figures only.
const at = DateTime.makeUnsafe(Date.UTC(2026, 10, 15));
const fact = (
  sense: KinPulseFact["sense"],
  key: string,
  extra: Partial<KinPulseFact> = {},
): KinPulseFact => ({
  sense,
  family: sense === "invoice_overdue" ? "money" : "work",
  key: `${sense}:${key}`,
  subject: { kind: "record", key, title: `Invented ${key}`, recordId: KinRecordId.make(key) },
  scope: { projectKey: "P-1", projectTitle: "Atlas", clientKey: "C-1", clientTitle: "Lumen" },
  since: at,
  consequence: `${key} needs someone`,
  actor: { _tag: "agent", agentId: KinAgentId.make("cos") },
  sensitive: sense === "invoice_overdue",
  wake: "sweep",
  handled: null,
  ...extra,
});
const read = (facts: ReadonlyArray<KinPulseFact>): KinPulseRead => ({
  asOf: at,
  total: facts.length,
  facts,
});
const now = new Date(2026, 10, 15);
const names = new Map([["owner", "Arjun"]]);

describe("kinAttention", () => {
  it("shows a record set aside as one Handled row, by whom and on whose word, on its own page too", () => {
    const aside = {
      record: { key: "C-1" as never, title: "Lumen" },
      until: DateTime.makeUnsafe(new Date(2026, 11, 17).getTime()),
      by: { _tag: "agent" as const, agentId: KinAgentId.make("fin") },
      onWordOf: KinPersonId.make("owner"),
      mine: false,
      at,
      note: null,
      liftable: true,
      byYou: false,
      yourWord: true,
    };
    const held = {
      ...fact("invoice_overdue", "INV-4"),
      aside,
      handled: {
        by: aside.by,
        at,
        until: aside.until,
        note: null,
      },
    };
    const facts = [held, { ...fact("task_late", "W-4"), aside, handled: held.handled }];
    const named = new Map([...names, ["fin", "Finance"]]);
    const all = kinAttention(
      { ...read(facts), setAside: [aside] },
      {
        scope: { type: "all" },
        names: named,
        now,
      },
    );
    expect(all.handled).toEqual([]);
    expect(all.asides.map((row) => [row.record, row.detail, row.liftable])).toEqual([
      ["C-1", "Set aside until Dec 17 · by Finance, on your word", true],
    ]);
    // Its tasks stay answered in Needs you rather than coming back as plain rows.
    expect(all.held.map((row) => row.record)).toEqual(["INV-4", "W-4"]);
    expect(
      kinAsideOf(
        {
          ...read(facts),
          setAside: [
            {
              ...aside,
              until: null,
              by: { _tag: "person" as const, personId: KinPersonId.make("owner") },
              onWordOf: null,
              byYou: true,
              yourWord: false,
            },
          ],
        },
        "C-1" as never,
        { names: named, now },
      )?.detail,
    ).toBe("Set aside until lifted · by you");
    const mine = {
      ...aside,
      mine: true,
      byYou: true,
      by: { _tag: "person" as const, personId: KinPersonId.make("owner") },
      onWordOf: null,
      yourWord: false,
      until: DateTime.makeUnsafe("2026-12-16T18:30:00Z"),
    };
    const reminders = kinTaskReminders(
      { ...read([]), setAside: [aside, mine] },
      {
        agents: new Map(),
        people: named,
        me: mine.by.personId,
        zone: "Asia/Kolkata",
      },
      now,
    );
    expect(reminders?.asides.map((row) => [row.record, row.detail, row.liftable])).toEqual([
      ["C-1", "Snoozed for you until Dec 17", true],
    ]);
    // From an older host, which sends no list of holds, its facts are handled rows as before.
    expect(
      kinAttention(read(facts), { scope: { type: "all" }, names: named, now }).handled,
    ).toHaveLength(2);
  });

  it("shows a screen only its own facts, the late ones first, and keeps handled ones apart", () => {
    const facts = [
      fact("task_due_soon", "W-1"),
      fact("task_late", "W-2"),
      fact("task_stalled", "W-3", { scope: { projectKey: "P-2", projectTitle: "Other" } }),
      fact("invoice_overdue", "INV-1", {
        handled: {
          by: { _tag: "person", personId: KinPersonId.make("owner") },
          at,
          until: DateTime.makeUnsafe(Date.UTC(2026, 10, 18)),
          note: null,
        },
      }),
    ];
    const project = kinAttention(read(facts), {
      scope: { type: "project", key: "P-1" },
      names,
      now,
    });
    expect(project.open.map((row) => row.factKey)).toEqual(["task_late:W-2", "task_due_soon:W-1"]);
    expect(project.open[0]!.about).toBe("W-2");
    const renewal = kinAttention(
      read([
        fact("renewal_due", "P-1", {
          family: "money",
          subject: { kind: "record", key: "P-1", title: "Atlas" },
        }),
      ]),
      { scope: { type: "money" }, names, now },
    ).open[0]!;
    expect(renewal.about).toBe("Lumen");
    expect(renewal.open).toEqual({ type: "record", key: "P-1" });
    // An issued invoice is named by its number; one without a number yet by its key.
    const numbered = kinAttention(
      read([
        fact("invoice_overdue", "INV-7", {
          subject: { kind: "record", key: "INV-7", title: "Retainer", number: "AM/26-27/004" },
        }),
        fact("invoice_overdue", "INV-8"),
      ]),
      { scope: { type: "money" }, names, now },
    );
    expect(numbered.open.map((row) => row.about)).toEqual([
      "AM/26-27/004 · Atlas · Lumen",
      "INV-8 · Atlas · Lumen",
    ]);
    // Asked about, the agent hears the number the person sees and the key its tools take.
    expect(numbered.open.map((row) => row.askDraft.split(":")[0])).toEqual([
      "About AM/26-27/004 (INV-7) Retainer",
      "About INV-8 Invented INV-8",
    ]);
    expect(project.handled.map((row) => row.handled)).toEqual([
      expect.stringMatching(/^Reminder paused until .+ · Arjun$/),
    ]);
    // A client's page keeps its own matters and lists its late and due tasks, no other task facts.
    const client = kinAttention(
      read([...facts, fact("client_cold", "C-1"), fact("task_stalled", "W-4")]),
      { scope: { type: "client", key: "C-1" }, names, now },
    );
    expect(client.open.map((row) => row.factKey)).toEqual([
      "task_late:W-2",
      "task_due_soon:W-1",
      "client_cold:C-1",
    ]);
    expect(client.open[0]!.open).toEqual({ type: "record", key: "W-2" });
    const money = kinAttention(read(facts), { scope: { type: "money" }, names, now });
    expect(money.open).toHaveLength(0);
    expect(money.handled).toHaveLength(1);
    // "N more not listed" is the quiet last line of its group, never a row or a count.
    const overflow = (id: string, family: KinPulseFact["family"]): KinPulseFact => ({
      ...fact("task_late", id),
      sense: "sense_overflow",
      family,
      key: `sense_overflow:${id}`,
      subject: { kind: "overflow", key: `sense_overflow:${id}`, title: `12 more ${id} not listed` },
      scope: {},
    });
    const capped = read([...facts, overflow("late tasks", "work"), overflow("bills", "money")]);
    const listed = kinAttention(capped, { scope: { type: "all" }, names, now });
    expect(listed.open.map((row) => row.factKey)).not.toContain("sense_overflow:bills");
    expect(listed.more).toEqual([
      {
        id: "sense_overflow:late tasks",
        text: "12 more late tasks not listed",
        open: { type: "none" },
      },
      { id: "sense_overflow:bills", text: "12 more bills not listed", open: { type: "money" } },
    ]);
    expect(kinAttention(capped, { scope: { type: "money" }, names, now }).more).toHaveLength(1);
    // A project or client fact does not repeat its own name after its key.
    const own = kinAttention(
      read([
        fact("project_no_plan", "P-1", {
          subject: {
            kind: "record",
            key: "P-1",
            title: "Atlas",
            recordId: KinRecordId.make("P-1"),
          },
        }),
        fact("client_cold", "C-1", {
          subject: {
            kind: "record",
            key: "C-1",
            title: "Lumen",
            recordId: KinRecordId.make("C-1"),
          },
          scope: { clientKey: "C-1", clientTitle: "Lumen" },
        }),
      ]),
      { scope: { type: "all" }, names, now },
    );
    expect(own.open.map((row) => row.about).toSorted()).toEqual(["C-1", "P-1 · Lumen"]);
  });

  it("words the host's ISO days as a person reads them", () => {
    expect(kinPlainDates("₹1,85,000.00 owed, 44 days past due (2026-10-01).")).toBe(
      "₹1,85,000.00 owed, 44 days past due.",
    );
    expect(kinPlainDates("Was due 2026-11-12, 3 days ago.")).toBe("Was due Nov 12, 3 days ago.");
    expect(kinPlainDates("₹22,610.00 spent of a ₹5,000.00 limit in 2026-11.")).toBe(
      "₹22,610.00 spent of a ₹5,000.00 limit in November.",
    );
    // The agent acting on a fact reads the same line: true for both, it names no reader.
    for (const [line, read] of [
      [
        "BNK-4, $2,200.00 received 4 Nov, is more than the $1,000.00 this invoice owes: it cites INV-12. Recorded, it settles it and keeps $1,200.00 as Tidewater Freight's credit. Tidewater Freight's other open invoices: INV-14 ($800.00). It isn't recorded until it is confirmed on a card.",
        "BNK-4, $2,200.00 received 4 Nov, is more than the $1,000.00 this invoice owes: it cites INV-12. Recorded, it settles it and keeps $1,200.00 as Tidewater Freight's credit. Tidewater Freight's other open invoices: INV-14 ($800.00). It isn't recorded until it is confirmed on a card.",
      ],
      [
        "BNK-2, $600.00 received 17 Nov, fits 2 open invoices equally, and Avalon Flow can't tell which: INV-2: same amount from Tidewater Freight; INV-3: same amount from Tidewater Freight. Nothing is recorded until one is chosen on a card.",
        "BNK-2, $600.00 received 17 Nov, fits 2 open invoices equally, and Avalon Flow can't tell which: INV-2: same amount from Tidewater Freight; INV-3: same amount from Tidewater Freight. Nothing is recorded until one is chosen on a card.",
      ],
      [
        "$4,500 to Acme Hosting, due 2026-11-18, in 2 days. It isn't marked paid yet; an owner-level tap on its page in Money marks it paid.",
        "$4,500 to Acme Hosting, due Nov 18, in 2 days. It isn't marked paid yet; an owner-level tap on its page in Money marks it paid.",
      ],
      [
        "BNK-9, ₹12,400 paid 24 Nov, names Zoya and adds up exactly to their 3 oldest owed expenses: EXP-4, EXP-7 and EXP-9. They aren't marked repaid until it is confirmed on a card.",
        "BNK-9, ₹12,400 paid 24 Nov, names Zoya and adds up exactly to their 3 oldest owed expenses: EXP-4, EXP-7 and EXP-9. They aren't marked repaid until it is confirmed on a card.",
      ],
      [
        "BNK-4, $4,500 paid 18 Nov, matches EXP-3, the bill to pay Acme Hosting due 18 Nov. It isn't marked paid until it is confirmed on a card.",
        "BNK-4, $4,500 paid 18 Nov, matches EXP-3, the bill to pay Acme Hosting due 18 Nov. It isn't marked paid until it is confirmed on a card.",
      ],
    ] as const) {
      expect(kinPlainDates(line)).toBe(read);
      expect(read).not.toMatch(/\b(?:the owner|you)\b/i);
    }
  });

  it("maps Later, Not needed, I've got it and a deal's Not now onto existing calls", () => {
    // Row with a record: Later uses the set-aside store; Not needed uses not_a_problem.
    const recordRow = kinAttention(read([fact("task_late", "W-2")]), {
      scope: { type: "all" },
      names,
      now,
    }).open[0]!;
    const recordMenu = kinAttentionMenu(recordRow, now);
    // 15 Nov 2026 is a Sunday: Monday is the next day, never the same day.
    expect(
      recordMenu.later.choices
        .filter((choice) => choice.id !== "pick_day")
        .map((choice) => [choice.label, choice.until]),
    ).toEqual([
      ["Tomorrow · Nov 16", "2026-11-16"],
      ["Monday · Nov 16", "2026-11-16"],
      ["A week · Nov 22", "2026-11-22"],
    ]);
    const mondayChoices = kinAttentionMenu(recordRow, new Date(2026, 10, 16)).later.choices;
    expect(mondayChoices[1]?.id === "monday" ? mondayChoices[1].until : null).toBe("2026-11-23");
    // 22:00 Sunday on this device is already Monday 16 Nov at a company on Kiritimati's clock.
    const lateSunday = new Date(2026, 10, 15, 22, 0);
    expect(
      kinAttentionMenu(recordRow, lateSunday, "Pacific/Kiritimati")
        .later.choices.filter((choice) => choice.id !== "pick_day")
        .map((choice) => [choice.label, choice.until]),
    ).toEqual([
      ["Tomorrow · Nov 17", "2026-11-17"],
      ["Monday · Nov 23", "2026-11-23"],
      ["A week · Nov 23", "2026-11-23"],
    ]);
    expect(kinSetAsideDays(lateSunday, "Pacific/Kiritimati")).toEqual({
      min: "2026-11-17",
      initial: "2026-12-16",
    });
    expect(kinSetAsideDays(lateSunday, null).min).toBe("2026-11-16");
    expect(recordMenu.later.label).toBe("Later · just for me");
    expect(recordMenu.later.choices.map((choice) => choice.label)).toEqual([
      "Tomorrow · Nov 16",
      "Monday · Nov 16",
      "A week · Nov 22",
      "Pick a day",
    ]);
    expect(
      recordMenu.later.choices
        .filter((choice) => choice.id !== "pick_day")
        .map((choice) => choice.call),
    ).toEqual([
      { kind: "aside", record: "W-2", until: "2026-11-16", factKey: "task_late:W-2" },
      { kind: "aside", record: "W-2", until: "2026-11-16", factKey: "task_late:W-2" },
      { kind: "aside", record: "W-2", until: "2026-11-22", factKey: "task_late:W-2" },
    ]);
    const recordPick = recordMenu.later.choices.find((choice) => choice.id === "pick_day")!;
    expect(recordPick.allowUntilLifted).toBe(true);
    expect(recordPick.callForDay("2026-12-01")).toEqual({
      kind: "aside",
      record: "W-2",
      until: "2026-12-01",
      factKey: "task_late:W-2",
    });
    expect(recordPick.callForDay(undefined)).toEqual({
      kind: "aside",
      record: "W-2",
      factKey: "task_late:W-2",
    });
    expect(recordMenu.notNeeded).toEqual({
      label: "Dismiss reminder",
      call: { kind: "handle", factKey: "task_late:W-2", action: "not_a_problem" },
    });
    expect(kinGotItCall(recordRow)).toEqual({
      kind: "handle",
      factKey: "task_late:W-2",
      action: "got_it",
    });

    // Row with no record: Later uses got_it with that day; Pick a day requires a day.
    const budgetFact = fact("budget_over", "BUD-1", {
      family: "money",
      subject: { kind: "budget", key: "BUD-1", title: "Cloud spend" },
      scope: {},
    });
    const plainRow = kinAttention(read([budgetFact]), {
      scope: { type: "all" },
      names,
      now,
    }).open[0]!;
    expect(plainRow.record).toBeNull();
    const plainMenu = kinAttentionMenu(plainRow, now);
    expect(
      plainMenu.later.choices
        .filter((choice) => choice.id !== "pick_day")
        .map((choice) => choice.call),
    ).toEqual([
      {
        kind: "handle",
        factKey: "budget_over:BUD-1",
        action: "got_it",
        until: "2026-11-16",
      },
      {
        kind: "handle",
        factKey: "budget_over:BUD-1",
        action: "got_it",
        until: "2026-11-16",
      },
      {
        kind: "handle",
        factKey: "budget_over:BUD-1",
        action: "got_it",
        until: "2026-11-22",
      },
    ]);
    const plainPick = plainMenu.later.choices.find((choice) => choice.id === "pick_day")!;
    expect(plainPick.allowUntilLifted).toBe(false);
    expect(plainPick.callForDay("2026-12-01")).toEqual({
      kind: "handle",
      factKey: "budget_over:BUD-1",
      action: "got_it",
      until: "2026-12-01",
    });
    expect(plainPick.callForDay(undefined)).toBeNull();
    expect(plainMenu.notNeeded).toEqual({
      label: "Dismiss reminder",
      call: { kind: "handle", factKey: "budget_over:BUD-1", action: "not_a_problem" },
    });

    // A deal's existing "Not now" holds it for 14 days in the set-aside store.
    const dealRow = kinAttention(read([fact("deal_no_next_step", "DL-4")]), {
      scope: { type: "all" },
      names,
      now,
    }).open[0]!;
    expect(kinNotNowCall(dealRow, now)).toEqual({
      kind: "aside",
      record: "DL-4",
      until: "2026-11-29",
      factKey: "deal_no_next_step:DL-4",
    });
    expect(kinNotNowCall(recordRow, now)).toBeNull();

    // Handled text for not_a_problem uses the new verb, and the menu label names both verbs.
    const dismissed = kinAttention(
      read([
        fact("task_late", "W-9", {
          handled: {
            by: { _tag: "person", personId: KinPersonId.make("owner") },
            at,
            until: null,
            note: null,
          },
        }),
      ]),
      { scope: { type: "all" }, names, now },
    );
    expect(dismissed.handled[0]?.handled).toBe("Reminder dismissed by Arjun");
    expect(KIN_ATTENTION.menu("Send the deck")).toBe(
      "Snooze or dismiss reminder for Send the deck",
    );
  });

  it("draws a goal against its straight line", () => {
    const goal: KinGoal = {
      recordId: KinRecordId.make("G-1"),
      key: "G-1",
      title: "Q4 received",
      rev: 1,
      state: "open",
      measure: "revenue_received",
      currency: "INR",
      target: 40_00_000_00,
      current: 10_00_000_00,
      expected: 20_00_000_00,
      startsOn: "2026-10-01",
      dueOn: "2026-12-31",
      behind: true,
    };
    const view = kinGoalView(goal, now);
    expect(view).toMatchObject({ progress: 0.25, pace: 0.5, status: "behind" });
    expect(view.figure).toBe("₹10,00,000 of ₹40,00,000");
    expect(kinGoalView({ ...goal, current: goal.target }, now).status).toBe("reached");
    // Whole units of the goal's own currency: yen have no minor unit, the dinar has three.
    expect(
      kinGoalView({ ...goal, currency: "JPY", target: 2_000_000, current: 345_678 }, now).figure,
    ).toBe("¥345,678 of ¥2,000,000");
    expect(
      kinGoalView({ ...goal, currency: "KWD", target: 2_000_000, current: 1_234_567 }, now).figure,
    ).toBe("KWD\u00a01,235 of KWD\u00a02,000");
    expect(view).toMatchObject({ notCounted: null, about: null });
    const usd = { ...goal, currency: "USD", target: 40_000, current: 10_000 };
    const mixed = kinGoalView(
      {
        ...usd,
        notCounted: [{ currency: "EUR", received: { minor: 76_800, currency: "EUR" } }],
        about: { total: { minor: 1_30_000_00, currency: "INR" }, rateDays: ["2026-11-12"] },
      },
      now,
    );
    expect(mixed).toMatchObject({
      figure: kinGoalView(usd, now).figure,
      notCounted: "+ \u20ac768 not counted in this USD goal",
      about: `About \u20b91,30,000 in all \u00b7 approximate, at the rate of a payment on ${kinRateDay("2026-11-12")}`,
    });
    expect(
      kinGoalView(
        {
          ...usd,
          about: {
            total: { minor: 1_30_000_00, currency: "INR" },
            rateDays: ["2026-11-03", "2026-11-12"],
          },
        },
        now,
      ).about,
    ).toBe(
      `About \u20b91,30,000 in all \u00b7 approximate, at the rates of payments on ${kinRateDay("2026-11-03")} and ${kinRateDay("2026-11-12")}`,
    );
  });

  it("starts a new goal on today in the company's zone, wherever the device is", () => {
    // 20:00 UTC on 20 Nov is still the 20th in Los Angeles and already the 21st in Auckland.
    const at = new Date("2026-11-20T20:00:00.000Z");
    expect(kinGoalDraft(null, at, "America/Los_Angeles")).toMatchObject({
      startsOn: "2026-11-20",
      dueOn: "2027-02-20",
    });
    expect(kinGoalDraft(null, at, "Pacific/Auckland")).toMatchObject({
      startsOn: "2026-11-21",
      dueOn: "2027-02-21",
    });
  });
});
