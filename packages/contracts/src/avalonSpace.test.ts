import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  AvalonSpaceActions,
  AvalonSpaceBody,
  AvalonSpaceInput,
  AvalonSpaceListBlock,
  AvalonSpaceWhere,
  avalonSpaceBankSetup,
  avalonSpaceBlockKit,
  avalonSpaceBlocks,
  avalonSpaceDayIn,
  avalonSpaceGroups,
  avalonSpaceHomeDefaults,
  avalonSpaceListsRead,
  avalonSpaceNextDayAt,
  avalonSpaceMisfits,
  avalonSpaceSourceRows,
  AvalonSpaceRowsInput,
  type AvalonSpaceBlock,
  type AvalonSpaceContainer,
  type AvalonSpaceField,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
  type AvalonSpaceView,
} from "./avalonSpace.ts";
import { avalonSpaceOutline } from "./avalonSpaceOutline.ts";

// Invented names only.
const fits = <S extends Schema.Top>(schema: S, value: unknown) =>
  Schema.decodeUnknownExit(schema as never)(value)._tag === "Success";
const decodeBody = Schema.decodeSync(AvalonSpaceBody);
const decodeAnyBody = Schema.decodeUnknownSync(AvalonSpaceBody);
const decodeBodyExit = Schema.decodeUnknownExit(AvalonSpaceBody);
const decodeRowsInput = Schema.decodeSync(AvalonSpaceRowsInput);

it("keeps only visible, conditional bank setup actions available for management", () => {
  const setup: AvalonSpaceBlock = {
    type: "slot",
    id: "emails",
    slot: "bankAlerts",
    when: "bankUnread",
  };
  const uploads: AvalonSpaceBlock = {
    type: "slot",
    id: "uploads",
    slot: "bankStatement",
    when: "bankUnread",
  };
  expect(
    avalonSpaceBankSetup([
      { type: "container", id: "setup", blocks: [setup, { ...uploads, hidden: true }] },
      { type: "container", id: "hidden", hidden: true, blocks: [uploads] },
      { type: "slot", id: "always", slot: "bankStatement" },
    ]),
  ).toEqual({ alerts: true, statement: false });
  expect(avalonSpaceBankSetup([uploads])).toEqual({ alerts: false, statement: true });
});

