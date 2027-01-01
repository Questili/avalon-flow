import {
  AVALON_READ_STOPPED,
  type AvalonEngineColumn,
  type AvalonEngineDoable,
  type AvalonEngineFigure,
  type AvalonEngineListBlock,
  type AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import { describe, expect, it } from "vite-plus/test";

import { avalonFigureLook, avalonPanelShown } from "./panel.ts";
import { avalonShortList, avalonStack } from "./stack.ts";
import { avalonLandedList, avalonTabsHeld } from "./tabHooks.ts";
import { AVALON_ENGINE_SAMPLE_TODAY, AVALON_ENGINE_SAMPLES } from "./samples.testkit.ts";
import {
  avalonGlance,
  avalonUnused,
  avalonListLook,
  avalonRowName,
  avalonTabRow,
  spaceLook,
  type AvalonListLook,
  type AvalonLookContext,
} from "./spaceLook.ts";

const context: AvalonLookContext = {
  now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
  zone: "Asia/Kolkata",
  readerZone: "Asia/Kolkata",
  locale: "en-GB",
};
const lookAt = (name: keyof typeof AVALON_ENGINE_SAMPLES) =>
  spaceLook(AVALON_ENGINE_SAMPLES[name], context);
const listsOf = (name: keyof typeof AVALON_ENGINE_SAMPLES) =>
  lookAt(name).blocks.filter((one): one is AvalonListLook => one._tag === "list");
const rowsOf = (list: AvalonListLook | undefined) =>
  list?.rows.map((row) =>
    [row.title, ...row.second.map((one) => one.text), row.trailing?.text]
      .filter((one) => one !== undefined)
      .join(" | "),
  );

describe("a Space's page at first sight", () => {
  const sample = AVALON_ENGINE_SAMPLES.invoiceList;
  const [mine] = sample.blocks.filter((one) => one._tag === "list");
  const money = (minor: number) => ({
    _tag: "money" as const,
    amounts: [{ minor, currency: "INR" }],
  });
  const total = (
    name: string,
    value: AvalonEngineFigure["value"],
    more: Partial<AvalonEngineFigure> = {},
  ): AvalonEngineFigure => ({
    name,
    label: name,
    type: typeof value === "number" ? { _tag: "number" } : { _tag: "money" },
    value,
    ...more,
  });
  const pageOf = (
    items: ReadonlyArray<AvalonEngineFigure>,
    ...rest: AvalonEnginePageView["blocks"]
  ) => spaceLook({ ...sample, blocks: [{ _tag: "figures", id: "now", items }, ...rest] }, context);
  const panelIn = (look: ReturnType<typeof pageOf>) => {
    const panel = look.blocks.find((one) => one._tag === "panel");
    return panel && [panel.lead, ...panel.rest].map((one) => one?.name);
  };
  const months = (name: string, ...values: ReadonlyArray<number>): AvalonEngineFigure =>
    total(`${name} by month`, 9, {
      parts: values.map((value, at) => ({ key: `2026-0${at + 1}`, value })),
    });
  const chart = (id: string, ...series: ReadonlyArray<AvalonEngineFigure>) => ({
    _tag: "bars" as const,
    id,
    label: id,
    series,
  });

  it("leads with the first number that says something, and never holds back what is late", () => {
    const page = pageOf(
      [
        total("bank", null),
        total("open", 4),
        total("tax", money(0), { period: "This month" }),
        ...["a", "b", "c", "d", "e"].map((name) => total(name, 3)),
        total("overdue", money(500), { late: true }),
      ],
      mine!,
    );
    const { look, held } = avalonPanelShown(page);
    expect(panelIn(look)).toEqual(["open", "a", "b", "c", "d", "overdue"]);
    expect(held).toBe(3);
    const all = avalonPanelShown(page, { all: true }).look;
    expect(panelIn(all)).toEqual(["open", "a", "b", "c", "d", "e", "overdue", "bank", "tax"]);
  });

  it("keeps every number of a record's page, a search or not, and its charts below its lists", () => {
    const { blocks } = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const items = [...["a", "b", "c", "d", "e", "f"].map((name) => total(name, 3)), total("z", 0)];
    const own = spaceLook(
      {
        ...AVALON_ENGINE_SAMPLES.invoiceRecord,
        blocks: [{ _tag: "figures", id: "now", items }, chart("m", months("won", 1, 2)), ...blocks],
      },
      context,
    );
    const { look, held } = avalonPanelShown(own, { searching: true });
    expect(panelIn(look)).toEqual(items.map((one) => one.name));
    expect(held).toBe(0);
    expect(look.blocks.at(-1)).toMatchObject({ _tag: "panel", lead: null, charts: [{ id: "m" }] });
  });

  it("says nothing where there is nothing to say, and keeps its zeros where that is all there is", () => {
    const none = [total("bank", null), total("open", 0)];
    expect(panelIn(pageOf(none, chart("months", months("won")), mine!))).toBeUndefined();
    expect(panelIn(pageOf(none))).toEqual(["bank", "open"]);
    expect(panelIn(pageOf([total("owed", money(0), { partly: true })], mine!))).toEqual(["owed"]);
    const charted = pageOf([total("open", 4), total("late", 0)], chart("m", months("won", 1, 2)));
    expect(avalonPanelShown(charted)).toMatchObject({ look: charted, held: 1 });
    expect(panelIn(avalonPanelShown(charted, { all: true }).look)).toEqual(["open", "late"]);
  });

  it("leads with a number and not with one that couldn't be read, which still says so", () => {
    const slow = total("slow", AVALON_READ_STOPPED, { type: { _tag: "text" } });
    const { look } = avalonPanelShown(pageOf([slow, total("open", 4)], mine!));
    const panel = look.blocks.find((one) => one._tag === "panel");
    expect(panel?.lead?.name).toBe("open");
    expect(panel?.rest).toMatchObject([{ stopped: true, text: AVALON_READ_STOPPED }]);
  });

  it("draws the charts that compare something, and not again what one already says", () => {
    const page = pageOf(
      [total("open", 4), total("won in this_month", 2), total("lost in this_month", 1)],
      chart("first", months("won", 1, 2)),
      chart("one", months("lost", 1)),
      chart("second", months("heard", 3, 4)),
      chart("third", months("met", 3, 4)),
      mine!,
    );
    const { look, held } = avalonPanelShown(page);
    const panel = look.blocks.find((one) => one._tag === "panel");
    expect(panel?.charts.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(panelIn(look)).toEqual(["open", "lost in this_month"]);
    expect(held).toBe(3);
    expect(avalonPanelShown(page, { all: true }).look).toEqual(page);
    // They count what a search leaves out.
    const found = avalonPanelShown(page, { all: true, searching: true }).look;
    expect(found.blocks.map((one) => one._tag)).toEqual(["list"]);
  });

  it("names a day without its year under a bar, and with it when the bar is read out", () => {
    const moved = total("moved by day", 5, {
      parts: [
        { key: "2026-12-31", value: 2 },
        { key: "2027-01-01", value: 3 },
      ],
    });
    const page = { ...sample, blocks: [chart("days", moved), mine!] };
    const look = spaceLook(page, { ...context, now: Date.parse("2027-01-01T06:00:00Z") });
    const panel = look.blocks.find((one) => one._tag === "panel");
    const groups = panel?.charts[0]?.plots[0]?.groups ?? [];
    expect(groups.map(({ label }) => label)).toEqual(["31 Dec", "1 Jan"]);
    expect(groups[0]?.bars[0]?.spoken).toContain("2026");
  });

  it("gives a row only to what there is some of, and to none when that is where it is", () => {
    const by = total("open by store", 5, {
      parts: [
        { key: "", value: 2 },
        { key: "a", value: 0 },
        { key: "b", value: 3 },
      ],
    });
    const look = pageOf([], chart("stores", by), mine!);
    const panel = look.blocks.find((one) => one._tag === "panel");
    expect(panel?.charts[0]?.plots[0]?.groups.map(({ key }) => key)).toEqual(["b", ""]);
  });

  it("keeps a month with nothing in its place, and each currency on a scale of its own", () => {
    const paid = total("paid by month", money(1), {
      parts: [
        { key: "2025-11", value: money(200) },
        {
          key: "2026-02",
          value: {
            _tag: "money",
            amounts: [
              { minor: -100, currency: "INR" },
              { minor: 5, currency: "USD" },
            ],
          },
        },
      ],
    });
    const late = { ...sample, blocks: [chart("months", paid), mine!] };
    const look = spaceLook(late, { ...context, now: Date.parse("2026-02-09T06:00:00Z") });
    const panel = look.blocks.find((one) => one._tag === "panel");
    const plots = panel?.charts[0]?.plots ?? [];
    expect(plots.map(({ label }) => label)).toEqual(["INR", "USD"]);
    expect(plots[0]?.groups.map(({ label }) => label)).toEqual(["Nov", "Dec", "Jan ’26", "Feb"]);
    expect(plots[0]?.groups.map(({ bars }) => bars[0]?.share)).toEqual([2 / 3, 0, 0, -1 / 3]);
    expect(plots[0]?.below).toBeCloseTo(1 / 3);
    const over = { ...late, blocks: [chart("months", { ...paid, period: "Last month" }), mine!] };
    const past = spaceLook(over, { ...context, now: Date.parse("2026-03-09T06:00:00Z") });
    const last = past.blocks.find((one) => one._tag === "panel");
    expect(last?.charts[0]?.plots[0]?.groups.at(-1)?.key).toBe("2026-02");
  });

  it("says a step once when every row is at it, and gives its room to what differs", () => {
    const step = {
      name: "stage",
      label: "Stage",
      type: {
        _tag: "choice" as const,
        of: [
          { id: "open", label: "Open" },
          { id: "shut", label: "Shut" },
        ],
      },
      worked: false,
      editable: false,
    };
    const { by: _by, groups: _groups, facts: _facts, ...plain } = mine!;
    const rows = (stage: (at: number) => string) =>
      Array.from({ length: 5 }, (_, at) => ({
        ...mine!.rows[0]!,
        id: `r${at}`,
        cells: { ...mine!.rows[0]!.cells, stage: stage(at) },
      }));
    const listOf = (stage: (at: number) => string) =>
      avalonListLook(
        {
          ...plain,
          views: ["rows"],
          columns: [step, ...plain.columns],
          rows: rows(stage),
          count: 5,
        },
        context,
      );
    const open = listOf(() => "open");
    expect(open.lead).toBe("name");
    expect(open.same.map(({ text }) => text)).toContain("Open");
    expect(open.columns.map(({ name }) => name)).not.toContain("stage");
    expect(listOf((at) => (at === 0 ? "shut" : "open")).lead).toBe("stage");
  });

  it("stands lists under each other, late first and empty ones left out", () => {
    const plain = mine!.rows.map(({ late: _late, ...row }) => ({ ...row, done: false }));
    const calm: AvalonEngineListBlock = { ...mine!, columns: [], facts: {}, rows: plain };
    const late = { ...calm, id: "late", rows: [{ ...plain[0]!, id: "x", late: true }], count: 1 };
    const none = { ...calm, id: "none", rows: [], count: 0 };
    const stack = avalonStack(pageOf([], none, calm, late));
    expect(stack.blocks.map(({ id }) => id)).toEqual(["late", calm.id]);
    expect(stack.short).toBe(true);
    // "All" would say again what stands above it, so it is a name at the end.
    const all = { ...calm, id: "all", rows: [...late.rows, ...plain] };
    const paid = { ...calm, id: "paid", rows: [{ ...plain[0]!, id: "y" }], count: 1 };
    const told = avalonStack(pageOf([], late, all, paid));
    expect(told.blocks.map(({ id }) => id)).toEqual(["late", "paid", "all"]);
    expect([...told.named]).toEqual(["all"]);
    // With nothing anywhere, one line says so, not one for each.
    const empty = avalonStack(pageOf([], none, { ...none, id: "other" }));
    expect(empty.blocks.map(({ id }) => id)).toEqual(["none"]);
    expect(empty.short).toBe(false);
  });

  it("starts a list with its first rows, the one just added among them, whatever it opens as", () => {
    const rows = Array.from({ length: 9 }, (_, at) => ({ ...mine!.rows[0]!, id: `r${at}` }));
    const long = { ...mine!, views: ["board" as const], rows, count: 40 };
    const idsOf = (landed?: string) => {
      const list = avalonShortList(long, context, landed);
      return [list.view, list.lanes.length, ...list.rows.map(({ id }) => id)];
    };
    expect(idsOf()).toEqual(["rows", 0, "r0", "r1", "r2"]);
    expect(idsOf("r7")).toEqual(["rows", 0, "r7", "r0", "r1"]);
    const four = avalonShortList({ ...long, rows: rows.slice(0, 4), count: 4 }, context);
    expect(four.rows).toHaveLength(4);
  });
});

describe("spaceLook", () => {
  it.each([
    ["clinicDay", "Book appointment", ["time"]],
    ["clinicPatient", undefined, ["level", "stage"]],
    ["invoiceList", "New invoice", ["level"]],
    ["invoiceRecord", "Record payment", ["entry", "name"]],
    ["taskBoard", "New task", ["tick"]],
    ["projectPage", undefined, ["tick", "tick", "level"]],
    ["emptySpace", "Add item", ["level"]],
    ["longNames", undefined, ["stage"]],
    ["seesLittle", undefined, ["name"]],
  ] as const)("%s has its main button and a lead for every list", (name, main, leads) => {
    expect(lookAt(name).can.main?.label).toBe(main);
    expect(listsOf(name).map((one) => one.lead)).toEqual(leads);
  });

  it("says what an invoice is waiting for, and marks only the late day", () => {
    expect(lookAt("invoiceRecord").head).toMatchObject({
      text: "Sent · ₹24,000 of ₹59,000 left",
      late: "7 days late",
    });
    const [late, , , draft] = listsOf("invoiceList")[0]!.rows;
    expect(late!.second.map((one) => [one.text, one.tone])).toEqual([
      ["due 15 Dec", "late"],
      ["Nila Foods", "plain"],
      ["Overdue", "plain"],
    ]);
    // A draft owes nothing yet; a full bar would read as paid.
    expect(draft!.lead).toEqual({ _tag: "none" });
  });

  it("heads a numbered record by whom it is for, and keeps its number beside that", () => {
    const { invoiceList, invoiceRecord } = AVALON_ENGINE_SAMPLES;
    const headed = { number: "number", for: "client" };
    const [list] = invoiceList.blocks.filter((one) => one._tag === "list");
    const draw = (
      rows: AvalonEngineListBlock["rows"],
      options: Parameters<typeof avalonListLook>[2] = {},
    ) => avalonListLook({ ...list!, rows, facts: { ...list!.facts, headed } }, context, options);
    const [late] = list!.rows;
    const shut = {
      ...late!,
      id: "invoices:99",
      cells: {
        ...late!.cells,
        client: { _tag: "links" as const, to: [{ id: null, title: "Private" }] },
      },
    };
    const look = draw([...list!.rows, shut]);
    expect(look.titleColumn?.name).toBe("client");
    expect(look.columns.map((one) => one.name)).toContain("number");
    expect(look.rows[0]).toMatchObject({
      title: "Nila Foods",
      spoken: expect.stringContaining(late!.title),
    });
    // Right after its day: a long line is cut from the end, and two bills of one client differ by it.
    expect(look.rows[0]!.second.map((one) => one.text)).toEqual([
      "due 15 Dec",
      late!.title,
      "Overdue",
    ]);
    expect(look.rows.map(avalonRowName)).toContain(`Nila Foods, ${late!.title}`);
    // A draft has no number yet, and keeps the words it went by.
    const draft = {
      ...late!,
      id: "invoices:98",
      title: "Nila Foods · First half",
      cells: { ...late!.cells, number: null },
    };
    const drafted = draw([...list!.rows, draft]).rows.at(-1)!;
    expect([drafted.title, drafted.number]).toEqual(["Nila Foods · First half", null]);
    // Whom it is for may be closed to this reader, or not be said.
    expect(look.rows.at(-1)!.title).toBe(late!.title);
    expect(look.rows.at(-1)!.second.map((one) => one.text)).not.toContain(late!.title);

    // Under the client's own name, or on their page, the number is what tells them apart.
    const client = late!.cells.client as { readonly to: ReadonlyArray<{ readonly id: string }> };
    const theirs = { ...late!, id: client.to[0]!.id, title: "Nila Foods" };
    expect(draw([late!], { about: theirs }).rows[0]!.title).toBe(late!.title);
    expect(draw(list!.rows, { group: "client" }).rows[0]!.title).toBe(late!.title);

    const about = invoiceRecord.about!;
    const page = (to: string | null) =>
      spaceLook(
        {
          ...invoiceRecord,
          about: {
            ...about,
            facts: { ...about.facts, headed },
            row: {
              ...about.row,
              cells: {
                ...about.row.cells,
                number: invoiceRecord.screen.title,
                client: { _tag: "links", to: [{ id: to, title: "Nila Foods" }] },
              },
            },
          },
        },
        context,
      );
    expect(page("clients:41")).toMatchObject({
      title: "Nila Foods",
      head: { number: invoiceRecord.screen.title, late: "7 days late" },
    });
    expect(page(null)).toMatchObject({
      title: invoiceRecord.screen.title,
      head: { number: null },
    });
  });

  it("urges the step on, wherever the page lists the way out and the step back", () => {
    const { invoiceRecord } = AVALON_ENGINE_SAMPLES;
    const about = invoiceRecord.about!;
    const pay = about.can.find((one) => one.id === "add")!;
    const move = (id: string, to: string) => ({ ...pay, id, asks: [], to });
    const kinds = invoiceRecord.space.kinds.map((kind) =>
      kind.kind === about.row.kind
        ? {
            ...kind,
            stages: ["sent", "accepted", "billed", "lost"].map((id) => ({ id, label: id })),
          }
        : kind,
    );
    const can = [move("refuse", "lost"), move("back", "sent"), pay];
    const page = {
      ...invoiceRecord,
      space: { ...invoiceRecord.space, kinds },
      about: { ...about, stage: "accepted", can },
      blocks: [{ _tag: "buttons" as const, id: "do", can }],
    };
    expect(spaceLook(page, context).can.main).toBe(pay);
    // An accepted quote is done, and its invoice is still to be made.
    const make = { ...move("bill", "accepted"), makes: "bills" };
    const row = { ...about.row, done: true };
    const made = { ...page, blocks: [], about: { ...page.about, row, can: [...can, make] } };
    expect(spaceLook(made, context).can).toMatchObject({ main: make, back: null });
  });

  it("keeps only the step that opens a finished record again in sight", () => {
    const { invoiceRecord } = AVALON_ENGINE_SAMPLES;
    const about = invoiceRecord.about!;
    const move = (id: string, more: Partial<AvalonEngineDoable> = {}): AvalonEngineDoable => ({
      id,
      kind: about.row.kind,
      label: id,
      asks: [],
      confirm: false,
      ...more,
    });
    const canOf = (done: boolean, can: ReadonlyArray<AvalonEngineDoable>) =>
      spaceLook(
        {
          ...invoiceRecord,
          about: { ...about, stage: "issued", can, row: { ...about.row, done } },
          blocks: [],
        },
        context,
      ).can;
    const edit = move("edit");
    const reopen = move("reopen", { to: "issued", reopens: true });
    const [voided, undo] = [move("void", { to: "void" }), move("restore")];
    const ended = canOf(true, [edit, voided, reopen]);
    expect([ended.main, ended.back]).toEqual([null, reopen]);
    expect(ended.more).toEqual([edit, voided]);
    // A paid invoice asks for nothing: voiding it, or taking a void back, waits in the menu.
    const paid = canOf(true, [edit, undo, voided]);
    expect([paid.main, paid.back, paid.more]).toEqual([null, null, [edit, undo, voided]]);
    expect(canOf(false, [edit, reopen]).back).toBeNull();
  });

  it("says who has a record once, keeps to what was filled in, and offers each add once", () => {
    const { invoiceRecord } = AVALON_ENGINE_SAMPLES;
    const about = invoiceRecord.about!;
    const column = (name: string, over = {}) => ({
      name,
      label: name,
      type: { _tag: "text" as const },
      worked: false,
      editable: true,
      ...over,
    });
    const person = { _tag: "person" as const, many: false };
    const cells = {
      sort: "usual",
      told: "Yes",
      fee: { _tag: "money" as const, amounts: [{ minor: 500, currency: "EUR" }] },
      size: null,
      keeper: { _tag: "people" as const, who: [{ id: "asha", name: "Asha" }] },
    };
    const add = {
      ...about.can.find((one) => one.id === "add")!,
      kind: "people",
      label: "Add person",
    };
    const row = { ...about.row, done: false, cells };
    const list = invoiceRecord.blocks.find((one) => one._tag === "list")!;
    const page = (can: AvalonEnginePageView["about"] & {}): AvalonEnginePageView => ({
      ...invoiceRecord,
      about: can,
      blocks: [
        ...["one", "two"].map((id) => ({ ...list, id, kind: "people", can: [add] })),
        {
          _tag: "record",
          id: "record",
          row,
          columns: [
            column("sort", { preset: "usual" }),
            column("only", { preset: "usual", applies: [{ field: "sort", is: ["other"] }] }),
            column("told", { preset: "No" }),
            column("fee", { type: { _tag: "money" } }),
            column("size"),
            column("keeper", { type: person }),
          ],
        },
      ],
    });
    const mine = { ...about, row, can: [add], facts: { who: "keeper" } };
    const look = spaceLook(page(mine), context);
    const [record] = look.blocks;
    if (record?._tag !== "record") throw new Error("its own fields come first");
    expect(record.fields.map((one) => one.name)).toEqual(["told", "fee"]);
    expect(record.folded.map((one) => one.name)).toEqual(["sort", "size", "keeper"]);
    expect(look.head?.holder).toBe("Asha has it");
    expect(spaceLook(page(mine), { ...context, me: "asha" }).head?.holder).toBe("You have it");
    // The main button adds one, so no list and no menu does.
    const adds = (one: typeof look) => [
      one.can.main?.label,
      one.can.more.length,
      ...one.blocks.flatMap((block) => (block._tag === "list" ? [block.add?.label] : [])),
    ];
    expect(adds(look)).toEqual(["Add person", 0, undefined, undefined]);
    const step = { ...add, id: "send", kind: row.kind, asks: [], label: "Send" };
    const both = { ...page({ ...mine, can: [step, add] }) };
    const buttons = [{ _tag: "buttons" as const, id: "do", can: [step] }];
    expect(adds(spaceLook({ ...both, blocks: [...buttons, ...both.blocks] }, context))).toEqual([
      "Send",
      0,
      "Add person",
      undefined,
    ]);
  });

  it("leads an unused Space to the record that needs no other first", () => {
    const { emptySpace } = AVALON_ENGINE_SAMPLES;
    const buttons = emptySpace.blocks.find((one) => one._tag === "buttons")!;
    const [addItem] = buttons.can;
    const link = (name: string, kind: string) => ({
      name,
      label: name,
      type: { _tag: "link" as const, kind, many: false },
      need: true,
    });
    const add = (kind: string, ...links: ReadonlyArray<[string, string]>) => ({
      ...addItem!,
      kind,
      asks: links.map(([name, to]) => link(name, to)),
    });
    const pageOf = (...can: ReadonlyArray<typeof addItem & object>) => ({
      ...emptySpace,
      unused: true,
      space: {
        ...emptySpace.space,
        kinds: can.map(({ kind }) => ({ ...emptySpace.space.kinds[0]!, kind })),
      },
      blocks: emptySpace.blocks.map((one) => (one._tag === "buttons" ? { ...one, can } : one)),
    });
    const first = (...can: ReadonlyArray<typeof addItem & object>) =>
      avalonUnused(pageOf(...can), context)?.add?.kind;
    expect(first(add("items"))).toBe("items");
    expect(first(add("items", ["shelf", "shelves"]), add("shelves", ["shop", "shops"]))).toBe(
      "shelves",
    );
    // What is made up of rows waits for what those rows name.
    expect(first({ ...add("hires"), holds: ["items"] }, add("items"))).toBe("items");
    // A button that couldn't be saved yet isn't offered beside it.
    const { can } = spaceLook(
      pageOf(add("people", ["client", "clients"]), add("clients"), add("notes")),
      context,
    );
    expect(can.main?.kind).toBe("clients");
    expect(can.more.map((one) => one.kind)).toContain("notes");
    expect(can.more.map((one) => one.kind)).not.toContain("people");
    // Two that ask for each other still leave one to start with.
    const pair = [add("items", ["shelf", "shelves"]), add("shelves", ["item", "items"])];
    expect(first(...pair)).toBe("shelves");
    const both = spaceLook(pageOf(...pair), context).can;
    expect([both.main, ...both.more].map((one) => one?.kind)).toContain("shelves");
  });

  it("says a page holds nothing for its reader yet rather than standing blank", () => {
    const page = { ...AVALON_ENGINE_SAMPLES.invoiceList, unused: false };
    expect(avalonUnused(page, context)).toBeNull();
    const closed = page.blocks.filter((one) => one._tag === "buttons");
    expect(avalonUnused({ ...page, blocks: closed }, context)?.title).toBe(
      "Nothing here for you yet",
    );
  });

  it("doesn't repeat the page's own record or a value every row shares", () => {
    const [packages, visits] = listsOf("clinicPatient");
    expect(rowsOf(packages)).toEqual([
      "Physiotherapy | 3 of 6 sessions left | Ends 1 Mar 2027 | ₹4,500",
      "Speech | 0 of 10 sessions left | Ends 30 Sept | ₹0",
    ]);
    expect(rowsOf(visits)?.[0]).toBe("Today, 11:00 | Dr Asha Rao");
    const [day] = listsOf("clinicDay");
    expect(day!.same.map((one) => one.text)).toEqual(["Booked"]);
    expect(day!.columns.map((one) => one.name)).not.toContain("stage");
  });

  it("says what a row's day is, drops the day it began, and draws no bar while nothing is used", () => {
    const [packages] = listsOf("clinicPatient");
    const { block } = packages!;
    const [first] = block.rows;
    const rowWith = (cells: object) =>
      avalonListLook(
        {
          ...block,
          facts: { ...block.facts, due: "expires" },
          columns: [
            ...block.columns.filter((one) => one.name !== "owed"),
            {
              ...block.columns.find((one) => one.name === "expires")!,
              name: "began",
              label: "Began",
            },
          ],
          rows: [{ ...first!, cells: { ...first!.cells, ...cells } }],
          count: 1,
        },
        context,
      );
    const whole = rowWith({
      left: 6,
      began: AVALON_ENGINE_SAMPLE_TODAY,
      expires: AVALON_ENGINE_SAMPLE_TODAY,
    });
    expect(rowsOf(whole)?.[0]).toContain("Ends today");
    expect(rowsOf(whole)?.[0]).not.toContain("Began");
    expect(whole.rows[0]!.lead).toEqual({ _tag: "none" });
    expect(rowsOf(rowWith({ left: 1, sessions: 1 }))?.[0]).not.toContain("1 session");
  });

  it("starts a grouped list with rows its groups hold", () => {
    const [board] = listsOf("taskBoard");
    const rows = [...board!.rows].reverse();
    const long = { ...board!, view: "rows" as const, rows };
    const first = avalonGlance(long, 1);
    expect(first?.rows).toEqual(first?.lanes.flatMap((lane) => lane.rows));
  });

  it("finishes a task with its circle and folds the finished stages", () => {
    const [team] = listsOf("taskBoard");
    const leads = team!.rows.map((row) => (row.lead._tag === "tick" ? row.lead : null));
    expect(leads[0]).toMatchObject({ on: false, run: { id: "finish" } });
    expect(leads[5]).toMatchObject({ on: true, run: { id: "reopen" } });
    expect(team!.lanes.filter((one) => one.folded).map((one) => one.label)).toEqual([
      "Done",
      "Dropped",
    ]);
  });

  it("names a figure's Space only beside another figure of that name", () => {
    const sample = AVALON_ENGINE_SAMPLES.invoiceList;
    const withFrom = {
      ...sample,
      blocks: sample.blocks.map((block) =>
        block._tag === "figures"
          ? {
              ...block,
              items: [
                { ...block.items[0]!, name: "a", from: "Invoices" },
                { ...block.items[0]!, name: "b", from: "Quotes" },
                { ...block.items[1]!, name: "c", from: "Quotes" },
              ],
            }
          : block,
      ),
    };
    const look = spaceLook(withFrom, context);
    const panel = look.blocks.find((one) => one._tag === "panel");
    expect([panel?.lead, ...(panel?.rest ?? [])].map((one) => one?.from)).toEqual([
      "Invoices",
      "Quotes",
      null,
    ]);
    expect(panel?.lead?.spoken).toContain("Invoices");
  });

  it("says how many days in place of the definition's own word for late, and only where that says so", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const marked = {
      ...list!,
      columns: list!.columns.map((one) =>
        one.name === "status" ? { ...one, late: ["overdue"] } : one,
      ),
      // The app thinks both are late by their day; only the first one's status says so.
      rows: list!.rows.slice(0, 2).map((row) => ({ ...row, late: true })),
    };
    const look = avalonListLook(marked, context);
    expect(look.rows.map((row) => row.tone)).toEqual(["late", "plain"]);
    expect(look.rows.map((row) => row.late)).toEqual(["7 days late", null]);
    expect(look.rows[0]!.spoken).not.toContain("Overdue");
    expect(look.rows[1]!.spoken).not.toMatch(/late/i);
    expect(look.rows[0]!.cells.find((one) => one.name === "status")?.tone).toBe("late");
  });

  it("counts no days for a word about another day, and calls only a due day due", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const drawn = (facts: object, dueLabel: string, late: Partial<AvalonEngineColumn> = {}) => {
      const [row] = avalonListLook(
        {
          ...list!,
          facts: { ...list!.facts, ...facts },
          columns: list!.columns.map((one) =>
            one.name === "due"
              ? { ...one, label: dueLabel }
              : one.name === "status"
                ? { ...one, ...late }
                : one,
          ),
          rows: [{ ...list!.rows[0]!, late: true }],
        },
        context,
      ).rows;
      return [row!.late, row!.second.find((one) => one.name === "due")?.text];
    };
    const status = { late: ["overdue"] };
    expect(drawn({}, "Due on", status)).toEqual(["7 days late", "due 15 Dec"]);
    expect(drawn({}, "Valid until", status)).toEqual(["7 days late", "Valid until 15 Dec"]);
    // An overdue service, beside a sign-off that is late too.
    const apart = { lateApart: ["status"] };
    expect(drawn(apart, "Sign-off", status)).toEqual(["Overdue", "Sign-off 15 Dec"]);
    // A list that doesn't show which of them it is can't count either.
    expect(drawn({ ...apart, late: "Service overdue" }, "Sign-off")[0]).toBe("Service overdue");
  });

  it("says who answers for a record, or who has it", () => {
    const page = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const holder = (whoSays: string, id: string) =>
      spaceLook(
        {
          ...page,
          about: {
            ...page.about!,
            facts: { ...page.about!.facts, who: "keeper", whoSays },
            row: {
              ...page.about!.row,
              cells: {
                ...page.about!.row.cells,
                keeper: { _tag: "people", who: [{ id, name: "Zoya" }] },
              },
            },
          },
        },
        { ...context, me: "rhea" },
      ).head?.holder;
    expect(holder("Looked after by", "rhea")).toBe("You look after this");
    expect(holder("Assigned to", "zoya")).toBe("Zoya looks after this");
    expect(holder("Lent to", "zoya")).toBe("Zoya has it");
  });

  it("says late on a record's page only when its list would", () => {
    const page = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const late = (means: string) =>
      spaceLook(
        {
          ...page,
          blocks: page.blocks.map((one) =>
            one._tag === "record"
              ? {
                  ...one,
                  columns: [
                    ...one.columns,
                    {
                      name: "standing",
                      label: "Standing",
                      type: { _tag: "text" as const },
                      worked: true,
                      editable: false,
                      late: [means],
                    },
                  ],
                  row: { ...one.row, cells: { ...one.row.cells, standing: "fine" } },
                }
              : one,
          ),
        },
        context,
      ).head?.late;
    expect(late("fine")).toBe("7 days late");
    expect(late("behind")).toBeNull();
  });

  it("leaves out of a record's fields what only says late again", () => {
    const page = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const yesNo = ["yes", "no"].map((id) => ({ id, label: id }));
    const worked = {
      type: { _tag: "choice" as const, of: yesNo },
      worked: true,
      editable: false,
    };
    const look = spaceLook(
      {
        ...page,
        blocks: page.blocks.map((one) =>
          one._tag === "record"
            ? {
                ...one,
                columns: [
                  ...one.columns,
                  { ...worked, name: "overdue", label: "Overdue", late: true as const },
                  { ...worked, name: "large", label: "Large" },
                ],
                row: { ...one.row, cells: { ...one.row.cells, overdue: "yes", large: "yes" } },
              }
            : one,
        ),
      },
      context,
    );
    const names = look.blocks.flatMap((one) =>
      one._tag === "record" ? [...one.fields, ...one.folded].map(({ name }) => name) : [],
    );
    expect(look.head?.late).toBe("7 days late");
    expect(names).toContain("large");
    expect(names).not.toContain("overdue");
  });

  it("warns in the definition's own word, and says when none are left", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const worked = { worked: true, editable: false } as const;
    const yesNo = ["yes", "no"].map((id) => ({ id, label: id }));
    const columns = [
      { ...worked, name: "name", label: "Name", type: { _tag: "text" as const } },
      { ...worked, name: "left", label: "Left", type: { _tag: "number" as const } },
      {
        ...worked,
        name: "low",
        label: "Reorder",
        type: { _tag: "choice" as const, of: yesNo },
        late: ["yes"],
      },
    ];
    const rows = [
      { ...list!.rows[0]!, id: "a", title: "Mug", cells: { name: "Mug", left: 0, low: "yes" } },
      { ...list!.rows[0]!, id: "b", title: "Cup", cells: { name: "Cup", left: 3, low: "no" } },
    ].map(({ done: _, late: __, ...row }) => row);
    const look = avalonListLook({ ...list!, columns, rows, count: 2, facts: {} }, context);
    expect(look.rows.map((one) => one.late)).toEqual(["Reorder", null]);
    expect(look.rows.map((one) => one.second.map(({ text }) => text))).toEqual([
      ["Left 0"],
      ["Left 3"],
    ]);
    const outOf = columns.map((one) => (one.name === "left" ? { ...one, label: "Out of 5" } : one));
    const rated = avalonListLook({ ...list!, columns: outOf, rows, count: 2, facts: {} }, context);
    expect(rated.rows[1]!.second.map(({ text }) => text)).toEqual(["Out of 5: 3"]);
  });

  it("calls a count that is marked by its own name, never Late", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const over = {
      name: "over",
      label: "Over estimate",
      type: { _tag: "number" as const },
      worked: true,
      editable: false,
      late: true as const,
    };
    const name = { ...over, name: "name", label: "Name", type: { _tag: "text" as const } };
    const { late: _, ...plain } = name;
    const { done: __, late: ___, ...row } = list!.rows[0]!;
    const rows = [{ ...row, id: "a", title: "Hill", cells: { name: "Hill", over: 2 } }];
    const look = avalonListLook(
      { ...list!, columns: [plain, over], rows, count: 1, facts: {} },
      context,
    );
    expect([look.rows[0]?.late, look.rows[0]?.second]).toEqual(["Over estimate 2", []]);
  });

  it("names a row known by a record and a day by the record, with the day beside it", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const { done: _, late: __, ...row } = list!.rows[0]!;
    const plain = { worked: false, editable: false };
    const columns = [
      { ...plain, name: "item", label: "Item", type: { _tag: "text" as const } },
      { ...plain, name: "day", label: "Day", type: { _tag: "date" as const, time: false } },
    ];
    const rows = [20, 21].map((day) => ({
      ...row,
      id: `runs:${day}`,
      title: `Lamp · ${day} Nov 2026`,
      cells: { item: "Lamp", day: `2026-11-${day}` },
    }));
    const titles = (shown: typeof columns) =>
      avalonListLook({ ...list!, columns: shown, rows, count: 2, facts: {} }, context).rows.map(
        (one) => one.title,
      );
    expect(titles(columns)).toEqual(["Lamp", "Lamp"]);
    // What no column shows stays in the name.
    expect(titles(columns.slice(1))).toEqual(rows.map((one) => one.title));
  });

  it("keeps every part of a name on the row before its other facts", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const { done: _, late: __, ...row } = list!.rows[0]!;
    const plain = { worked: false, editable: false };
    const text = (name: string) => ({
      ...plain,
      name,
      label: name,
      type: { _tag: "text" as const },
    });
    const date = { _tag: "date" as const, time: false };
    const columns = [
      ...["number", "name", "branch", "manager"].map(text),
      { ...plain, name: "starts", label: "Start", type: date },
    ];
    const rows = [1, 2].map((at) => ({
      ...row,
      id: `jobs:${at}`,
      title: `26-000${at} · Boiler ${at}`,
      cells: {
        number: `26-000${at}`,
        name: `Boiler ${at}`,
        branch: `Branch ${at}`,
        manager: `Lead ${at}`,
        starts: `2026-12-0${at}`,
      },
    }));
    const [first] = avalonListLook({ ...list!, columns, rows, count: 2, facts: {} }, context).rows;
    expect([first!.title, first!.second[0]?.text]).toEqual(["26-0001", "Boiler 1"]);
  });

  it("says which is which when a row holds two numbers counted in the same unit", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const { done: _, late: __, ...row } = list!.rows[0]!;
    const hours = (name: string, label: string) => ({
      name,
      label,
      worked: false,
      editable: false,
      type: { _tag: "number" as const, places: 1, unit: "hrs" },
    });
    const said = (columns: ReadonlyArray<ReturnType<typeof hours>>) => {
      const rows = [{ ...row, title: "Site", cells: { used: 7.5, budget: 40 } }];
      const [one] = avalonListLook({ ...list!, columns, rows, count: 1, facts: {} }, context).rows;
      return [...one!.second.map(({ text }) => text), one!.trailing?.text];
    };
    expect(said([hours("used", "Used"), hours("budget", "Budget")])).toEqual([
      "Used 7.5 hrs",
      "Budget 40 hrs",
    ]);
    expect(said([hours("budget", "Budget")])).toEqual(["40 hrs"]);
  });

  it("heads a late record with its step and what is late, never with Yes", () => {
    const page = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const head = (value: string) =>
      spaceLook(
        {
          ...page,
          blocks: page.blocks.map((one) =>
            one._tag === "record"
              ? {
                  ...one,
                  lead: ["behind"],
                  columns: [
                    {
                      name: "behind",
                      label: "Overdue",
                      type: {
                        _tag: "choice" as const,
                        of: ["yes", "no"].map((id) => ({ id, label: id })),
                      },
                      worked: true,
                      editable: false,
                      late: ["yes"],
                    },
                  ],
                  row: { ...one.row, cells: { ...one.row.cells, behind: value } },
                }
              : one,
          ),
        },
        context,
      ).head;
    expect(head("yes")).toMatchObject({ text: "Sent", late: "7 days late", key: [] });
    expect(head("no")?.text).toBe("Sent");
    expect(head("no")?.key).toEqual([]);
  });

  it("says how late a record is once, beside its day, and keeps a word that says something else", () => {
    const page: AvalonEnginePageView = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const { row, facts: _, ...about } = page.about!;
    const status = {
      name: "status",
      label: "Status",
      type: {
        _tag: "choice" as const,
        of: ["sent", "overdue"].map((id) => ({ id, label: id === "sent" ? "Sent" : "Overdue" })),
      },
      worked: true,
      editable: false,
      late: ["overdue"],
    };
    const head = (lead: ReadonlyArray<string>, isDayShown = true) =>
      spaceLook(
        {
          ...page,
          about: {
            ...about,
            row: { ...row, late: true },
            stageSaidBy: "status",
            facts: { due: "due", late: "Overdue" },
          },
          blocks: page.blocks.flatMap((one) =>
            one._tag === "record"
              ? [
                  {
                    ...one,
                    lead,
                    columns: [
                      status,
                      ...one.columns.filter(({ name }) => isDayShown && name === "due"),
                    ],
                    row: { ...one.row, cells: { ...one.row.cells, status: "overdue" } },
                  },
                ]
              : [],
          ),
        },
        context,
      ).head;
    const both = head(["status", "due"]);
    expect([both?.text, both?.key.map((one) => [one.name, one.tone]), both?.late]).toEqual([
      "7 days late",
      [["due", "late"]],
      null,
    ]);
    expect(head(["status"], false)).toMatchObject({ text: "7 days late", late: null });
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const late = { ...list!.rows[0]!, late: true, done: false };
    const columns = list!.columns.filter(({ name }) => name === "due");
    const look = avalonListLook(
      { ...list!, columns, rows: [late], count: 1, facts: { due: "due", late: "Overdue" } },
      context,
    );
    expect(look.rows[0]!.late).toBe("7 days late");
    const stuck = (over: Partial<typeof late>) =>
      avalonListLook(
        {
          ...list!,
          columns: [
            ...columns,
            {
              ...status,
              type: { _tag: "choice" as const, of: [{ id: "overdue", label: "Nothing paid in" }] },
            },
          ],
          rows: [{ ...late, ...over, cells: { ...late.cells, status: "overdue" } }],
          count: 1,
          facts: { due: "due" },
        },
        context,
      ).rows[0]!;
    expect(stuck({}).late).toBe("Nothing paid in · 7 days late");
    expect(stuck({}).second.map((one) => one.text)).toEqual(["due 15 Dec"]);
    // Late by something other than its day.
    expect(stuck({ late: false }).late).toBe("Nothing paid in");
  });

  it("never calls the day a late one is due by another day's name", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const [row] = list!.rows;
    const due = list!.columns.find(({ name }) => name === "due")!;
    const issued = { ...due, name: "issued", label: "Issued" };
    // Issued and due on the same day, and late by a day worked out from the one it is due.
    const said = (columns: ReadonlyArray<typeof due>, by = "due_on") =>
      avalonListLook(
        {
          ...list!,
          columns,
          rows: [
            {
              ...row!,
              late: true,
              done: false,
              cells: { ...row!.cells, issued: row!.cells.due!, due_on: row!.cells.due! },
            },
          ],
          count: 1,
          facts: { due: by },
        },
        context,
      ).rows[0]!.second.map((one) => one.text);
    expect(said([issued, due])[0]).toBe("due 15 Dec");
    expect(said([issued, due], "due")).toContain("due 15 Dec");
    expect(said([issued])[0]).toBe("15 Dec");
  });

  it("leaves out a badge that only repeats what the page is headed", () => {
    const page: AvalonEnginePageView = AVALON_ENGINE_SAMPLES.invoiceRecord;
    const kinds = page.space.kinds.map((one) =>
      one.kind === page.about!.row.kind ? { ...one, one: "sent" } : one,
    );
    const { facts: _, ...about } = page.about!;
    const head = spaceLook({ ...page, about, space: { ...page.space, kinds } }, context).head;
    expect(head?.text ?? null).toBeNull();
  });

  it("ends a row with the amount it has when the list's own amount is blank", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const money = { type: { _tag: "money" }, worked: false } as const;
    const amount = (minor: number) => ({
      _tag: "money" as const,
      amounts: [{ minor, currency: "INR" }],
    });
    const row = list!.rows[0]!;
    const look = avalonListLook(
      {
        ...list!,
        columns: [
          { ...list!.columns[0]!, ...money, name: "amount", label: "Amount" },
          { ...list!.columns[0]!, ...money, name: "arrived", label: "Reached the bank" },
        ],
        rows: [
          { ...row, id: "a", cells: { amount: amount(100000), arrived: amount(90000) } },
          { ...row, id: "b", cells: { amount: amount(50000), arrived: null } },
        ],
      },
      context,
    );
    expect(look.rows.map((one) => one.trailing?.text)).toEqual([
      "Reached the bank ₹900",
      "Amount ₹500",
    ]);
    const counted = avalonListLook({ ...look.block, totals: "amount" }, context);
    expect(counted.rows.map((one) => one.trailing?.text)).toEqual(["Amount ₹1,000", "₹500"]);
    expect(look.rows[1]!.second.map((one) => one.name)).not.toContain("amount");
  });

  it("writes amounts of one currency in a list with the same decimals, as each currency has them", () => {
    const [list] = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((one) => one._tag === "list");
    const row = list!.rows[0]!;
    const said = (...amounts: ReadonlyArray<readonly [number, string]>) =>
      avalonListLook(
        {
          ...list!,
          columns: [
            { ...list!.columns[0]!, type: { _tag: "money" }, name: "amount", label: "Amount" },
          ],
          totals: "amount",
          rows: amounts.map(([minor, currency], at) => ({
            ...row,
            id: `r${at}`,
            cells: { amount: { _tag: "money" as const, amounts: [{ minor, currency }] } },
          })),
        },
        context,
      ).rows.map((one) => one.trailing?.text);
    expect(said([2417800, "USD"], [530995, "USD"], [100000, "INR"])).toEqual([
      "$24,178.00",
      "$5,309.95",
      "₹1,000",
    ]);
    expect(said([2417800, "USD"], [500000, "USD"])).toEqual(["$24,178", "$5,000"]);
    expect(said([1200, "JPY"], [95, "JPY"], [5250, "KWD"], [3000, "KWD"])).toEqual([
      "¥1,200",
      "¥95",
      "KWD\u00a05.250",
      "KWD\u00a03.000",
    ]);
  });

  it("reads a worked figure without the places it was worked out to", () => {
    const share = (value: number, places: number) =>
      avalonFigureLook(
        { name: "share", label: "Share", type: { _tag: "number", places }, value },
        context,
      ).text;
    expect([share(0, 4), share(37.5, 4), share(4.5, 2)]).toEqual(["0", "37.5", "4.5"]);
  });
});

