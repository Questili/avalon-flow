import {
  AvalonBillsKeepReadChanged,
  type AvalonBillBatchSummary,
  type AvalonBillRow,
  type AvalonBillsListResult,
} from "@t3tools/contracts/avalonBills";
import { AvalonChatError, type AvalonWidget } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_BILLS,
  createAvalonBillBatchesList,
  avalonBillBatchCardView,
  avalonBillBatchItems,
  avalonBillBatchSentence,
  avalonBillCardButtons,
  avalonBillCardKeep,
  avalonBillReader,
  avalonBillReaderState,
  avalonBillFileRefusal,
  avalonBillFixFirstNeed,
  avalonBillFixInput,
  avalonLocalBillFix,
  avalonBillFixNeeds,
  avalonBillFixStart,
  avalonBillFixStillNeeded,
  avalonBillName,
  avalonBillsUnreadAgain,
  avalonBillRowView,
  avalonBillRowViews,
  avalonBillsKeptAll,
} from "./avalonBills.ts";

const SHA = (n: number) => String(n).padStart(64, "0");

const row = (overrides: Partial<AvalonBillRow> = {}): AvalonBillRow =>
  ({
    sha256: SHA(1),
    batchId: "b-1",
    file: {
      attachmentId: `${STORED_ID.attachmentDash}1`,
      name: "sample-cloud.jpg",
      mimeType: "image/jpeg",
      chatId: "chat-1",
      messageId: "m-1",
    },
    state: "read",
    read: {},
    expense: { key: "EXP-4", rev: 2, title: "Sample Cloud, Nov 2026" },
    addedAt: "2026-11-24T09:00:00.000Z",
    ...overrides,
  }) as AvalonBillRow;