describe("a space's sizes stop nothing a person would really ask for", () => {
  const longName =
    "Invented Harbourside Physiotherapy and Sports Rehabilitation Clinic, North Quay branch";

  it("filters by a long client name or source", () => {
    expect(longName.length).toBeGreaterThan(60);
    expect(fits(AvalonSpaceWhere, { field: "party", op: "is", value: longName })).toBe(true);
    expect(
      fits(AvalonSpaceWhere, { field: "source", op: "in", value: [longName, "Referral"] }),
    ).toBe(true);
  });

  it("sets a long value from an action", () => {
    const actions = {
      type: "actions",
      id: "add",
      items: [
        {
          id: "new",
          label: "New prospect",
          op: "record.add",
          list: "clients",
          ask: ["title"],
          set: { kind: "prospect", notes: `Met at ${longName}; follow up after the season opens.` },
        },
      ],
    };
    expect(fits(AvalonSpaceActions, actions)).toBe(true);
  });

  it("shows every field a list can have in one table", () => {
    const columns = Array.from({ length: 30 }, (_, index) => `field${index}`);
    const table = {
      type: "list",
      id: "wide",
      source: { list: "clients" },
      layout: "table",
      columns,
    };
    expect(fits(AvalonSpaceListBlock, table)).toBe(true);
  });

  it("accepts 9 pages, 30 blocks in one container, 10 filters, 6 actions and a body over 32 KB", () => {
    const thirtyBlocks: Array<AvalonSpaceBlock> = Array.from({ length: 30 }, (_, index) => ({
      type: "list" as const,
      id: `list-${index}`,
      title: `Invented Pipeline Section ${index} — ${"detail ".repeat(40).trim()}`,
      source: {
        list: "clients" as const,
        where: Array.from({ length: 10 }, (_, w) => ({
          field: "source",
          op: "not" as const,
          value: `excluded-source-${w}-${"x".repeat(40)}`,
        })),
      },
      layout: "rows" as const,
      columns: ["title", "source"],
    }));
    const sixActions: AvalonSpaceBlock = {
      type: "actions",
      id: "many-actions",
      items: Array.from({ length: 6 }, (_, index) => ({
        id: `act-${index}`,
        label: `Add prospect variant ${index}`,
        op: "record.add" as const,
        list: "clients" as const,
        ask: ["title"],
        set: { kind: "prospect" },
      })),
    };
    const body = {
      name: "Invented Large Space",
      version: 1 as const,
      pages: [
        {
          id: "home",
          blocks: [sixActions, { type: "container" as const, id: "big-box", blocks: thirtyBlocks }],
        },
        ...Array.from({ length: 8 }, (_, index) => ({
          id: `page-${index + 2}`,
          title: `Page ${index + 2}`,
          blocks: [],
        })),
      ],
    };
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeGreaterThan(32_768);
    expect(fits(AvalonSpaceBody, body)).toBe(true);
  });

  it("decodes and walks a deeply nested container without a stack failure", () => {
    let node: AvalonSpaceContainer = { id: "leaf", type: "container", blocks: [] };
    for (let depth = 1; depth <= 250; depth += 1) {
      node = { id: `level-${depth}`, type: "container", blocks: [node] };
    }
    const body = {
      name: "Deep Space",
      version: 1 as const,
      pages: [{ id: "home", blocks: [node] }],
    };
    const decoded = decodeBody(body);
    expect(avalonSpaceBlocks(decoded)).toHaveLength(251);
    expect(avalonSpaceMisfits(decoded, () => undefined)).toEqual([]);
    const view: AvalonSpaceView = {
      space: "prospects",
      body: decoded,
      from: "mine",
      rev: 1,
      history: [],
      can: { add: [] },
      me: "person:rhea",
      people: [],
      lists: [],
    };
    expect(avalonSpaceOutline(view, 0).parts).toHaveLength(251);
  });

  it("does not mention removed size ceilings in avalonSpaceBlockKit", () => {
    const kitText = JSON.stringify(avalonSpaceBlockKit());
    expect(kitText).not.toMatch(/32.?768|partsPerPlace|opsPerChange|bodyBytes/i);
  });

  it("groups 20,000 date rows in one pass and auto-buckets by day, week, or month", () => {
    const createdField: AvalonSpaceField = {
      name: "created",
      label: "Added",
      kind: "date",
      writes: false,
    };
    const baseMs = Date.parse("2025-01-01T00:00:00.000Z");
    const dayMs = 86_400_000;
    const makeRow = (i: number, iso: string): AvalonSpaceRow => ({
      key: `CL-${i}`,
      rev: 1,
      values: { title: `Client ${i}`, created: iso },
      can: { edit: false, remove: false },
    });
    // 1. Day span (<= 90 days): 20,000 rows over 60 days -> ~60 day buckets, single pass.
    const twentyK: Array<AvalonSpaceRow> = Array.from({ length: 20_000 }, (_, i) => {
      const ms = baseMs + Math.floor((i / 20_000) * 60 * dayMs);
      return makeRow(i, DateTime.formatIso(DateTime.makeUnsafe(ms)));
    });
    const dayGroups = avalonSpaceGroups({ list: "clients" }, [createdField], twentyK, "created", {
      me: "person:rhea",
      now: baseMs,
    });
    expect(dayGroups.length).toBeGreaterThanOrEqual(59);
    expect(dayGroups.length).toBeLessThanOrEqual(61);
    expect(dayGroups[0]?.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(dayGroups.reduce((n, g) => n + g.rows.length, 0)).toBe(20_000);

    // 2. Week span (91..540 days): 200 days -> weekly Monday buckets.
    const weekRows = [
      makeRow(1, "2025-01-02T10:00:00.000Z"),
      makeRow(2, "2025-01-03T15:00:00.000Z"),
      makeRow(3, "2025-07-25T10:00:00.000Z"),
    ];
    const weekGroups = avalonSpaceGroups({ list: "clients" }, [createdField], weekRows, "created", {
      me: "person:rhea",
      now: baseMs,
    });
    expect(weekGroups).toHaveLength(2);
    expect(weekGroups[0]?.value).toBe("2024-12-30");
    expect(weekGroups[0]?.rows).toHaveLength(2);

    // 3. Month span (> 540 days): 3 years -> YYYY-MM buckets sorted chronologically.
    const monthRows = [
      makeRow(1, "2027-06-15T00:00:00.000Z"),
      makeRow(2, "2024-03-01T00:00:00.000Z"),
      makeRow(3, "2024-03-28T00:00:00.000Z"),
    ];
    const monthGroups = avalonSpaceGroups(
      { list: "clients" },
      [createdField],
      monthRows,
      "created",
      {
        me: "person:rhea",
        now: baseMs,
      },
    );
    expect(monthGroups.map((g) => g.value)).toEqual(["2024-03", "2027-06"]);
    expect(monthGroups[0]?.rows).toHaveLength(2);
  });
});

describe("round four", () => {
  const nest = (leaf: unknown, depth: number) => {
    let node: unknown = leaf;
    for (let level = 1; level <= depth; level += 1)
      node = { id: `level-${level}`, type: "container", blocks: [node] };
    return { name: "Deep Space", version: 1, pages: [{ id: "home", blocks: [node] }] };
  };
  const list = {
    id: "deep-list",
    type: "list",
    title: "  Invented Deep List  ",
    layout: "rows",
    source: { list: "clients" },
    columns: ["title"],
  };

  it("T2: decodes a container 5,000 deep, trims its parts, and says where a bad part is", () => {
    const decoded = decodeAnyBody(nest(list, 5_000));
    const leaf = avalonSpaceBlocks(decoded).find((block) => block.id === "deep-list");
    expect(leaf?.title).toBe("Invented Deep List");
    const bad = decodeBodyExit(nest({ ...list, source: { list: "nowhere" } }, 40));
    expect(bad._tag).toBe("Failure");
    expect(String(bad)).toContain('["blocks"][0]["source"]["list"]');
  });

  it("T2: the JSON Schema describes nested parts by reference, with no depth of its own", () => {
    const text = JSON.stringify(Schema.toJsonSchemaDocument(AvalonSpaceBody));
    expect(text).toContain("AvalonSpaceContainer");
    expect(text).toContain("AvalonSpacePart");
    expect(text).toMatch(/"\$ref":"#\/\$defs\/AvalonSpacePart"/);
  });

  it("A: a delta's window is any size", () => {
    const input = decodeRowsInput({
      orgId: "org",
      space: "prospects",
      part: "prospects",
      sinceSeq: 4,
      sinceStamp: "s",
      window: 5_000,
    });
    expect([input.window, input.sinceStamp]).toEqual([5_000, "s"]);
  });

  it("I: a day is the company's day, and its next one starts at its own midnight", () => {
    const utc = avalonSpaceDayIn("UTC");
    const kolkata = avalonSpaceDayIn("Asia/Kolkata");
    const newYork = avalonSpaceDayIn("America/New_York");
    const dec10 = utc(Date.parse("2026-12-10T12:00:00.000Z"));
    expect(kolkata(Date.parse("2026-12-09T18:29:59.000Z"))).toBe(dec10 - 1);
    expect(kolkata(Date.parse("2026-12-09T18:30:00.000Z"))).toBe(dec10);
    expect(newYork(Date.parse("2026-12-10T04:59:59.000Z"))).toBe(dec10 - 1);
    expect(newYork(Date.parse("2026-12-10T05:00:00.000Z"))).toBe(dec10);
    expect(avalonSpaceNextDayAt(Date.parse("2026-12-09T12:00:00.000Z"), "Asia/Kolkata")).toBe(
      Date.parse("2026-12-09T18:30:00.000Z"),
    );
    // Clocks going forward and back: a 23-hour day and a 25-hour one.
    expect(avalonSpaceNextDayAt(Date.parse("2026-03-08T12:00:00.000Z"), "America/New_York")).toBe(
      Date.parse("2026-03-09T04:00:00.000Z"),
    );
    expect(avalonSpaceNextDayAt(Date.parse("2026-11-01T12:00:00.000Z"), "America/New_York")).toBe(
      Date.parse("2026-11-02T05:00:00.000Z"),
    );
    expect(avalonSpaceNextDayAt(Date.parse("2026-12-09T12:00:00.000Z"), undefined)).toBe(
      Date.parse("2026-12-10T00:00:00.000Z"),
    );
  });

  it("I: date groups fall on the company's day", () => {
    const created: AvalonSpaceField = {
      name: "created",
      label: "Added",
      kind: "date",
      writes: false,
    };
    const rows: Array<AvalonSpaceRow> = [
      {
        key: "CL-1",
        rev: 1,
        values: { title: "Invented Late Client", created: "2026-12-09T20:00:00.000Z" },
        can: { edit: false, remove: false },
      },
    ];
    const at = (zone?: string) =>
      avalonSpaceGroups({ list: "clients" }, [created], rows, "created", {
        me: "person:rhea",
        now: 0,
        ...(zone === undefined ? {} : { zone }),
      })[0]?.value;
    expect(at()).toBe("2026-12-09");
    expect(at("Asia/Kolkata")).toBe("2026-12-10");
  });
});

describe("record-bound Space controls", () => {
  it.each([
    ["taskActions", "work"],
    ["projectActions", "projects"],
    ["clientActions", "clients"],
    ["invoiceActions", "invoices"],
    ["entryActions", "list:releases"],
  ] as const)("binds %s only to an opened %s record", (slot, list) => {
    const actions = { type: "slot", id: "buttons", slot } as const;
    const record = { type: "record", id: "details", list, fields: ["title"] } as const;
    const check = (blocks: readonly AvalonSpaceBlock[], key = true) =>
      avalonSpaceMisfits(
        {
          name: "Work",
          version: 1,
          pages: [{ id: "detail", ...(key ? { param: "key" as const } : {}), blocks }],
        },
        () => [{ name: "title", label: "Title", kind: "text", writes: false }],
      ).map((item) => item.part);
    expect(check([record, actions])).toEqual([]);
    expect(check([actions])).toContain("buttons");
    expect(check([record, actions], false)).toContain("buttons");
    expect(check([{ ...record, list: "deals" }, actions])).toContain("buttons");
    expect(check([record, actions, { ...actions, id: "again" }])).toContain("again");
  });
});

describe("a slot this client has no piece for", () => {
  it("decodes, so the rest of the space still draws, and the client says to update for it", () => {
    const body = decodeAnyBody({
      name: "Prospects",
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            { type: "slot", id: "later", slot: "dealForecastFromALaterRelease" },
            { type: "slot", id: "figures", slot: "dealFigures" },
          ],
        },
      ],
    });
    expect(body.pages[0]!.blocks.map((one) => one.id)).toEqual(["later", "figures"]);
  });
});

