import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  KinSpaceActions,
  KinSpaceBody,
  KinSpaceInput,
  KinSpaceListBlock,
  KinSpaceWhere,
  kinSpaceBlockKit,
  kinSpaceBlocks,
  kinSpaceDayIn,
  kinSpaceGroups,
  kinSpaceHomeDefaults,
  kinSpaceListsRead,
  kinSpaceNextDayAt,
  kinSpaceMisfits,
  KinSpaceRowsInput,
  type KinSpaceBlock,
  type KinSpaceContainer,
  type KinSpaceField,
  type KinSpaceRow,
  type KinSpaceView,
} from "./kinSpace.ts";
import { kinSpaceOutline } from "./kinSpaceOutline.ts";

// Invented names only.
const fits = <S extends Schema.Top>(schema: S, value: unknown) =>
  Schema.decodeUnknownExit(schema as never)(value)._tag === "Success";
const decodeBody = Schema.decodeSync(KinSpaceBody);
const decodeAnyBody = Schema.decodeUnknownSync(KinSpaceBody);
const decodeBodyExit = Schema.decodeUnknownExit(KinSpaceBody);
const decodeRowsInput = Schema.decodeSync(KinSpaceRowsInput);

describe("a space's sizes stop nothing a person would really ask for", () => {
  const longName =
    "Invented Harbourside Physiotherapy and Sports Rehabilitation Clinic, North Quay branch";

  it("filters by a long client name or source", () => {
    expect(longName.length).toBeGreaterThan(60);
    expect(fits(KinSpaceWhere, { field: "party", op: "is", value: longName })).toBe(true);
    expect(fits(KinSpaceWhere, { field: "source", op: "in", value: [longName, "Referral"] })).toBe(
      true,
    );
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
    expect(fits(KinSpaceActions, actions)).toBe(true);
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
    expect(fits(KinSpaceListBlock, table)).toBe(true);
  });

  it("accepts 9 pages, 30 blocks in one container, 10 filters, 6 actions and a body over 32 KB", () => {
    const thirtyBlocks: Array<KinSpaceBlock> = Array.from({ length: 30 }, (_, index) => ({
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
    const sixActions: KinSpaceBlock = {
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
    expect(fits(KinSpaceBody, body)).toBe(true);
  });

  it("decodes and walks a deeply nested container without a stack failure", () => {
    let node: KinSpaceContainer = { id: "leaf", type: "container", blocks: [] };
    for (let depth = 1; depth <= 250; depth += 1) {
      node = { id: `level-${depth}`, type: "container", blocks: [node] };
    }
    const body = {
      name: "Deep Space",
      version: 1 as const,
      pages: [{ id: "home", blocks: [node] }],
    };
    const decoded = decodeBody(body);
    expect(kinSpaceBlocks(decoded)).toHaveLength(251);
    expect(kinSpaceMisfits(decoded, () => undefined)).toEqual([]);
    const view: KinSpaceView = {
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
    expect(kinSpaceOutline(view, 0).parts).toHaveLength(251);
  });

  it("does not mention removed size ceilings in kinSpaceBlockKit", () => {
    const kitText = JSON.stringify(kinSpaceBlockKit());
    expect(kitText).not.toMatch(/32.?768|partsPerPlace|opsPerChange|bodyBytes/i);
  });

  it("groups 20,000 date rows in one pass and auto-buckets by day, week, or month", () => {
    const createdField: KinSpaceField = {
      name: "created",
      label: "Added",
      kind: "date",
      writes: false,
    };
    const baseMs = Date.parse("2025-01-01T00:00:00.000Z");
    const dayMs = 86_400_000;
    const makeRow = (i: number, iso: string): KinSpaceRow => ({
      key: `CL-${i}`,
      rev: 1,
      values: { title: `Client ${i}`, created: iso },
      can: { edit: false, remove: false },
    });
    // 1. Day span (<= 90 days): 20,000 rows over 60 days -> ~60 day buckets, single pass.
    const twentyK: Array<KinSpaceRow> = Array.from({ length: 20_000 }, (_, i) => {
      const ms = baseMs + Math.floor((i / 20_000) * 60 * dayMs);
      return makeRow(i, DateTime.formatIso(DateTime.makeUnsafe(ms)));
    });
    const dayGroups = kinSpaceGroups({ list: "clients" }, [createdField], twentyK, "created", {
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
    const weekGroups = kinSpaceGroups({ list: "clients" }, [createdField], weekRows, "created", {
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
    const monthGroups = kinSpaceGroups({ list: "clients" }, [createdField], monthRows, "created", {
      me: "person:rhea",
      now: baseMs,
    });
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
    const leaf = kinSpaceBlocks(decoded).find((block) => block.id === "deep-list");
    expect(leaf?.title).toBe("Invented Deep List");
    const bad = decodeBodyExit(nest({ ...list, source: { list: "nowhere" } }, 40));
    expect(bad._tag).toBe("Failure");
    expect(String(bad)).toContain('["blocks"][0]["source"]["list"]');
  });

  it("T2: the JSON Schema describes nested parts by reference, with no depth of its own", () => {
    const text = JSON.stringify(Schema.toJsonSchemaDocument(KinSpaceBody));
    expect(text).toContain("KinSpaceContainer");
    expect(text).toContain("KinSpacePart");
    expect(text).toMatch(/"\$ref":"#\/\$defs\/KinSpacePart"/);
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
    const utc = kinSpaceDayIn("UTC");
    const kolkata = kinSpaceDayIn("Asia/Kolkata");
    const newYork = kinSpaceDayIn("America/New_York");
    const dec10 = utc(Date.parse("2026-12-10T12:00:00.000Z"));
    expect(kolkata(Date.parse("2026-12-09T18:29:59.000Z"))).toBe(dec10 - 1);
    expect(kolkata(Date.parse("2026-12-09T18:30:00.000Z"))).toBe(dec10);
    expect(newYork(Date.parse("2026-12-10T04:59:59.000Z"))).toBe(dec10 - 1);
    expect(newYork(Date.parse("2026-12-10T05:00:00.000Z"))).toBe(dec10);
    expect(kinSpaceNextDayAt(Date.parse("2026-12-09T12:00:00.000Z"), "Asia/Kolkata")).toBe(
      Date.parse("2026-12-09T18:30:00.000Z"),
    );
    // Clocks going forward and back: a 23-hour day and a 25-hour one.
    expect(kinSpaceNextDayAt(Date.parse("2026-03-08T12:00:00.000Z"), "America/New_York")).toBe(
      Date.parse("2026-03-09T04:00:00.000Z"),
    );
    expect(kinSpaceNextDayAt(Date.parse("2026-11-01T12:00:00.000Z"), "America/New_York")).toBe(
      Date.parse("2026-11-02T05:00:00.000Z"),
    );
    expect(kinSpaceNextDayAt(Date.parse("2026-12-09T12:00:00.000Z"), undefined)).toBe(
      Date.parse("2026-12-10T00:00:00.000Z"),
    );
  });

  it("I: date groups fall on the company's day", () => {
    const created: KinSpaceField = { name: "created", label: "Added", kind: "date", writes: false };
    const rows: Array<KinSpaceRow> = [
      {
        key: "CL-1",
        rev: 1,
        values: { title: "Invented Late Client", created: "2026-12-09T20:00:00.000Z" },
        can: { edit: false, remove: false },
      },
    ];
    const at = (zone?: string) =>
      kinSpaceGroups({ list: "clients" }, [created], rows, "created", {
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
    const check = (blocks: readonly KinSpaceBlock[], key = true) =>
      kinSpaceMisfits(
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
    expect(kinSpaceListsRead(body)).toEqual(["deals"]);
  });
});

describe("kinSpaceHomeDefaults and homeOnly input", () => {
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

  it("decodes optional homeOnly: true on KinSpaceInput", () => {
    expect(fits(KinSpaceInput, { orgId: "org", space: "tasks", homeOnly: true })).toBe(true);
    expect(fits(KinSpaceInput, { orgId: "org", space: "tasks" })).toBe(true);
    expect(fits(KinSpaceInput, { orgId: "org", space: "tasks", homeOnly: false })).toBe(false);
  });

  it("hides unmodified starter entries for built-in spaces and team copies", () => {
    for (const [space, name, list] of [
      ["tasks", "Tasks", "work"],
      ["projects", "Projects", "projects"],
      ["clients", "Clients", "clients"],
      ["money", "Money", "invoices"],
    ] as const) {
      const body = starterBody(name, list);
      expect(kinSpaceHomeDefaults(space, body)).toEqual({
        kind: space,
        hidden: new Set(["entries"]),
      });
      const teamCopy = { ...body, name: `Team ${name}` };
      expect(kinSpaceHomeDefaults("team-customcopy12345678", teamCopy)).toEqual({
        kind: space,
        hidden: new Set(["entries"]),
      });
    }
    expect(
      kinSpaceHomeDefaults(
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
    expect(kinSpaceHomeDefaults("tasks", shownAll)).toEqual({
      kind: "tasks",
      hidden: new Set(),
    });
    const customHidden = starterBody("Money", "invoices", {}, { hiddenParts: ["bank", "entries"] });
    expect(kinSpaceHomeDefaults("money", customHidden)).toEqual({
      kind: "money",
      hidden: new Set(["bank", "entries"]),
    });
  });

  it("does not mistake saved custom filters, columns, titles or layouts for starter entries", () => {
    const tasks = (overrides: Record<string, unknown>) =>
      kinSpaceHomeDefaults("tasks", starterBody("Tasks", "work", overrides)).hidden.has("entries");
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
      kinSpaceHomeDefaults(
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