describe("a bill on the review list", () => {
  it("says its state and offers what that state allows", () => {
    const cases: ReadonlyArray<[Partial<AvalonBillRow>, string, ReadonlyArray<string>]> = [
      [{ state: "reading", expense: undefined }, "Reading…", []],
      [{ state: "read", expense: undefined }, "Read", ["fix", "dismiss"]],
      [{ state: "kept" }, "Kept", ["openExpense"]],
      [{ state: "dropped" }, "Dropped", ["openExpense"]],
      [
        { state: "duplicate", expense: undefined, duplicateOf: { key: "EXP-2", title: "Fuel" } },
        "Looks like EXP-2 Fuel",
        ["addAnyway", "dismiss", "openDuplicate"],
      ],
      [
        { state: "unreadable", expense: undefined, problem: "Couldn't read: amount" },
        "Couldn't read this one",
        ["fix", "readAgain", "dismiss"],
      ],
    ];
    for (const [overrides, label, actions] of cases) {
      const view = avalonBillRowView(row(overrides));
      expect(view.label).toBe(label);
      expect(view.actions).toEqual(actions);
    }
    expect(
      avalonBillRowView(
        row({
          state: "duplicate",
          expense: undefined,
          duplicateOf: { key: "EXP-2", title: "Inkspot Cloud" },
          problem: "Replaced by a confirmed bill for the same expense.",
        }),
      ).problem,
    ).toBe("Replaced by a confirmed bill for the same expense.");
    // The host's own sentence, as it wrote it; Read again only where reading again can change it.
    const unread: ReadonlyArray<[string, "amount" | "date" | null, ReadonlyArray<string>]> = [
      [
        "Couldn't read: currency. Finance: No currency printed.",
        null,
        ["fix", "readAgain", "dismiss"],
      ],
      ["Finance: The photo is blurred.", null, ["fix", "readAgain", "dismiss"]],
      ["The amount is far above your other bills: check it.", "amount", ["fix", "dismiss"]],
      ["The date is after today: check it.", "date", ["fix", "dismiss"]],
      ["The date is more than ten years back: check it.", "date", ["fix", "dismiss"]],
    ];
    const LABEL = {
      amount: "Check the amount",
      date: "Check the date",
    } as const;
    for (const [problem, check, actions] of unread) {
      const view = avalonBillRowView(
        row({
          state: "unreadable",
          expense: undefined,
          problem,
          ...(check === null ? {} : { readClean: true, check }),
        }),
      );
      // A clean read waiting on a check says which figure; only a bill not read says it couldn't be.
      expect([view.label, view.problem, view.actions]).toEqual([
        check === null ? "Couldn't read this one" : LABEL[check],
        problem,
        actions,
      ]);
    }
    // A photo of a kind Avalon can't read reads the same again: fixed or dismissed.
    const kind = avalonBillRowView(
      row({
        state: "unreadable",
        expense: undefined,
        problem: "Avalon Flow can't read this kind of photo: add it as a JPEG or PNG.",
        wrongKind: true,
      }),
    );
    expect([kind.label, kind.actions]).toEqual(["Couldn't read this one", ["fix", "dismiss"]]);
    // However much was read, it is fixed in place, with what was read.
    const partly: ReadonlyArray<[Partial<AvalonBillRow>, ReadonlyArray<string>]> = [
      [
        { problem: "Couldn't read: date", read: { vendor: "Harbor Cafe", amount: "1200" } },
        ["fix", "readAgain", "dismiss"],
      ],
      [
        { problem: "Finance: The photo is blurred.", read: { number: "HC-12" } },
        ["fix", "readAgain", "dismiss"],
      ],
      [
        {
          problem: "The amount is far above your other bills: check it.",
          readClean: true,
          check: "amount",
          read: { vendor: "Harbor Cafe", amount: "120000", currency: "INR", date: "2026-11-06" },
        },
        ["fix", "dismiss"],
      ],
      [
        { problem: "Couldn't read: amount", read: { vendor: "  " } },
        ["fix", "readAgain", "dismiss"],
      ],
    ];
    for (const [overrides, actions] of partly)
      expect(
        avalonBillRowView(row({ state: "unreadable", expense: undefined, ...overrides })).actions,
      ).toEqual(actions);
    expect(AVALON_BILLS.action.fix).toBe("Fix and keep");
    expect(avalonBillRowView(row({ state: "unreadable", problem: "It is for 0" })).problem).toBe(
      "It is for 0",
    );
    // A problem shows only on a bill that couldn't be read.
    expect(avalonBillRowView(row({ state: "read", problem: "old" })).problem).toBeNull();
  });

  it("keeps in one tap only a clean read that needs nothing from a person", () => {
    const read = {
      vendor: "Harbor Cafe",
      date: "2026-11-20",
      amount: "1200.5",
      currency: "EUR",
      category: "meals",
      paymentStatus: "paid",
    } as const;
    const keepRevision = "a".repeat(24);
    const clean = { state: "read", expense: undefined, read, keepRevision } as const;
    const view = avalonBillRowView(row(clean));
    expect(view.actions).toEqual(["keep", "fix", "dismiss"]);
    expect(view.keep).toEqual({ entered: { ...read, amount: "1200.50" }, expect: keepRevision });
    const mail = { from: "bills@harbor.example", receivedAt: "2026-11-20T09:00:00.000Z" };
    expect(avalonBillRowView(row({ ...clean, mail })).keep).not.toBeNull();
    const held: ReadonlyArray<Partial<AvalonBillRow>> = [
      // An older host, which can't tell a tap from figures typed in.
      { keepRevision: undefined },
      { mail: { ...mail, unconfirmed: true } },
      { read: { ...read, date: undefined } },
      { read: { ...read, currency: undefined } },
      { read: { ...read, paymentStatus: "unknown" } },
      { read: { ...read, tax: "9999" } },
      { state: "unreadable", readClean: true, check: "amount" },
    ];
    for (const overrides of held) {
      const left = avalonBillRowView(row({ ...clean, ...overrides }));
      expect([left.keep, left.actions]).toEqual([null, ["fix", "dismiss"]]);
    }
  });

  it("sets a duplicate beside what it looks like, and opens only a record there is", () => {
    const duplicate = {
      state: "duplicate",
      expense: undefined,
      read: { vendor: "HARBOR CAFE", date: "2026-11-20", amount: "12", currency: "EUR" },
    } as const;
    const other = {
      title: "Harbor Cafe, Nov 2026",
      vendor: "Harbor Cafe",
      date: "2026-11-21",
      amount: { minor: 1200, currency: "EUR" },
    } as const;
    const recorded = avalonBillRowView(
      row({ ...duplicate, duplicateOf: { key: "EXP-2", ...other } }),
    );
    expect(recorded.compare?.key).toBe("EXP-2");
    expect(recorded.compare?.rows.map((line) => [line.key, line.same])).toEqual([
      ["vendor", true],
      ["amount", true],
      ["date", false],
    ]);
    const unkept = avalonBillRowView(
      row({ ...duplicate, duplicateOf: { key: `bill:${SHA(2)}`, ...other } }),
    );
    expect([unkept.compare?.key, unkept.label, unkept.actions]).toEqual([
      null,
      "Looks like Harbor Cafe, Nov 2026",
      ["addAnyway", "dismiss"],
    ]);
    const older = avalonBillRowView(
      row({ ...duplicate, duplicateOf: { key: "EXP-2", title: "Harbor Cafe, Nov 2026" } }),
    );
    expect(older.compare).toBeNull();
  });

  it("leaves every blank the reader left empty, and shows money in its own currency", () => {
    const view = avalonBillRowView(
      row({ read: { vendor: "Tidewater Freight", amount: "1250", currency: "USD" } }),
    );
    expect(view.fields.map((field) => [field.key, field.value])).toEqual([
      ["vendor", "Tidewater Freight"],
      ["date", null],
      ["amount", "$1,250.00"],
      ["tax", null],
      ["category", null],
      ["number", null],
    ]);
    const money = (read: AvalonBillRow["read"]) =>
      avalonBillRowView(row({ read }))
        .fields.filter((field) => field.key === "amount" || field.key === "tax")
        .map((field) => field.value);
    // Plain numbers in the bill's own currency, whatever the company's, through the one formatter.
    expect(money({ amount: "1200.50", tax: "60.03", currency: "CAD" })).toEqual([
      "CA$1,200.50",
      "CA$60.03",
    ]);
    expect(money({ amount: "1200", tax: "180", currency: "PKR" })).toEqual([
      "PKR\u00a01,200",
      "PKR\u00a0180",
    ]);
    expect(money({ amount: "-500", currency: "EUR" })).toEqual(["−€500.00", null]);
    // No currency printed: the figure as read, no currency guessed.
    expect(money({ amount: "4999" })).toEqual(["4999", null]);
    // A figure the host couldn't read in its currency stays as read, never converted.
    expect(money({ amount: "1200.50", currency: "PKR" })).toEqual(["1200.50 PKR", null]);
    expect(money({ amount: "€20", currency: "INR" })).toEqual(["€20 INR", null]);
    expect(money({ amount: "  " })).toEqual([null, null]);
    // Avalon took the company's currency where none was printed: said beside the figures.
    expect(view.currencyNote).toBeNull();
    expect(
      avalonBillRowView(row({ read: { amount: "800", currency: "INR", currencyAssumed: true } }))
        .currencyNote,
    ).toBe("No currency printed: read as INR");
    expect(
      avalonBillRowView(row({ read: { amount: "12", currency: "AED", currencyAssumed: true } }))
        .currencyNote,
    ).toBe("No currency printed: read as AED");
  });

  it("shows a kept or dropped bill as its expense stands, and one still to keep as read", () => {
    const read = {
      vendor: "Granite Furniture",
      date: "2026-11-21",
      amount: "980000000",
      currency: "INR",
      tax: "9",
      number: "9042",
    };
    const expense = {
      key: "EXP-8",
      rev: 3,
      title: "Granite Furniture, Nov 2026",
      vendor: "Granite Furniture Mart",
      date: "2026-11-20",
      amount: { minor: 980_000, currency: "INR" },
    };
    const shown = (overrides: Partial<AvalonBillRow>) =>
      avalonBillRowView(row({ read, expense, ...overrides })).fields.map((field) => field.value);
    const asExpense = ["Granite Furniture Mart", "Nov 20, 2026", "₹9,800.00", null, null, "9042"];
    expect(shown({ state: "kept" })).toEqual(asExpense);
    expect(shown({ state: "dropped" })).toEqual(asExpense);
    expect(shown({ state: "read" })).toEqual([
      "Granite Furniture",
      "Nov 21, 2026",
      "₹98,00,00,000.00",
      "₹9.00",
      null,
      "9042",
    ]);
    // A host that sends no figures for the expense: what was read, as before.
    expect(shown({ state: "kept", expense: { key: "EXP-8", rev: 3, title: "Granite" } })).toEqual([
      "Granite Furniture",
      "Nov 21, 2026",
      "₹98,00,00,000.00",
      "₹9.00",
      null,
      "9042",
    ]);
  });

  it("shows the smaller copy when the host has one, and opens the original", () => {
    const original = row().file;
    const preview = { ...original, attachmentId: "avalon-bill-preview-1" };
    const view = avalonBillRowView(row({ preview }));
    expect([view.picture, view.file]).toEqual([preview, original]);
    // An older host, a PDF, or no copy yet: the original both ways.
    expect(avalonBillRowView(row()).picture).toEqual(original);
  });

  it("says a bill missing only its date needs its date, not that it couldn't be read", () => {
    const dateOnly = {
      state: "unreadable",
      expense: undefined,
      problem: "Couldn't read: date",
      read: { vendor: "Harbor Power", amount: "84.20", currency: "USD", number: "HP-118" },
    } as const;
    const view = avalonBillRowView(row(dateOnly));
    expect([view.label, view.problem, view.actions]).toEqual([
      "Needs its date",
      "Every other figure was read: fix the date and keep it, or read it again.",
      ["fix", "readAgain", "dismiss"],
    ]);
    expect(view.accessibilityLabel).not.toContain("Couldn't read");
    // The reading agent's own words about it stay whole.
    const said = "Couldn't read: date. Finance: The date is torn off.";
    expect(avalonBillRowView(row({ ...dateOnly, problem: said }))).toMatchObject({
      label: "Needs its date",
      problem: said,
    });
    // Anything else missing too, or a date that was read, is still a bill not read.
    for (const other of [
      { ...dateOnly, problem: "Couldn't read: date, amount" },
      { ...dateOnly, read: { vendor: "Harbor Power", currency: "USD" } },
      { ...dateOnly, read: { ...dateOnly.read, date: "2026-11-02" } },
    ])
      expect(avalonBillRowView(row(other)).label).toBe("Couldn't read this one");
    // A clean read whose date is in question already says so.
    expect(
      avalonBillRowView(
        row({
          ...dateOnly,
          problem: "The date is after today: check it.",
          readClean: true,
          check: "date",
          read: { ...dateOnly.read, date: "2027-01-02" },
        }),
      ).label,
    ).toBe("Check the date");
  });

  it("carries why Keep all left it", () => {
    const skipped = new Map([[SHA(1), "Already kept."]]);
    expect(avalonBillRowView(row(), { skipped }).skipped).toBe("Already kept.");
    expect(avalonBillRowView(row({ sha256: SHA(2) }), { skipped }).skipped).toBeNull();
  });

  it("shows To pay on the kept mail row only while the expense is open", () => {
    const mail = { from: "billing@inkspot.example", receivedAt: "2026-11-24T22:30:00.000Z" };
    const expense = row().expense!;
    expect(
      avalonBillRowView(row({ state: "kept", mail, expense: { ...expense, state: "open" } })).label,
    ).toBe("Kept · to pay");
    expect(
      avalonBillRowView(row({ state: "kept", mail, expense: { ...expense, state: "done" } })).label,
    ).toBe("Kept");
    expect(avalonBillRowView(row({ state: "kept", mail })).label).toBe("Kept");
  });

  it("says who mailed it and the day it arrived, in the reader's own zone", () => {
    const mail = { from: "billing@inkspot.example", receivedAt: "2026-11-24T22:30:00.000Z" };
    const line = (zone: string) =>
      avalonBillRowView(row({ mail }), { zone, locale: "en-GB" }).mailLine;
    expect(line("UTC")).toBe(
      "Read by Avalon Flow from a mail from billing@inkspot.example, received 24 Nov.",
    );
    expect(line("Asia/Kolkata")).toBe(
      "Read by Avalon Flow from a mail from billing@inkspot.example, received 25 Nov.",
    );
    expect(avalonBillRowView(row({ mail }), { zone: "UTC" }).accessibilityLabel).toContain(
      "Read by Avalon Flow from a mail from billing@inkspot.example",
    );
    expect(avalonBillRowView(row()).mailLine).toBeNull();
  });
});