describe("the lists a space reads", () => {
  it("counts a space of deal slots alone as reading deals", () => {
    const body = decodeAnyBody({
      name: "Sales numbers",
      version: 1,
      pages: [{ id: "home", blocks: [{ type: "slot", id: "figures", slot: "dealFigures" }] }],
    });
    expect(avalonSpaceListsRead(body)).toEqual(["deals"]);
  });
});

describe("avalonSpaceHomeDefaults and homeOnly input", () => {
  const starterBody = (
    name: string,
    list: "work" | "projects" | "clients" | "invoices",
    overrides: Record<string, unknown> = {},
    bodyOverrides: Record<string, unknown> = {},
  ) => {
    const columns =
      list === "clients"
        ? ["title", "owner", "updated"]
        : list === "invoices"
          ? ["title", "state", "due", "amount"]
          : ["title", "owner", "state", "due"];
    return decodeAnyBody({
      name,
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            {
              type: "list",
              id: "entries",
              title: list === "invoices" ? "Invoices" : name,
              source: {
                list,
                ...(list === "clients"
                  ? { where: [{ field: "kind", op: "is", value: "client" }] }
                  : list === "work" || list === "projects"
                    ? { where: [{ field: "state", op: "not", value: "done" }] }
                    : {}),
                sort: { field: "updated", dir: "desc" },
              },
              layout: "rows",
              views: ["rows", "table", "board"],
              columns,
              opens: "entry",
              ...overrides,
            },
          ],
        },
        {
          id: "entry",
          param: "key",
          blocks: [{ type: "record", id: "details", list, fields: columns }],
        },
      ],
      ...bodyOverrides,
    });
  };

  it("decodes optional homeOnly: true on AvalonSpaceInput", () => {
    expect(fits(AvalonSpaceInput, { orgId: "org", space: "tasks", homeOnly: true })).toBe(true);
    expect(fits(AvalonSpaceInput, { orgId: "org", space: "tasks" })).toBe(true);
    expect(fits(AvalonSpaceInput, { orgId: "org", space: "tasks", homeOnly: false })).toBe(false);
  });

  it("hides unmodified starter entries for built-in spaces and team copies", () => {
    for (const [space, name, list] of [
      ["tasks", "Tasks", "work"],
      ["projects", "Projects", "projects"],
      ["clients", "Clients", "clients"],
      ["money", "Money", "invoices"],
    ] as const) {
      const body = starterBody(name, list);
      expect(avalonSpaceHomeDefaults(space, body)).toEqual({
        kind: space,
        hidden: new Set(["entries"]),
      });
      const teamCopy = { ...body, name: `Team ${name}` };
      expect(avalonSpaceHomeDefaults("team-customcopy12345678", teamCopy)).toEqual({
        kind: space,
        hidden: new Set(["entries"]),
      });
    }
    expect(
      avalonSpaceHomeDefaults(
        "prospects",
        decodeAnyBody({
          name: "Prospects",
          version: 1,
          pages: [{ id: "home", blocks: [] }],
        }),
      ),
    ).toEqual({ kind: null, hidden: new Set() });
  });

  it("respects explicit hiddenParts including empty []", () => {
    const shownAll = starterBody("Tasks", "work", {}, { hiddenParts: [] });
    expect(avalonSpaceHomeDefaults("tasks", shownAll)).toEqual({
      kind: "tasks",
      hidden: new Set(),
    });
    const customHidden = starterBody("Money", "invoices", {}, { hiddenParts: ["bank", "entries"] });
    expect(avalonSpaceHomeDefaults("money", customHidden)).toEqual({
      kind: "money",
      hidden: new Set(["bank", "entries"]),
    });
  });

  it("does not mistake saved custom filters, columns, titles or layouts for starter entries", () => {
    const tasks = (overrides: Record<string, unknown>) =>
      avalonSpaceHomeDefaults("tasks", starterBody("Tasks", "work", overrides)).hidden.has(
        "entries",
      );
    expect(tasks({})).toBe(true);
    expect(tasks({ title: "Urgent queue" })).toBe(false);
    expect(tasks({ title: undefined })).toBe(false);
    expect(tasks({ columns: ["title", "owner", "state", "due", "xSpace1"] })).toBe(false);
    expect(tasks({ columns: ["owner", "title", "state", "due"] })).toBe(false);
    expect(tasks({ layout: "table" })).toBe(false);
    expect(tasks({ groupBy: "state" })).toBe(false);
    expect(tasks({ column: "side" })).toBe(false);
    expect(tasks({ views: ["rows", "table"] })).toBe(false);
    expect(tasks({ hidden: false })).toBe(false);
    expect(
      tasks({
        source: {
          list: "work",
          where: [
            { field: "state", op: "not", value: "done" },
            { field: "owner", op: "is", value: "me" },
          ],
          sort: { field: "updated", dir: "desc" },
        },
      }),
    ).toBe(false);
    expect(
      tasks({
        source: { list: "work", sort: { field: "updated", dir: "desc" } },
      }),
    ).toBe(false);
    expect(
      tasks({
        source: {
          list: "work",
          where: [{ field: "state", op: "not", value: "done" }],
          sort: { field: "due", dir: "asc" },
        },
      }),
    ).toBe(false);
    expect(
      avalonSpaceHomeDefaults(
        "money",
        starterBody("Money", "invoices", {
          source: {
            list: "invoices",
            where: [{ field: "state", op: "is", value: "open" }],
            sort: { field: "updated", dir: "desc" },
          },
        }),
      ).hidden.has("entries"),
    ).toBe(false);
  });
});

