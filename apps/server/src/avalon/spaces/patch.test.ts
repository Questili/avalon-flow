import { avalonSpaceBlocks, type AvalonSpaceField, type AvalonSpaceList } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { applyOps, describeOps } from "./patch.ts";
import { AVALON_SPACE_PRESETS } from "./presets.ts";

const starter = AVALON_SPACE_PRESETS.prospects!;
const CLIENTS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Name", kind: "text", writes: true },
  {
    name: "kind",
    label: "Kind",
    kind: "choice",
    options: [{ id: "prospect", name: "Prospect" }],
    writes: false,
  },
  { name: "source", label: "Came from", kind: "text", writes: true },
  { name: "owner", label: "Looks after", kind: "person", writes: true },
  { name: "notes", label: "Notes", kind: "text", writes: true },
  { name: "updated", label: "Last changed", kind: "date", writes: false },
];
const DEALS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "party", label: "With", kind: "link", to: "clients", writes: false },
  {
    name: "stage",
    label: "Stage",
    kind: "choice",
    options: [{ id: "new", name: "New" }],
    writes: true,
  },
  { name: "value", label: "Value", kind: "money", writes: false },
  { name: "owner", label: "Looks after", kind: "person", writes: false },
  { name: "expected", label: "Expected", kind: "date", writes: false },
];
const both = (list: AvalonSpaceList) => (list === "clients" ? CLIENTS : DEALS);
const clientsOnly = (list: AvalonSpaceList) => (list === "clients" ? CLIENTS : undefined);
const block = (body: typeof starter, id: string) =>
  avalonSpaceBlocks(body).find((one) => one.id === id);

