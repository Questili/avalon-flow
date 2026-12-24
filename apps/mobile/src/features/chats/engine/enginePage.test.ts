import {
  AVALON_ENGINE_SAMPLES,
  AVALON_ENGINE_SAMPLE_TODAY,
} from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { spaceLook } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import type { AvalonEngineColumn, AvalonEngineRow } from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { engineCharts, enginePageItems } from "./enginePage";
import { engineAsksOf } from "./enginePage";
import { engineClearSort, engineFilterChoices, engineSorted } from "./engineQuery";

it("puts every record of every sample page on the phone once, under keys of its own", () => {
  for (const [name, page] of Object.entries(AVALON_ENGINE_SAMPLES)) {
    const look = spaceLook(page, {
      now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      zone: "Asia/Kolkata",
      locale: "en",
      m: mSource,
    });
    const items = enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
    );
    const drawn = items.flatMap((item) =>
      item.kind === "row"
        ? [`${item.list.id}/${item.row.id}`]
        : item.kind === "board"
          ? item.list.lanes.flatMap((lane) => lane.rows.map((row) => `${item.list.id}/${row.id}`))
          : [],
    );
    const sent = page.blocks.flatMap((block) =>
      block._tag === "list" ? block.rows.map((row) => `${block.id}/${row.id}`) : [],
    );
    expect(drawn.toSorted(), name).toEqual(sent.toSorted());
    expect(new Set(items.map((item) => item.id)).size, name).toBe(items.length);
  }
});

it("shows one of the lists that share a place, with every one of them a tap away", () => {
  const [page] = Object.values(AVALON_ENGINE_SAMPLES).filter(
    (one) => one.about === undefined && one.blocks.some((block) => block._tag === "list"),
  );
  const mine = page!.blocks.find((block) => block._tag === "list")!;
  if (mine._tag !== "list") throw new Error("no list");
  const team = { ...mine, id: "home.team", label: "Team", insteadOf: mine.id };
  const look = spaceLook(
    { ...page!, blocks: [...page!.blocks, team] },
    { now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
  );
  const lists = (picked?: Record<string, string>) =>
    enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
      picked === undefined ? {} : { picked },
    ).flatMap((item) =>
      item.kind === "head" ? [[item.list.id, item.tabs?.lists.map((one) => one.id)]] : [],
    );
  const both = [mine.id, team.id];
  expect(lists()).toContainEqual([mine.id, both]);
  expect(lists().flat()).not.toContain(team.id);
  expect(lists({ [mine.id]: team.id })).toContainEqual([team.id, both]);
});

it("keeps a list whose read was stopped on a page where another holds something", () => {
  const [page] = Object.values(AVALON_ENGINE_SAMPLES).filter(
    (one) =>
      one.about === undefined &&
      one.blocks.some((block) => block._tag === "list" && block.rows.length > 0),
  );
  const mine = page!.blocks.find((block) => block._tag === "list" && block.rows.length > 0)!;
  if (mine._tag !== "list") throw new Error("no list");
  const none = { ...mine, id: "home.none", rows: [], count: 0 };
  const stopped = { ...none, id: "home.slow", stopped: "This took too long to load." };
  const look = spaceLook(
    { ...page!, blocks: [mine, none, stopped] },
    { now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
  );
  const heads = enginePageItems(
    look,
    { day: (day) => day, undated: "No date" },
    `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
  ).flatMap((item) => (item.kind === "head" ? [item.list.id] : []));
  expect(heads).toEqual([mine.id, stopped.id]);
});

it("names the source Space on cross-Space bar charts", () => {
  const bars = AVALON_ENGINE_SAMPLES.invoiceList.blocks.find((block) => block._tag === "bars");
  if (bars?._tag !== "bars") throw new Error("no bars");
  const charts = engineCharts(
    { ...bars, series: bars.series.map((one) => ({ ...one, from: "Invoices" })) },
    (key) => key,
  );
  expect(charts[0]?.title).toContain("Invoices:");
  expect(charts[0]?.series[0]?.name).toContain("Invoices:");
});

it("keeps active filters while sorting, ticks checklist lists, and keeps file fields editable", () => {
  const columns: ReadonlyArray<AvalonEngineColumn> = [
    { name: "what", label: "Task", type: { _tag: "text" }, worked: false, editable: true },
    {
      name: "project",
      label: "Project",
      type: { _tag: "link", kind: "projects", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "due",
      label: "Due",
      type: { _tag: "date", time: false },
      worked: false,
      editable: true,
    },
    {
      name: "proof",
      label: "Proof",
      type: { _tag: "file", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "tags",
      label: "Tags",
      type: { _tag: "text", many: true },
      worked: false,
      editable: true,
    },
    {
      name: "ticked",
      label: "Done",
      type: {
        _tag: "choice",
        of: [
          { id: "yes", label: "Yes" },
          { id: "no", label: "No" },
        ],
      },
      worked: false,
      editable: true,
    },
  ];
  const sorted = engineSorted({ search: "logo" }, "due", true);
  expect(sorted).toEqual({ search: "logo", sort: { name: "due", down: true } });
  expect(engineClearSort(sorted)).toEqual({ search: "logo" });

  const linkRows: ReadonlyArray<AvalonEngineRow> = [
    {
      id: "r1",
      kind: "tasks",
      rev: 1,
      title: "A",
      cells: { project: { _tag: "links", to: [{ id: "p1", title: "Alpha" }] } },
      can: [],
    },
    {
      id: "r2",
      kind: "tasks",
      rev: 1,
      title: "B",
      cells: { project: { _tag: "links", to: [{ id: null, title: "Private" }] } },
      can: [],
    },
    {
      id: "r3",
      kind: "tasks",
      rev: 1,
      title: "C",
      cells: { project: { _tag: "links", to: [{ id: "p2", title: "Beta" }] } },
      can: [],
    },
  ];
  const words = { yes: "Yes", no: "No", chosen: "Chosen earlier" };
  const anyKind = { ...columns[1]!, type: { _tag: "link", kind: "any", many: false } } as const;
  expect(engineFilterChoices(anyKind, linkRows, words)).toEqual({
    kind: "values",
    of: [
      { id: "p1", label: "Alpha" },
      { id: "p2", label: "Beta" },
    ],
  });
  // Found by name on the host, so the menu holds only what is ticked, and never an id.
  expect(engineFilterChoices(columns[1]!, linkRows, words)).toEqual({ kind: "values", of: [] });
  expect(engineFilterChoices(columns[1]!, linkRows, words, ["p1", "p9"])).toEqual({
    kind: "values",
    of: [
      { id: "p1", label: "Alpha" },
      { id: "p9", label: "Chosen earlier" },
    ],
  });

  expect(engineAsksOf(columns, { cells: {} }).map((one) => one.name)).toContain("proof");
});
