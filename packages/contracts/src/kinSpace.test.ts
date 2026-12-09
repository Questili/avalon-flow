import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  KinSpaceActions,
  KinSpaceBody,
  KinSpaceListBlock,
  KinSpaceWhere,
  kinSpaceBlockKit,
  kinSpaceBlocks,
  kinSpaceMisfits,
  type KinSpaceBlock,
  type KinSpaceContainer,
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
});