it("never widens a record filter when its page key is missing", () => {
  const rows: AvalonSpaceRow[] = ["C-1", "C-2", null].map((party, i) => ({
    key: `W-${i + 1}`,
    rev: 1,
    values: { party },
    can: { edit: false, remove: false },
  }));
  const keys = (op: AvalonSpaceWhere["op"], value: AvalonSpaceWhere["value"], param?: string) =>
    avalonSpaceSourceRows(
      { list: "work", where: [{ field: "party", op, value }] },
      [{ name: "party", kind: "link", label: "Client", writes: false }],
      rows,
      { me: "person:rhea", now: 0, param },
    ).map((row) => row.key);
  const key = "$param.key";
  expect(keys("not", key)).toEqual([]);
  expect(keys("has", key, "")).toEqual([]);
  expect(keys("in", [key, "C-1"])).toEqual([]);
  expect(keys("is", key, "C-1")).toEqual(["W-1"]);
  expect(keys("not", key, "C-1")).toEqual(["W-2", "W-3"]);
  expect(keys("in", [key, "C-1"], "C-2")).toEqual(["W-1", "W-2"]);
});

describe("money before/after filters", () => {
  const moneyField: AvalonSpaceField = {
    name: "value",
    label: "Value",
    kind: "money",
    writes: false,
  };
  const numberField: AvalonSpaceField = {
    name: "score",
    label: "Score",
    kind: "number",
    writes: false,
  };
  const context = { me: "person:rhea", now: Date.parse("2026-12-10T12:00:00.000Z") };
  const row = (key: string, values: Record<string, AvalonSpaceValue>): AvalonSpaceRow => ({
    key: key as AvalonSpaceRow["key"],
    rev: 1,
    values,
    can: { edit: false, remove: false },
  });
  const keep = (
    rows: ReadonlyArray<AvalonSpaceRow>,
    where: ReadonlyArray<{
      readonly field: string;
      readonly op: "before" | "after" | "empty" | "set";
      readonly value?: string | ReadonlyArray<string>;
    }>,
    fields: ReadonlyArray<AvalonSpaceField> = [moneyField, numberField],
  ) =>
    avalonSpaceSourceRows(
      { list: "deals", where: where as ReadonlyArray<AvalonSpaceWhere> },
      fields,
      rows,
      context,
    ).map((one) => one.key);

  it("scales zero-, two-, and three-decimal currencies by avalonCurrency decimals", () => {
    const rows = [
      row("D-jpy-low", { value: { minor: 500, currency: "JPY" } }),
      row("D-jpy-high", { value: { minor: 1500, currency: "JPY" } }),
      row("D-pkr-zero", { value: { minor: 0, currency: "PKR" } }),
      row("D-usd-low", { value: { minor: 1500, currency: "USD" } }),
      row("D-usd-high", { value: { minor: 150_000, currency: "USD" } }),
      row("D-kwd-low", { value: { minor: 1500, currency: "KWD" } }),
      row("D-kwd-high", { value: { minor: 1_500_000, currency: "KWD" } }),
    ];

    expect(keep(rows, [{ field: "value", op: "after", value: "1000" }])).toEqual([
      "D-jpy-high",
      "D-usd-high",
      "D-kwd-high",
    ]);
    expect(keep(rows, [{ field: "value", op: "before", value: "20" }])).toEqual([
      "D-pkr-zero",
      "D-usd-low",
      "D-kwd-low",
    ]);
    expect(keep(rows, [{ field: "value", op: "before", value: "2" }])).toEqual([
      "D-pkr-zero",
      "D-kwd-low",
    ]);
    expect(keep(rows, [{ field: "value", op: "after", value: "1" }])).toEqual([
      "D-jpy-low",
      "D-jpy-high",
      "D-usd-low",
      "D-usd-high",
      "D-kwd-low",
      "D-kwd-high",
    ]);
    expect(keep(rows, [{ field: "value", op: "after", value: "-1" }])).toEqual(
      rows.map((one) => one.key),
    );
    expect(keep(rows, [{ field: "value", op: "before", value: "0" }])).toEqual([]);
  });

  it("compares exact decimal major units without floating-point boundary drift", () => {
    const cases = [
      {
        minor: 1999,
        currency: "USD",
        equal: ["19.99", "19.990"],
        below: "19.985",
        above: "19.995",
      },
      { minor: 14, currency: "USD", equal: ["0.14", "0.140"], below: "0.13", above: "0.15" },
      { minor: 115, currency: "INR", equal: ["1.15", "1.150"], below: "1.14", above: "1.16" },
      {
        minor: 1250,
        currency: "EUR",
        equal: ["12.5", "12.50", "12.500"],
        below: "12.49",
        above: "12.51",
      },
      { minor: 58, currency: "KWD", equal: ["0.058", "0.0580"], below: "0.057", above: "0.059" },
      {
        minor: 1234,
        currency: "BHD",
        equal: ["1.234", "1.2340"],
        below: "1.2335",
        above: "1.2345",
      },
      {
        minor: 1500,
        currency: "JPY",
        equal: ["1500", "1500.0", "1500.00"],
        below: "1499.5",
        above: "1500.5",
      },
      {
        minor: Number.MAX_SAFE_INTEGER,
        currency: "USD",
        equal: ["90071992547409.91"],
        below: "90071992547409.90",
        above: "90071992547409.92",
      },
    ] as const;

    for (const item of cases) {
      const target = [row("D-1", { value: { minor: item.minor, currency: item.currency } })];
      for (const bound of item.equal) {
        expect(keep(target, [{ field: "value", op: "before", value: bound }])).toEqual([]);
        expect(keep(target, [{ field: "value", op: "after", value: bound }])).toEqual([]);
      }
      expect(keep(target, [{ field: "value", op: "after", value: item.below }])).toEqual(["D-1"]);
      expect(keep(target, [{ field: "value", op: "before", value: item.below }])).toEqual([]);
      expect(keep(target, [{ field: "value", op: "before", value: item.above }])).toEqual(["D-1"]);
      expect(keep(target, [{ field: "value", op: "after", value: item.above }])).toEqual([]);
    }
  });

  it("handles unknown currencies, hidden values, hidden fields, and invalid bounds", () => {
    const unknownCurrency = row("D-zzz", { value: { minor: 1550, currency: "ZZZ" } });
    const hiddenValue = row("D-hidden", { value: null });
    const missingValue = row("D-missing", {});
    const badCurrencyLower = row("D-lower", { value: { minor: 1500, currency: "jpy" } });
    const badCurrencyEmpty = row("D-empty-cur", { value: { minor: 1500, currency: "" } });
    const badMinor = row("D-float", { value: { minor: 12.5, currency: "USD" } });
    const wrongKind = row("D-num", { value: 1500 });
    const all = [
      unknownCurrency,
      hiddenValue,
      missingValue,
      badCurrencyLower,
      badCurrencyEmpty,
      badMinor,
      wrongKind,
    ];

    // Unknown 3-letter ISO-shaped codes default to two decimals, matching avalonCurrency/formatAvalonMoney.
    expect(keep(all, [{ field: "value", op: "after", value: "15" }])).toEqual(["D-zzz"]);
    expect(keep(all, [{ field: "value", op: "before", value: "16" }])).toEqual(["D-zzz"]);
    expect(keep(all, [{ field: "value", op: "before", value: "15.50" }])).toEqual([]);
    expect(keep(all, [{ field: "value", op: "after", value: "15.50" }])).toEqual([]);

    // Hidden/missing values never match before/after, even for negative or huge bounds.
    expect(
      keep([hiddenValue, missingValue], [{ field: "value", op: "after", value: "-1" }]),
    ).toEqual([]);
    expect(
      keep([hiddenValue, missingValue], [{ field: "value", op: "before", value: "1000000" }]),
    ).toEqual([]);
    expect(keep([hiddenValue, missingValue], [{ field: "value", op: "empty" }])).toEqual([
      "D-hidden",
      "D-missing",
    ]);

    // Hidden/unknown fields omitted from fields never fall through to date parsing.
    const jpyRow = [row("D-jpy", { value: { minor: 1500, currency: "JPY" } })];
    expect(keep(jpyRow, [{ field: "value", op: "before", value: "2000" }], [])).toEqual([]);
    expect(keep(jpyRow, [{ field: "value", op: "after", value: "1000" }], [])).toEqual([]);

    // Invalid bounds never match.
    const valid = [row("D-usd", { value: { minor: 1500, currency: "USD" } })];
    for (const bad of [
      "",
      "   ",
      "abc",
      "NaN",
      "Infinity",
      "-Infinity",
      "0x10",
      "12.3.4",
      "$10",
      "USD 10",
      "1,000",
    ]) {
      expect(keep(valid, [{ field: "value", op: "before", value: bad }])).toEqual([]);
      expect(keep(valid, [{ field: "value", op: "after", value: bad }])).toEqual([]);
    }
    expect(keep(valid, [{ field: "value", op: "after" }])).toEqual([]);
    expect(keep(valid, [{ field: "value", op: "after", value: ["10"] }])).toEqual([]);

    // Number fields still compare numerically and ignore blank bounds or non-number values.
    const scored = [
      row("D-10", { score: 10 }),
      row("D-money", { score: { minor: 1000, currency: "USD" } }),
      row("D-null", { score: null }),
    ];
    expect(keep(scored, [{ field: "score", op: "after", value: "9.5" }])).toEqual(["D-10"]);
    expect(keep(scored, [{ field: "score", op: "before", value: "10.5" }])).toEqual(["D-10"]);
    expect(keep(scored, [{ field: "score", op: "after", value: "" }])).toEqual([]);
    expect(keep(scored, [{ field: "score", op: "after", value: "   " }])).toEqual([]);
  });
});
