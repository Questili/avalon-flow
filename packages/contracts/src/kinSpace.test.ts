import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  KinSpaceActions,
  KinSpaceBody,
  KinSpaceListBlock,
  KinSpaceWhere,
  kinSpaceBlockKit,
  kinSpaceBlocks,
  kinSpaceGroups,
  kinSpaceMisfits,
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