describe("telling bills on one review apart", () => {
  const mailed = (n: number, read: AvalonBillRow["read"]) =>
    row({
      sha256: SHA(n),
      file: {
        ...row().file,
        attachmentId: `avalon-mail-${n}`,
        name: "Mail from billing@inkspot.example, 27 Nov.txt",
        mimeType: "text/plain",
      },
      read,
      mail: { from: "billing@inkspot.example", receivedAt: "2026-11-27T08:00:00.000Z" },
    });

  it("names each by vendor and amount once read, else as the host names it, else by its number", () => {
    const views = avalonBillRowViews([
      mailed(1, { vendor: "Inkspot Cloud", amount: "49", currency: "USD" }),
      mailed(2, { vendor: "Inkspot Cloud", amount: "120", currency: "USD" }),
      mailed(3, {}),
      mailed(4, { vendor: "Inkspot Cloud" }),
      { ...mailed(5, {}), name: "Photo 3 · bill 2 of 3" },
    ]);
    expect(views.map((view) => view.name)).toEqual([
      "Inkspot Cloud, $49.00",
      "Inkspot Cloud, $120.00",
      "Bill 3",
      "Bill 4",
      "Photo 3 · bill 2 of 3",
    ]);
    // Read aloud and on its receipt line by the host's name, else the file's.
    expect(views.map((view) => avalonBillName(view.row))).toEqual([
      ...Array(4).fill("Mail from billing@inkspot.example, 27 Nov.txt"),
      "Photo 3 · bill 2 of 3",
    ]);
    expect(views[4]!.accessibilityLabel.startsWith("Photo 3 · bill 2 of 3. ")).toBe(true);
  });

  it("adds the number when two read the same", () => {
    const same = { vendor: "Inkspot Cloud", amount: "49", currency: "USD" };
    expect(avalonBillRowViews([mailed(1, same), mailed(2, same)]).map((view) => view.name)).toEqual(
      ["Inkspot Cloud, $49.00, bill 1", "Inkspot Cloud, $49.00, bill 2"],
    );
  });

  it("shows a mailed bill's text as a file, and only a picture as a picture", () => {
    expect(avalonBillRowViews([mailed(1, {})])[0]!.asFile).toBe(true);
    expect(avalonBillRowView(row()).asFile).toBe(false);
    const pdf = { ...row().file, name: "bill.pdf", mimeType: "application/pdf" };
    expect(avalonBillRowView(row({ file: pdf })).asFile).toBe(true);
  });

  it("says once that Avalon couldn't read a bill", () => {
    for (const problem of [
      "Avalon Flow could not read this one",
      "Avalon could not read this one",
    ]) {
      const generic = avalonBillRowView(row({ state: "unreadable", problem }));
      expect([generic.label, generic.problem]).toEqual(["Couldn't read this one", null]);
      expect(generic.accessibilityLabel).not.toContain("could not read");
    }
    const why = avalonBillRowView(row({ state: "unreadable", problem: "It is for 0" }));
    expect(why.problem).toBe("It is for 0");
  });
});