describe("applyOps", () => {
  it("offers a usable board or calendar change from the list's own fields", () => {
    const tasks = AVALON_SPACE_PRESETS.tasks!;
    const fields = [
      ...CLIENTS,
      { name: "due", label: "Due", kind: "date", writes: true },
      { name: "state", label: "Status", kind: "choice", writes: true },
    ] as const;
    for (const [layout, allowed, props] of [
      ["board", ["kind", "owner", "state"], { groupBy: "state" }],
      ["calendar", ["updated", "due"], { dateField: "due" }],
    ] as const) {
      const out = applyOps(
        tasks,
        [{ op: "set", part: "entries", props: { layout } }],
        () => fields,
      );
      if (out.ok) return expect.fail("Missing layout field");
      const fix = { op: "set", part: "entries", props: { layout, ...props } };
      expect(out.errors[0]).toMatchObject({ allowed, fix });
      expect(applyOps(tasks, [fix], () => fields).ok).toBe(true);
    }
  });

  it("morphs a board into a table by owner with a count, keeping its source", () => {
    const out = applyOps(
      starter,
      [
        { op: "set", part: "pipeline", props: { layout: "table", groupBy: "owner" } },
        { op: "set", part: "open-value", props: { agg: { op: "count" } } },
      ],
      both,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const pipeline = block(out.body, "pipeline");
    expect(pipeline).toMatchObject({ type: "list", layout: "table", groupBy: "owner" });
    expect(pipeline).toHaveProperty("source", { list: "deals", sort: { field: "expected" } });
    expect(block(out.body, "open-value")).toMatchObject({ type: "figure", agg: { op: "count" } });
  });

  it("turns a list into a figure, dropping what a figure doesn't take", () => {
    const out = applyOps(
      starter,
      [{ op: "set", part: "prospects", props: { type: "figure", agg: { op: "count" } } }],
      both,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const figure = block(out.body, "prospects");
    expect(figure).toMatchObject({ type: "figure", agg: { op: "count" } });
    expect(figure).not.toHaveProperty("columns");
    expect(figure).not.toHaveProperty("layout");
  });

  it("adds, moves and removes by id, and leaves the starter untouched", () => {
    const out = applyOps(
      starter,
      [
        {
          op: "add",
          into: "home",
          after: "start",
          part: {
            id: "mine",
            type: "list",
            title: "Mine",
            layout: "rows",
            source: { list: "clients", where: [{ field: "owner", op: "is", value: "me" }] },
            columns: ["title"],
          },
        },
        { op: "move", part: "prospect-count", into: "home", after: "mine" },
        { op: "remove", part: "add" },
        { op: "page.set", page: "home", title: "My prospects" },
        { op: "name", name: "Leads" },
        { op: "dock", show: false },
      ],
      both,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const home = out.body.pages[0]!;
    expect(home.blocks.map((one) => one.id)).toEqual([
      "mine",
      "prospect-count",
      "figures",
      "deal-filters",
      "pipeline",
      "closed-deals",
      "deal-figures",
      "what-we-hear",
      "prospects",
    ]);
    expect(home.title).toBe("My prospects");
    expect(out.body.name).toBe("Leads");
    expect(out.body.dock).toBe(false);
    expect(starter.pages[0]!.blocks[0]!.id).toBe("add");
  });

  it("adds a slot only by a name there is a piece for, naming the ones there are", () => {
    const add = (slot: string) =>
      applyOps(
        starter,
        [{ op: "add", into: "home", part: { id: "mine", type: "slot", slot } }],
        both,
      );
    expect(add("dealFigures").ok).toBe(true);
    const out = add("dealForecast");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors).toContainEqual(
      expect.objectContaining({
        code: "bad_value",
        part: "mine",
        allowed: expect.arrayContaining(["dealFigures"]),
      }),
    );
  });

  it("reports every problem in a batch at once, each with where, what fits and a fix", () => {
    const out = applyOps(
      starter,
      [
        { op: "set", part: "pipeline", props: { groupBy: "title" } },
        { op: "set", part: "nope", props: { title: "x" } },
        { op: "set", part: "prospects", props: { group: "owner" } },
        { op: "share", with: "Zoya" },
        { op: "set", part: "pipeline", props: { sensitive: true } },
        { op: "record.add", list: "clients" },
        { op: "frobnicate" },
        {
          op: "add",
          into: "home",
          part: { id: "pipeline", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
        },
        { op: "set", part: "prospects", props: { sort: { field: "title", dir: "asc" } } },
      ],
      both,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors.map((one) => [one.at, one.code])).toEqual([
      ["ops[0]", "socket_mismatch"],
      ["ops[1]", "unknown_part"],
      ["ops[2]", "bad_value"],
      ["ops[3]", "not_a_space_change"],
      ["ops[4]", "not_a_space_change"],
      ["ops[5]", "not_a_space_change"],
      ["ops[6]", "unknown_op"],
      ["ops[7]", "duplicate_id"],
      ["ops[8]", "bad_value"],
    ]);
    expect(out.errors[2]).toMatchObject({
      fix: { op: "set", part: "prospects", props: { groupBy: "owner" } },
    });
    expect(out.errors[3]!.message).toContain("Settings → Team");
    expect(out.errors[7]).toMatchObject({ allowed: ["pipeline-2"] });
    expect(out.errors[8]!.message).toBe("A list doesn't take sort; it goes in source.sort.");
  });

  it("refuses a group a field can't feed, naming the ones that can", () => {
    const out = applyOps(
      starter,
      [{ op: "set", part: "pipeline", props: { groupBy: "title" } }],
      both,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors).toEqual([
      expect.objectContaining({
        at: "ops[0]",
        part: "pipeline",
        code: "socket_mismatch",
        allowed: ["stage", "owner"],
      }),
    ]);
  });

  it("gives the one fitting value as a fix when only one fits", () => {
    const out = applyOps(
      starter,
      [{ op: "set", part: "pipeline", props: { total: "title" } }],
      both,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors[0]).toMatchObject({
      code: "socket_mismatch",
      allowed: ["value"],
      fix: { op: "set", part: "pipeline", props: { total: "value" } },
    });
  });

  it("treats a field or list this person can't read as not there", () => {
    const field = applyOps(
      starter,
      [{ op: "set", part: "prospects", props: { columns: ["title", "budget"] } }],
      both,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors[0]).toMatchObject({ code: "unknown_field", part: "prospects" });
    expect(field.errors[0]!.message).not.toMatch(/can't see|not allowed|private/);

    const list = applyOps(
      starter,
      [
        {
          op: "add",
          into: "home",
          part: { id: "money", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
        },
      ],
      clientsOnly,
    );
    expect(list.ok).toBe(false);
    if (list.ok) return;
    expect(list.errors[0]).toMatchObject({ code: "unknown_source", allowed: ["clients"] });
  });

  it("lets someone who can't read deals still change the parts they can", () => {
    const out = applyOps(
      starter,
      [{ op: "set", part: "prospects", props: { layout: "table" } }],
      clientsOnly,
    );
    expect(out.ok).toBe(true);
  });

  it("names what a part is missing and keeps at least one page", () => {
    const missing = applyOps(
      starter,
      [{ op: "add", into: "home", part: { id: "x", type: "list", layout: "rows" } }],
      both,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0]!.message).toBe("x needs source, columns.");

    const wide = applyOps(
      starter,
      [
        {
          op: "set",
          part: "prospects",
          props: { columns: Array.from({ length: 45 }, () => "title") },
        },
      ],
      both,
    );
    expect(wide.ok).toBe(true);

    const last = applyOps(
      { ...starter, pages: [starter.pages[0]!] },
      [{ op: "page.remove", page: "home" }],
      both,
    );
    expect(last.ok).toBe(false);
    if (!last.ok) expect(last.errors[0]!.code).toBe("limit");
  });

  it("sets an open record's fields by its page", () => {
    const out = applyOps(
      starter,
      [{ op: "record.set", page: "prospect", fields: ["title", "notes"] }],
      both,
    );
    expect(out.ok).toBe(true);
    if (out.ok)
      expect(block(out.body, "prospect-record")).toMatchObject({ fields: ["title", "notes"] });
  });

  it("writes a receipt from the ops when no reason is given", () => {
    expect(
      describeOps(starter, [
        { op: "set", part: "pipeline", props: { layout: "table" } },
        { op: "remove", part: "add" },
      ]),
    ).toBe("Pipeline as table; add removed");
  });
});

describe("every route into a stored layout passes the same checks (review H5, H6)", () => {
  const codes = (out: ReturnType<typeof applyOps>) =>
    out.ok ? [] : out.errors.map((one) => [one.code, one.part ?? null]);
  const deals = {
    id: "evil-deals",
    type: "list",
    layout: "rows",
    source: { list: "deals" },
    columns: ["title", "value"],
  };

  it("never replaces a container's parts through set", () => {
    const out = applyOps(
      starter,
      [{ op: "set", part: "figures", props: { blocks: [deals] } }],
      clientsOnly,
    );
    expect(codes(out)).toEqual([["bad_value", "figures"]]);
  });

  it("checks parts nested at any depth inside an added container", () => {
    const nested = (inner: Record<string, unknown>) => ({
      op: "add",
      into: "home",
      part: {
        id: "outer",
        type: "container",
        blocks: [{ id: "inner", type: "container", blocks: [inner] }],
      },
    });
    // A list this person can't read, two levels down.
    expect(codes(applyOps(starter, [nested(deals)], clientsOnly))).toEqual([
      ["unknown_source", "evil-deals"],
    ]);
    // A field name that is only a JavaScript object's own word.
    const odd = {
      id: "odd",
      type: "list",
      layout: "rows",
      source: { list: "clients", where: [{ field: "constructor", op: "is", value: "x" }] },
      columns: ["title"],
    };
    expect(codes(applyOps(starter, [nested(odd)], both))).toEqual([["unknown_field", "odd"]]);
    // An id the page already has, deep inside.
    expect(codes(applyOps(starter, [nested({ ...deals, id: "pipeline" })], both))).toEqual([
      ["duplicate_id", "pipeline"],
    ]);
  });

  it("allows deeply nested containers, many pages, many blocks, many filters, many actions and bodies over 32 KB", () => {
    let deep: Record<string, unknown> = { id: "leaf", type: "container", blocks: [] };
    for (let depth = 1; depth <= 250; depth += 1) {
      deep = { id: `level-${depth}`, type: "container", blocks: [deep] };
    }
    const deepOut = applyOps(starter, [{ op: "add", into: "home", part: deep }], both);
    expect(deepOut.ok).toBe(true);

    const thirtyBlocks = Array.from({ length: 30 }, (_, index) => ({
      id: `row-${index}`,
      type: "list",
      title: `Invented Block ${index} — ${"summary ".repeat(80).trim()}`,
      layout: "rows",
      source: {
        list: "clients",
        where: Array.from({ length: 10 }, (_, w) => ({
          field: "source",
          op: "not",
          value: `skip-${w}-${"v".repeat(30)}`,
        })),
      },
      columns: ["title", "source"],
    }));
    const ops = [
      ...Array.from({ length: 6 }, (_, index) => ({
        op: "page.add" as const,
        page: { id: `extra-${index}`, title: `Extra ${index}` },
      })),
      {
        op: "add" as const,
        into: "home",
        part: { id: "big-box", type: "container", blocks: thirtyBlocks },
      },
      {
        op: "add" as const,
        into: "home",
        part: {
          id: "six-actions",
          type: "actions",
          items: Array.from({ length: 6 }, (_, index) => ({
            id: `act-${index}`,
            label: `Add prospect ${index}`,
            op: "record.add",
            list: "clients",
            ask: ["title"],
            set: { kind: "prospect" },
          })),
        },
      },
      {
        op: "add" as const,
        into: "home",
        part: {
          id: "dated",
          type: "list",
          layout: "rows",
          source: { list: "clients", params: { asOf: "x".repeat(120), scenario: "y".repeat(120) } },
          columns: ["title"],
        },
      },
    ];
    const large = applyOps(starter, ops, both);
    expect(large.ok).toBe(true);
    if (large.ok) {
      expect(large.body.pages.length).toBe(9);
      expect(new TextEncoder().encode(JSON.stringify(large.body)).length).toBeGreaterThan(32_768);
    }
  });

  it("changes a space nested 5,000 deep: adding it, then changing, moving and removing parts in it", () => {
    const nest = (depth: number) => {
      let deep: Record<string, unknown> = {
        id: "deep-list",
        type: "list",
        layout: "rows",
        source: { list: "clients" },
        columns: ["title"],
      };
      for (let level = 1; level <= depth; level += 1) {
        deep = { id: `level-${level}`, type: "container", blocks: [deep] };
      }
      return deep;
    };
    const added = applyOps(starter, [{ op: "add", into: "home", part: nest(5_000) }], both);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const changed = applyOps(
      added.body,
      [
        { op: "set", part: "deep-list", props: { title: "Invented deep list" } },
        { op: "move", part: "deep-list", into: "level-2500" },
        { op: "remove", part: "level-10" },
      ],
      both,
    );
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    const blocks = avalonSpaceBlocks(changed.body);
    expect(blocks.find((block) => block.id === "deep-list")?.title).toBe("Invented deep list");
    expect(blocks.some((block) => block.id === "level-9")).toBe(false);
    expect(blocks.some((block) => block.id === "level-11")).toBe(true);
  });

  it("applies many changes over many parts in one batch, each id still kept to one part", () => {
    const parts = Array.from({ length: 2_000 }, (_, index) => ({
      op: "add" as const,
      into: "home",
      part: { id: `note-${index}`, type: "container", title: `Invented note ${index}`, blocks: [] },
    }));
    const added = applyOps(starter, parts, both);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const again = applyOps(
      added.body,
      [
        ...Array.from({ length: 2_000 }, (_, index) => ({
          op: "set" as const,
          part: `note-${index}`,
          props: { title: `Invented note ${index}, changed` },
        })),
        { op: "add", into: "home", part: { id: "note-7", type: "container", blocks: [] } },
        { op: "remove", part: "note-1999" },
        { op: "add", into: "note-3", part: { id: "note-1999", type: "container", blocks: [] } },
      ],
      both,
    );
    expect(codes(again)).toEqual([["duplicate_id", "note-7"]]);
  });

  it("refuses moving a container into one inside it", () => {
    const out = applyOps(
      starter,
      [
        { op: "add", into: "home", part: { id: "a", type: "container", blocks: [] } },
        { op: "add", into: "a", part: { id: "b", type: "container", blocks: [] } },
        { op: "move", part: "a", into: "b" },
      ],
      both,
    );
    expect(codes(out)).toEqual([["unknown_part", "b"]]);
  });

  it("keeps an omitted filter or sort on agent same-list source edits, clears explicitly, and leaves screen edits replacing whole", () => {
    const sortOnly = applyOps(
      starter,
      [
        {
          op: "set",
          part: "prospects",
          props: { source: { list: "clients", sort: { field: "title", dir: "asc" } } },
        },
      ],
      both,
      "prospects",
    );
    expect(sortOnly.ok).toBe(true);
    if (!sortOnly.ok) return;
    expect(block(sortOnly.body, "prospects")).toMatchObject({
      source: {
        list: "clients",
        where: [{ field: "kind", op: "is", value: "prospect" }],
        sort: { field: "title", dir: "asc" },
      },
    });
    expect(sortOnly.kept).toEqual(["kept prospects filter"]);

    const filterOnly = applyOps(
      starter,
      [
        {
          op: "set",
          part: "pipeline",
          props: {
            source: { list: "deals", where: [{ field: "stage", op: "is", value: "quoted" }] },
          },
        },
      ],
      both,
      "prospects",
    );
    expect(filterOnly.ok).toBe(true);
    if (!filterOnly.ok) return;
    expect(block(filterOnly.body, "pipeline")).toMatchObject({
      source: {
        list: "deals",
        where: [{ field: "stage", op: "is", value: "quoted" }],
        sort: { field: "expected" },
      },
    });
    expect(filterOnly.kept).toEqual(["kept pipeline sort"]);

    const clearedNull = applyOps(
      sortOnly.body,
      [
        {
          op: "set",
          part: "prospects",
          props: { source: { list: "clients", where: null, sort: null } },
        },
      ],
      both,
      "prospects",
    );
    expect(clearedNull.ok).toBe(true);
    if (!clearedNull.ok) return;
    expect(block(clearedNull.body, "prospects")).toHaveProperty("source", { list: "clients" });
    expect(clearedNull.kept).toBeUndefined();

    const clearedEmpty = applyOps(
      sortOnly.body,
      [
        {
          op: "set",
          part: "prospects",
          props: { source: { list: "clients", where: [], sort: { field: "title", dir: "desc" } } },
        },
      ],
      both,
      "prospects",
    );
    expect(clearedEmpty.ok).toBe(true);
    if (!clearedEmpty.ok) return;
    expect(block(clearedEmpty.body, "prospects")).toHaveProperty("source", {
      list: "clients",
      where: [],
      sort: { field: "title", dir: "desc" },
    });
    expect(clearedEmpty.kept).toBeUndefined();

    const otherList = applyOps(
      starter,
      [
        {
          op: "set",
          part: "prospects",
          props: { source: { list: "deals" }, columns: ["title"] },
        },
      ],
      both,
      "prospects",
    );
    expect(otherList.ok).toBe(true);
    if (!otherList.ok) return;
    expect(block(otherList.body, "prospects")).toHaveProperty("source", { list: "deals" });
    expect(otherList.kept).toBeUndefined();

    const screenEdit = applyOps(
      starter,
      [
        {
          op: "set",
          part: "prospects",
          props: { source: { list: "clients", sort: { field: "title", dir: "asc" } } },
        },
      ],
      both,
    );
    expect(screenEdit.ok).toBe(true);
    if (!screenEdit.ok) return;
    expect(block(screenEdit.body, "prospects")).toHaveProperty("source", {
      list: "clients",
      sort: { field: "title", dir: "asc" },
    });
    expect(screenEdit.kept).toBeUndefined();
  });
});
