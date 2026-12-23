import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  AvalonSpaceActions,
  AvalonSpaceBody,
  AvalonSpaceListBlock,
  AvalonSpaceWhere,
  avalonSpaceBlockKit,
  avalonSpaceBlocks,
  avalonSpaceDayIn,
  avalonSpaceGroups,
  avalonSpaceNextDayAt,
  type AvalonSpaceBlock,
  type AvalonSpaceField,
  type AvalonSpaceRow,
} from "./avalonSpace.ts";

// Invented names only.
const fits = <S extends Schema.Top>(schema: S, value: unknown) =>
  Schema.decodeUnknownExit(schema as never)(value)._tag === "Success";
const decodeAnyBody = Schema.decodeUnknownSync(AvalonSpaceBody);
const decodeBodyExit = Schema.decodeUnknownExit(AvalonSpaceBody);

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