describe("the files an add takes", () => {
  it("takes photos and PDFs and says why for anything else, before uploading", () => {
    expect(avalonBillFileRefusal({ name: "a.jpg", mimeType: "image/jpeg" })).toBeNull();
    expect(avalonBillFileRefusal({ name: "a.heic", mimeType: "image/heic" })).toBeNull();
    expect(avalonBillFileRefusal({ name: "bill.PDF", mimeType: "application/pdf" })).toBeNull();
    expect(avalonBillFileRefusal({ name: "bill.pdf", mimeType: "" })).toBeNull();
    expect(avalonBillFileRefusal({ name: "rates.xlsx", mimeType: "" })).toBe(AVALON_BILLS.notABill);
    expect(avalonBillFileRefusal({ name: "notes.txt", mimeType: "text/plain" })).toBe(
      AVALON_BILLS.notABill,
    );
  });
});

describe("a batch", () => {
  const summary = (
    batchId: string,
    addedAt: string,
    states: Partial<AvalonBillBatchSummary["states"]>,
  ): AvalonBillBatchSummary =>
    ({
      batchId,
      addedBy: "p-rhea",
      addedAt,
      chatId: "chat-1",
      widgetId: `bills:${batchId}`,
      bills: 4,
      states: {
        reading: 0,
        read: 0,
        kept: 0,
        dropped: 0,
        duplicate: 0,
        unreadable: 0,
        ...states,
      },
    }) as AvalonBillBatchSummary;

  it("lists every batch a page at a time, past the newest 50, and reads again only when bills change", async () => {
    const all = Array.from({ length: 120 }, (_, n) =>
      summary(`b-${n}`, "2026-11-01T10:00:00", { kept: 4 }),
    );
    const asked: Array<number | undefined> = [];
    const waiting: Array<() => void> = [];
    let changes = 1;
    const list = createAvalonBillBatchesList({
      read: (cursor) => {
        asked.push(cursor);
        const from = cursor ?? 0;
        const answer: AvalonBillsListResult = {
          batches: all.slice(from, from + 50),
          bills: [],
          ...(from + 50 < all.length ? { next: from + 50 } : {}),
        };
        return new Promise((resolve) => waiting.push(() => resolve(AsyncResult.success(answer))));
      },
      changes: () => changes,
      onChange: () => {},
    });
    const answer = async () => {
      waiting.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
    };
    list.start();
    await answer();
    expect(list.getState()).toMatchObject({ more: true, seq: 1 });
    expect(list.getState().records).toHaveLength(50);
    void list.loadMore();
    await answer();
    void list.loadMore();
    await answer();
    expect(asked).toEqual([undefined, 50, 100]);
    expect(list.getState().records.map((batch) => batch.batchId)).toEqual(
      all.map((batch) => batch.batchId),
    );
    expect(list.getState().more).toBe(false);

    list.changed(1);
    expect(waiting).toHaveLength(0);
    changes = 2;
    list.changed(2);
    expect(waiting).toHaveLength(1);
  });

  it("heads the batches that need someone, as the host put them first, and no heads out of order", () => {
    const needs = summary("b-1", "2026-11-20T09:00:00", { read: 1, kept: 1 });
    const dup = summary("b-2", "2026-11-10T09:00:00", { duplicate: 1 });
    const done = summary("b-3", "2026-11-23T09:00:00", { kept: 3 });
    const heads = (batches: ReadonlyArray<AvalonBillBatchSummary>) =>
      avalonBillBatchItems(batches).map((item) => (item.kind === "head" ? item.label : item.id));
    expect(heads([needs, dup, done])).toEqual([
      "Needs you",
      "b-1",
      "b-2",
      "Kept, dropped or still reading",
      "b-3",
    ]);
    expect(heads([needs])).toEqual(["Needs you", "b-1"]);
    expect(heads([done])).toEqual(["b-3"]);
    // An older host, newest first: no heads, each row still says whether it needs someone.
    expect(heads([done, needs])).toEqual(["b-3", "b-1"]);
    expect(
      avalonBillBatchItems([done, needs]).map((item) => item.kind === "batch" && item.needs),
    ).toEqual([false, true]);
  });

  it("counts only bills whose read has landed, and says what is still being read apart", () => {
    const counts = (states: Partial<AvalonBillBatchSummary["states"]>) => ({
      reading: 0,
      read: 0,
      kept: 0,
      dropped: 0,
      duplicate: 0,
      unreadable: 0,
      ...states,
    });
    // From the first second: nothing read yet is no bill count at all.
    expect(avalonBillBatchSentence(counts({ reading: 17 }), 17)).toBe("17 being read.");
    // A photo cut into pieces grows what is being read; the bills counted only ever grow.
    expect(avalonBillBatchSentence(counts({ reading: 35, unreadable: 1 }), 36)).toBe(
      "1 bill so far: 1 couldn't be read. 35 more being read.",
    );
    expect(avalonBillBatchSentence(counts({ reading: 4, read: 6, unreadable: 37 }), 47)).toBe(
      "43 bills so far: 6 to keep, 37 couldn't be read. 4 more being read.",
    );
    expect(avalonBillBatchSentence(counts({ read: 10, unreadable: 37 }), 47)).toBe(
      "47 bills: 10 to keep, 37 couldn't be read.",
    );
  });

  it("offers to read again every bill that reading again can change", () => {
    const unread = (n: number, overrides: Partial<AvalonBillRow> = {}) =>
      row({ sha256: SHA(n), state: "unreadable", expense: undefined, ...overrides });
    const views = avalonBillRowViews([
      unread(1, { problem: "Finance: The photo is blurred." }),
      unread(2, { problem: "Couldn't read: date", read: { vendor: "Harbor Cafe" } }),
      unread(3, { problem: "The date is after today: check it.", readClean: true, check: "date" }),
      unread(4, { problem: "Avalon Flow can't read this kind of photo.", wrongKind: true }),
      row({ sha256: SHA(5) }),
      row({ sha256: SHA(6), state: "reading", expense: undefined }),
    ]);
    expect(avalonBillsUnreadAgain(views).map((view) => view.key)).toEqual([SHA(1), SHA(2)]);
    expect(AVALON_BILLS.readUnreadAgain(2)).toBe("Read the 2 unread again");
    expect(AVALON_BILLS.readUnreadAgain(1)).toBe("Read the unread one again");
  });

  it("says how many Keep all kept, and why each other one wasn't", () => {
    expect(avalonBillsKeptAll({ kept: ["EXP-1", "EXP-2"], skipped: [] }).said).toBe(
      "Kept 2 expenses.",
    );
    const some = avalonBillsKeptAll({
      kept: ["EXP-1"],
      skipped: [{ sha256: SHA(5), key: "EXP-9", why: "Already kept." }],
    });
    expect(some.said).toBe("Kept 1 expense. 1 wasn't: why is on each.");
    // Bills left for a check are counted as that, apart from the rest.
    const checks = avalonBillsKeptAll({
      kept: ["EXP-1"],
      skipped: [
        { sha256: SHA(6), why: "Its amount needs a check.", check: true },
        { sha256: SHA(7), why: "Still being read." },
      ],
    });
    expect(checks.said).toBe("Kept 1 expense. 1 needs a check and 1 other wasn't: why is on each.");
    expect(some.skipped.get(SHA(5))).toBe("Already kept.");
  });

  it("draws its card with the host's sentence and a count while Avalon reads", () => {
    const card = (state: Record<string, unknown>) =>
      ({
        orgId: "org",
        type: "bill_batch",
        state: {
          text: "Reading 12 bills: 4 done.",
          batchId: "b-1",
          total: 12,
          done: 4,
          counts: { read: 3, duplicate: 1, unreadable: 0, already: 0 },
          addedBy: "p-rhea",
          ...state,
        },
      }) as unknown as AvalonWidget;
    expect(avalonBillBatchCardView(card({ status: "reading" }))).toEqual({
      orgId: "org",
      batchId: "b-1",
      text: "Reading 12 bills: 4 done.",
      reading: true,
      progress: "4 of 12",
      // An older host draws none of these: the card is its sentence and Review.
      totals: [],
      needs: [],
      needsMore: null,
      keepable: null,
    });
    expect(avalonBillBatchCardView(card({ status: "done", done: 12 }))?.progress).toBeNull();
    // Held by the reader's daily limit: the host's sentence says so, and no count looks alive.
    const paused =
      "Reading 12 bills: 4 done. Paused until 00:00: today's limit for Finance is used up.";
    expect(
      avalonBillBatchCardView(
        card({ status: "reading", text: paused, pausedUntil: "2026-11-25T00:00:00.000Z" }),
      ),
    ).toMatchObject({ text: paused, reading: true, progress: null });
    // Reading goes on: the field is gone and the count is back.
    expect(avalonBillBatchCardView(card({ status: "reading" }))?.progress).toBe("4 of 12");
  });
});

