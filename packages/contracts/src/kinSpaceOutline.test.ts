import { describe, expect, it } from "vite-plus/test";

import type { KinSpaceView } from "./kinSpace.ts";
import { kinSpaceOutline } from "./kinSpaceOutline.ts";

// Invented prospects and deals only.
const stage = {
  name: "stage",
  label: "Stage",
  kind: "choice" as const,
  options: [
    { id: "new", name: "New" },
    { id: "won", name: "Won" },
  ],
  writes: true,
};
const deal = (key: string, title: string, values: Record<string, unknown>, sensitive = false) => ({
  key: key as never,
  rev: 1,
  values: { title, ...values } as never,
  ...(sensitive ? { sensitive: true as const } : {}),
  can: { edit: false, remove: false },
});

const view: KinSpaceView = {
  space: "prospects",
  from: "mine",
  rev: 4,
  history: [],
  can: { add: [] },
  me: "person:zoya",
  people: [{ id: "person:zoya", name: "Zoya Sheikh" }],
  body: {
    name: "Prospects",
    version: 1,
    pages: [
      {
        id: "home",
        blocks: [
          {
            type: "figure",
            id: "mine",
            title: "My pipeline",
            source: { list: "deals" },
            agg: { op: "sum", field: "value" },
          },
          {
            type: "list",
            id: "pipeline",
            source: { list: "deals" },
            layout: "calendar",
            dateField: "expected",
            columns: ["title", "owner"],
          },
          {
            type: "list",
            id: "board",
            source: { list: "deals" },
            layout: "board",
            groupBy: "stage",
            columns: ["title"],
          },
          {
            type: "list",
            id: "clients",
            source: { list: "clients" },
            layout: "rows",
            columns: ["title"],
          },
        ],
      },
    ],
  },
  lists: [
    {
      list: "deals",
      more: 0,
      fields: [
        { name: "title", label: "Deal", kind: "text", writes: false },
        { name: "owner", label: "Looks after", kind: "person", writes: false },
        stage,
        {
          name: "value",
          label: "Value",
          kind: "money",
          writes: false,
          note: "only on the deals you look after",
        },
        { name: "expected", label: "Expected", kind: "date", writes: false },
      ],
      rows: [
        deal("DL-1", "Studio site", {
          owner: "person:zoya",
          stage: "new",
          value: { minor: 100_000, currency: "EUR" },
          expected: "2026-12-20",
        }),
        deal("DL-2", "Bakery app", { owner: "person:rhea", stage: "new", value: null }),
        deal("DL-3", "Clinic portal", { owner: "person:zoya", stage: "won", value: null }, true),
      ],
    },
  ],
};

describe("kinSpaceOutline", () => {
  const { text, parts, warnings } = kinSpaceOutline(view, Date.parse("2026-12-08"));

  it("says what each part shows, with names, values and groups, never ids of people", () => {
    expect(text.split("\n")[0]).toBe("Prospects · rev 4 · their own layout");
    expect(text).toContain('[mine] figure "My pipeline" · sum of Value of deals · €1,000 over 3');
    expect(text).toContain("Studio site · Zoya Sheikh");
    expect(text).not.toContain("person:zoya");
    expect(parts.find((part) => part.id === "board")?.groups).toEqual([
      { value: "New", count: 2 },
      { value: "Won", count: 1 },
    ]);
  });

  it("marks private rows without naming them", () => {
    expect(text).toContain("Won 1: (private)");
    expect(text).not.toContain("Clinic portal");
  });

  it("warns what a reader would miss, and says how a phone shows it", () => {
    expect(warnings).toEqual([
      "[mine] 2 of 3 have no Value (only on the deals you look after), so they add nothing",
      "[pipeline] screens don't draw a calendar yet; they ask to update Avalon Flow",
      "[pipeline] 2 of 3 have no Expected, so they aren't on it",
      "[clients] reads clients, which this person can't read, so it stays empty",
    ]);
    expect(text.split("\n").at(-1)).toMatch(/^On a phone: /);
  });
});

it("shows an empty group's sum in the figure's currency, never a bare 0", () => {
  const byStage: KinSpaceView = {
    ...view,
    body: {
      ...view.body,
      pages: [
        {
          id: "home",
          blocks: [
            {
              type: "figure",
              id: "by-stage",
              source: { list: "deals" },
              agg: { op: "sum", field: "value" },
              groupBy: "stage",
            },
          ],
        },
      ],
    },
  };
  const { text } = kinSpaceOutline(byStage, Date.parse("2026-12-08"));
  expect(text).toContain("New €1,000; Won €0");
});
