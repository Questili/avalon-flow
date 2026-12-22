import { describe, expect, it } from "vite-plus/test";

import type { AvalonSpaceView } from "./avalonSpace.ts";
import { avalonSpaceOutline } from "./avalonSpaceOutline.ts";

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

const view: AvalonSpaceView = {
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

describe("avalonSpaceOutline", () => {
  const { text, parts, warnings } = avalonSpaceOutline(view, Date.parse("2026-12-08"));

  it("says what each part shows, with names, values and groups, never ids of people", () => {
    expect(text.split("\n")[0]).toBe("Prospects · rev 4 · their own layout");
    const first = (one: AvalonSpaceView) => avalonSpaceOutline(one, 0).text.split("\n")[0];
    const untouched = { ...view, from: "starter" as const, rev: 0 };
    expect(first(untouched)).toBe("Prospects · rev 0 · the starter layout");
    expect(first({ ...untouched, team: { rev: 2, edit: false, shown: true } })).toBe(
      "Prospects · rev 0 · the team layout",
    );
    // Only Prospects reads the flag, and the header says what it does there, never "dock".
    const listed: AvalonSpaceView = { ...view, body: { ...view.body, dock: false } };
    expect(first(listed)).toBe("Prospects · rev 4 · their own layout · prospects show in Clients");
    expect(first({ ...listed, space: "clients" })).toBe("Prospects · rev 4 · their own layout");
    expect(text).toContain('[mine] figure "My pipeline" · sum of Value of deals · €1,000 over 3');
    expect(text).toContain("Studio site · Zoya Sheikh");
    expect(text).not.toContain("person:zoya");
    expect(parts.find((part) => part.id === "board")?.groups).toEqual([
      { value: "New", count: 2 },
      { value: "Won", count: 1 },
    ]);
  });

  it("lists columns as screens draw a row: named by its title first", () => {
    const dated: AvalonSpaceView = {
      ...view,
      body: {
        ...view.body,
        pages: [
          {
            id: "home",
            blocks: [
              {
                type: "list",
                id: "soon",
                source: { list: "deals" },
                layout: "rows",
                columns: ["expected", "title", "owner"],
              },
            ],
          },
        ],
      },
    };
    const outline = avalonSpaceOutline(dated, 0);
    expect(outline.parts[0]?.shows).toEqual(["Deal", "Expected", "Looks after"]);
    expect(outline.text).toContain("shows Deal, Expected, Looks after");
    expect(outline.text).toMatch(/Studio site · .*2026.* · Zoya Sheikh/);
    expect(outline.warnings).toEqual([
      "[soon] rows always start with their name (Deal); Expected shows second",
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
  const byStage: AvalonSpaceView = {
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
  const { text } = avalonSpaceOutline(byStage, Date.parse("2026-12-08"));
  expect(text).toContain("New €1,000; Won €0");
});

describe("G: date groups say what they span", () => {
  const dated = (summary?: AvalonSpaceView["summaries"]): AvalonSpaceView => ({
    ...view,
    body: {
      name: "Prospects",
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            {
              type: "chart",
              id: "by-expected",
              title: "Deals by date",
              chart: "bar",
              source: { list: "deals" },
              axis: "expected",
              agg: { op: "count" },
            },
          ],
        },
      ],
    },
    lists: [
      {
        ...view.lists[0]!,
        rows: [
          deal("DL-1", "Studio site", { expected: "2026-01-06" }),
          deal("DL-2", "Bakery app", { expected: "2026-01-07" }),
          deal("DL-3", "Clinic portal", { expected: "2026-07-01" }),
        ],
      },
    ],
    ...(summary === undefined ? {} : { summaries: summary }),
  });

  it("names weeks as weeks, never as one day", () => {
    const { text } = avalonSpaceOutline(dated(), Date.parse("2026-12-08"));
    expect(text).toContain("by Expected, per week");
    expect(text).toContain("week of 2026-01-05 2; week of 2026-06-29 1");
    expect(text).not.toMatch(/(^|; )2026-01-05 /m);
  });

  it("names months as months, from the host's summary", () => {
    const { text } = avalonSpaceOutline(
      dated([
        {
          id: "by-expected",
          count: 3,
          bucket: "month",
          groups: [
            { value: "2026-01", count: 2 },
            { value: "2026-07", count: 1 },
          ],
        },
      ]),
      Date.parse("2026-12-08"),
    );
    expect(text).toContain("by Expected, per month");
    expect(text).toContain("January 2026 2; July 2026 1");
  });
});