const KEEPABLE = { count: 41, revision: "0123456789abcdef01234567" };
const doneCard = (state: Record<string, unknown> = {}) =>
  ({
    orgId: "org",
    type: "bill_batch",
    state: {
      text: "48 bills from 17 photos: 41 read cleanly, 7 need you.",
      batchId: "b-1",
      status: "done",
      total: 17,
      done: 17,
      counts: { read: 41, duplicate: 1, unreadable: 6, already: 0 },
      addedBy: "p-rhea",
      totals: [
        {
          currency: "INR",
          categories: [
            { category: "Meals", amount: "4320" },
            { category: "Travel", amount: "1150.50" },
            { category: "No category", amount: "300" },
          ],
        },
        { currency: "USD", categories: [{ category: "Software", amount: "49.00" }] },
      ],
      needs: [
        { name: "Photo 3, bill 2", reason: "no date printed." },
        { name: "Photo 7, bill 1", reason: "two different totals." },
      ],
      needsMore: 2,
      keepable: KEEPABLE,
      ...state,
    },
  }) as unknown as AvalonWidget;

describe("the bills card in chat", () => {
  it("says the host's totals per currency, its needs by name, and what is left for Review", () => {
    const view = avalonBillBatchCardView(doneCard());
    expect(view).toMatchObject({
      text: "48 bills from 17 photos: 41 read cleanly, 7 need you.",
      totals: ["Meals ₹4,320 · Travel ₹1,150.50 · No category ₹300", "Software $49"],
      needs: ["Photo 3, bill 2: no date printed.", "Photo 7, bill 1: two different totals."],
      needsMore: "And 2 more in Review.",
      keepable: KEEPABLE,
    });
    expect(avalonBillBatchCardView(doneCard({ needsMore: 1 }))?.needsMore).toBe(
      "And 1 more in Review.",
    );
    expect(avalonBillBatchCardView(doneCard({ needsMore: 0 }))?.needsMore).toBeNull();
    expect(
      avalonBillBatchCardView(
        doneCard({ said: ["Amount 15"], saidMore: "And another correction" }),
      )?.needs.slice(0, 2),
    ).toEqual(["Amount 15", "And another correction"]);
    expect(
      avalonBillBatchCardView(
        doneCard({
          notes: [
            "Sender not confirmed by the mail server.",
            "Not read from billing@inkspot.example: notes.zip (not a photo or PDF).",
          ],
        }),
      )?.needs.slice(0, 2),
    ).toEqual([
      "Sender not confirmed by the mail server.",
      "Not read from billing@inkspot.example: notes.zip (not a photo or PDF).",
    ]);
    expect(
      avalonBillRowView(
        row({
          mail: {
            from: "billing@inkspot.example",
            receivedAt: "2026-11-16T00:00:00.000Z",
            unconfirmed: true,
          },
        }),
        { zone: "UTC", locale: "en-US" },
      ).mailLine,
    ).toContain("Sender not confirmed by the mail server.");
    // A refund leaves a category below zero; a figure that won't read stays as sent.
    expect(
      avalonBillBatchCardView(
        doneCard({
          totals: [{ currency: "EUR", categories: [{ category: "Office", amount: "-12.5" }] }],
        }),
      )?.totals,
    ).toEqual(["Office −€12.50"]);
  });

  it("offers Keep to the owners while it can, and Review to them always", () => {
    const owner = { ownerLevel: true, canKeep: true };
    const view = (state: Record<string, unknown> = {}) => avalonBillBatchCardView(doneCard(state))!;
    expect(avalonBillCardButtons(view(), owner)).toEqual({
      keep: "Keep all 41 that read cleanly",
      review: true,
    });
    expect(avalonBillCardButtons(view({ keepable: { ...KEEPABLE, count: 1 } }), owner).keep).toBe(
      "Keep 1 that read cleanly",
    );
    // Nothing clean, still reading, or drawn by an older host: Review alone.
    for (const state of [
      { keepable: { ...KEEPABLE, count: 0 } },
      { status: "reading" },
      { keepable: undefined },
    ])
      expect(avalonBillCardButtons(view(state), owner)).toEqual({ keep: null, review: true });
    // A device that may not keep, and a teammate: no Keep; a teammate no Review either.
    expect(avalonBillCardButtons(view(), { ownerLevel: true, canKeep: false }).keep).toBeNull();
    expect(avalonBillCardButtons(view(), { ownerLevel: false, canKeep: true })).toEqual({
      keep: null,
      review: false,
    });
  });

  it("says the card is stale by the host's tag, and any other failure in the usual words", async () => {
    const failing = (error: unknown) => async () => AsyncResult.failure(Cause.fail(error)) as never;
    expect(
      await avalonBillCardKeep({
        online: () => true,
        send: failing(new AvalonBillsKeepReadChanged({ message: "changed" })),
      }),
    ).toEqual({ _tag: "stale", text: AVALON_BILLS.card.stale });
    expect(AVALON_BILLS.card.stale).toBe(
      "These bills changed since this card was drawn: look again.",
    );
    // The words alone are not the tag.
    expect(
      await avalonBillCardKeep({
        online: () => true,
        send: failing(
          new AvalonChatError({
            reason: "not_allowed",
            message: "These bills changed since this card was drawn: look again.",
          }),
        ),
      }),
    ).toMatchObject({ _tag: "failed" });
    expect(
      await avalonBillCardKeep({ online: () => false, send: failing(new Error("never sent")) }),
    ).toMatchObject({ _tag: "failed", text: expect.stringMatching(/./) });
    expect(
      await avalonBillCardKeep({
        online: () => true,
        send: async () => AsyncResult.success({ kept: [], skipped: [] }) as never,
      }),
    ).toEqual({ _tag: "kept" });
  });
});