describe("the tab a record just added shows in", () => {
  const list = (id: string, count: number, ids: ReadonlyArray<string> = []) =>
    ({
      id,
      count,
      block: { kind: "rentals" },
      rows: ids.map((one) => ({ id: one })),
    }) as unknown as Parameters<typeof avalonLandedList>[1];
  const landed = { id: "rentals:9", kind: "rentals" };
  const before = { back: 4, out: 2, all: 6 };

  it("is the open one only when that holds it, else the first that does", () => {
    const back = list("back", 4, ["rentals:1"]);
    const out = list("out", 3);
    const all = list("all", 7);
    const land = (open: typeof back) =>
      avalonLandedList([back, out, all], open, landed, before)?.id;
    expect(land(back)).toBe("out");
    expect(land(all)).toBe("all");
    expect(land(list("back", 5, ["rentals:9"]))).toBe("back");
  });
});

it("keeps the tabs that fit a line, the open one always among them, and the rest under More", () => {
  const lists = Array.from({ length: 9 }, (_, at) => ({
    id: `t${at}`,
    label: `T${at}`,
    count: at === 0 ? 0 : 9,
    block: {},
  }));
  const row = (
    open: string,
    width: "wide" | "narrow",
    some = lists,
    limit?: number,
    held?: ReadonlyArray<string>,
  ) => {
    const { all, more, shown } = avalonTabRow({ lists: some as never }, open, width, limit, held);
    expect([...shown, ...more].map((one) => one.id).toSorted()).toEqual(
      all.map((one) => one.id).toSorted(),
    );
    return shown.map((one) => one.id).join(" ");
  };
  expect(row("t0", "wide")).toBe("t0 t1 t2 t3 t4 t5");
  expect(row("t8", "wide")).toBe("t0 t1 t2 t3 t4 t8");
  expect(row("t0", "narrow")).toBe("t0 t1 t2");
  expect(row("t8", "narrow")).toBe("t0 t8");
  expect(row("t0", "narrow", lists.slice(0, 4))).toBe("t0 t1 t2 t3");
  expect(row("t0", "narrow", lists, 2)).toBe("t0 t1");
  expect(row("t8", "narrow", lists, 2)).toBe("t0 t8");
  expect(row("t8", "narrow", lists, 1)).toBe("t8");
  // Where few fit, lists that were empty wait behind those that held something, but for the first.
  const some = lists
    .slice(0, 6)
    .map((one, at) => ({ ...one, count: at === 1 || at === 4 ? 2 : 0 }));
  const place = (now: typeof some) => ({ _tag: "tabs", id: "p", open: "t0", lists: now }) as never;
  const held = avalonTabsHeld({}, [place(some)]);
  const settled = (open: string, width: "wide" | "narrow", now = some) =>
    row(open, width, now, undefined, held["p"]);
  expect(settled("t0", "narrow")).toBe("t0 t1 t4");
  expect(settled("t0", "wide")).toBe("t0 t1 t2 t3 t4 t5");
  // What is finished has its tab before anything is, so a first tick only changes its count.
  const none = some.map((one, at) => ({
    ...one,
    count: at < 2 ? 2 : 0,
    block: at === 4 ? { past: true } : {},
  }));
  const open = avalonTabsHeld({}, [place(none)])["p"];
  expect(row("t0", "narrow", none, undefined, open)).toBe("t0 t1 t4");
  // Somebody else's change fills one list and empties another, and no tab moves for it.
  const later = some.map((one, at) => ({ ...one, count: at === 2 ? 1 : 0 }));
  expect(avalonTabsHeld(held, [place(later)])).toBe(held);
  expect(settled("t0", "narrow", later)).toBe("t0 t1 t4");
  expect(settled("t3", "narrow")).toBe("t0 t3");
});