describe("where bills are added", () => {
  it("goes to the agent that reads them, as the host picks it", () => {
    const lead = (agentId: string, domain: string, retired?: string) => ({
      agentId,
      name: agentId,
      domain,
      ...(retired === undefined ? {} : { retired }),
    });
    const sales = lead("Harbor Sales", "growth");
    const chief = lead("Chief of staff", "chief-of-staff");
    const finance = lead("Books", "finance");
    expect(avalonBillReader([sales, chief, finance])).toBe(finance);
    // No Finance: the Chief of staff, never an agent whose name only sounds like money.
    expect(avalonBillReader([lead("Money matters", "growth"), chief])).toBe(chief);
    expect(avalonBillReader([lead("Books", "finance", "2026-11-01"), sales, chief])).toBe(chief);
    expect(avalonBillReader([sales])).toBe(sales);
    expect(avalonBillReader([])).toBeNull();
  });

  it("tells a read that failed from one on its way, and keeps the last answer through a failure", () => {
    const finance = { domain: "finance" };
    const read = AsyncResult.success({ leads: [finance] });
    const cause = Cause.fail(new Error("cut off"));
    expect(avalonBillReaderState(AsyncResult.initial(true))).toEqual({ _tag: "loading" });
    expect(avalonBillReaderState(AsyncResult.failure(cause))).toEqual({
      _tag: "failed",
      cause,
      retrying: false,
    });
    expect(avalonBillReaderState(AsyncResult.success({ leads: [] }))).toEqual({ _tag: "none" });
    expect(avalonBillReaderState(read)).toEqual({ _tag: "ready", reader: finance });
    expect(
      avalonBillReaderState(
        AsyncResult.failureWithPrevious(cause, { previous: Option.some(read) }),
      ),
    ).toEqual({ _tag: "ready", reader: finance });
  });
});

describe("a bill not read cleanly, fixed and kept", () => {
  const partly = row({
    state: "unreadable",
    expense: undefined,
    problem: "Couldn't read: date",
    read: {
      vendor: "Harbor Cafe",
      amount: "1200",
      currency: "USD",
      tax: "60",
      category: "Meals",
      number: "HC-12",
    },
  });

  it("starts with every figure read, the missing ones marked as needed", () => {
    const draft = avalonBillFixStart(partly, "INR", ["meals", "travel"]);
    expect(draft).toEqual({
      vendor: "Harbor Cafe",
      date: "",
      amount: "1200",
      currency: "USD",
      tax: "60",
      category: "meals",
      number: "HC-12",
    });
    expect(avalonBillFixNeeds(draft)).toEqual(["date"]);
    // Nothing read for the currency: the company's own.
    const blank = avalonBillFixStart(row({ state: "unreadable", read: {} }), "INR", []);
    expect([blank.currency, avalonBillFixNeeds(blank)]).toEqual([
      "INR",
      ["vendor", "date", "amount"],
    ]);
  });

  it("names what is still needed in one line, and opens on the first of it", () => {
    const draft = avalonBillFixStart(partly, "INR", []);
    expect(
      [[], ["date"], ["date", "amount"], ["vendor", "date", "amount"]].map((needs) =>
        avalonBillFixStillNeeded(needs as ReturnType<typeof avalonBillFixNeeds>),
      ),
    ).toEqual([
      null,
      "Still needed: date.",
      "Still needed: date and amount.",
      "Still needed: who was paid, date and amount.",
    ]);
    expect(avalonBillFixFirstNeed(draft)).toBe("date");
    expect(avalonBillFixFirstNeed({ ...draft, vendor: " ", amount: "" })).toBe("vendor");
    expect(avalonBillFixFirstNeed({ ...draft, date: "2026-11-06" })).toBeNull();
  });

  it("keeps only once every needed figure is in, each as plain figures in its currency", () => {
    const draft = {
      ...avalonBillFixStart(partly, "INR", ["meals"]),
      paymentStatus: "paid" as const,
    };
    const local = avalonLocalBillFix(
      {
        ...draft,
        date: "2026-11-06",
        currency: "KWD",
        amount: "1.234",
        tax: "0.125",
        paymentStatus: "paid",
      },
      "de-DE",
    );
    expect(local).toMatchObject({ amount: "1,234", tax: "0,125" });
    expect(avalonBillFixInput(local, "de-DE")).toMatchObject({
      ok: true,
      entered: { currency: "KWD", amount: "1.234", tax: "0.125" },
    });
    expect(avalonBillFixInput({ ...local, amount: "50 CR" })).toMatchObject({
      ok: false,
      field: "amount",
      problem: expect.stringContaining("50 crore"),
    });
    expect(avalonBillFixInput({ ...local, amount: "10", tax: "2 Cr" })).toMatchObject({
      ok: false,
      field: "tax",
      problem: expect.stringContaining("2 crore"),
    });
    expect(avalonBillFixInput(local)).toMatchObject({
      ok: false,
      field: "amount",
      problem: expect.stringContaining("two ways"),
    });
    expect(avalonBillFixInput(draft)).toEqual({
      ok: false,
      field: "date",
      problem: "Enter the date.",
    });
    expect(avalonBillFixInput({ ...draft, date: "2026-11-06", amount: "0" })).toEqual({
      ok: false,
      field: "amount",
      problem: "Enter the amount.",
    });
    expect(avalonBillFixInput({ ...draft, date: "2026-11-06", tax: "some" })).toEqual({
      ok: false,
      field: "tax",
      problem: "The tax isn't a valid amount.",
    });
    expect(
      avalonBillFixInput({ ...draft, date: "2026-11-06", amount: "1,250.5", number: " ", tax: "" }),
    ).toEqual({
      ok: true,
      entered: {
        vendor: "Harbor Cafe",
        date: "2026-11-06",
        amount: "1250.50",
        paymentStatus: "paid",
        currency: "USD",
        category: "meals",
      },
    });
    // A code typed with the amount names its own currency.
    expect(avalonBillFixInput({ ...draft, date: "2026-11-06", amount: "JPY 1200" })).toMatchObject({
      ok: true,
      entered: { amount: "1200", currency: "JPY", tax: "60" },
    });
  });
});

it("reviews and fixes the effective bill, not the reader's superseded amount", () => {
  const bill = row({
    read: {
      vendor: "Harbor Cafe",
      date: "2026-11-06",
      amount: "150",
      currency: "EUR",
      paymentStatus: "unpaid",
    },
    said: { amount: "15", category: "meals" },
  });
  expect(avalonBillRowView(bill).name).toContain("15.00");
  expect(avalonBillRowView(bill).fields).toContainEqual({
    key: "paymentStatus",
    label: "Payment status",
    value: "Unpaid",
  });
  const draft = avalonBillFixStart(bill, "EUR", []);
  expect(draft).toMatchObject({ amount: "15", category: "meals" });
  expect(avalonBillFixInput({ ...draft, category: "travel" })).toMatchObject({
    entered: { amount: "15.00", paymentStatus: "unpaid" },
  });
  expect(avalonBillFixInput({ ...draft, amount: "-0,50", tax: "-0,05" })).toMatchObject({
    entered: { amount: "-0.50", tax: "-0.05" },
  });
  for (const tax of ["0.01", "-0.51"])
    expect(avalonBillFixInput({ ...draft, amount: "-0.50", tax })).toMatchObject({
      ok: false,
      field: "tax",
    });
});
