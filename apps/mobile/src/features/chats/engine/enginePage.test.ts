import {
  KIN_ENGINE_SAMPLES,
  KIN_ENGINE_SAMPLE_TODAY,
} from "@t3tools/client-runtime/kin/engine/samples";
import { kinListLook, spaceLook } from "@t3tools/client-runtime/kin/engine/spaceLook";
import type { KinEngineColumn, KinEngineListBlock, KinEngineRow } from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { engineCharts, enginePageItems } from "./enginePage";
import { engineAsksOf, engineToggleColumn } from "./enginePage";
import {
  engineClearSort,
  engineFilterChoices,
  engineSortableColumns,
  engineSorted,
} from "./engineQuery";

it("puts every record of every sample page on the phone once, under keys of its own", () => {
  for (const [name, page] of Object.entries(KIN_ENGINE_SAMPLES)) {
    const look = spaceLook(page, {
      now: Date.parse(`${KIN_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      zone: "Asia/Kolkata",
      locale: "en",
      m: mSource,
    });
    const items = enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${KIN_ENGINE_SAMPLE_TODAY}T11:30`,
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
  const [page] = Object.values(KIN_ENGINE_SAMPLES).filter(
    (one) => one.about === undefined && one.blocks.some((block) => block._tag === "list"),
  );
  const mine = page!.blocks.find((block) => block._tag === "list")!;
  if (mine._tag !== "list") throw new Error("no list");
  const team = { ...mine, id: "home.team", label: "Team", insteadOf: mine.id };
  const look = spaceLook(
    { ...page!, blocks: [...page!.blocks, team] },
    { now: Date.parse(`${KIN_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
  );
  const lists = (picked?: Record<string, string>) =>
    enginePageItems(
      look,
      { day: (day) => day, undated: "No date" },
      `${KIN_ENGINE_SAMPLE_TODAY}T11:30`,
      picked === undefined ? {} : { picked },
    ).flatMap((item) =>
      item.kind === "head" ? [[item.list.id, item.tabs?.lists.map((one) => one.id)]] : [],
    );
  const both = [mine.id, team.id];
  expect(lists()).toContainEqual([mine.id, both]);
  expect(lists().flat()).not.toContain(team.id);
  expect(lists({ [mine.id]: team.id })).toContainEqual([team.id, both]);
});

it("names the source Space on cross-Space bar charts", () => {
  const bars = KIN_ENGINE_SAMPLES.invoiceList.blocks.find((block) => block._tag === "bars");
  if (bars?._tag !== "bars") throw new Error("no bars");
  const charts = engineCharts(
    { ...bars, series: bars.series.map((one) => ({ ...one, from: "Invoices" })) },
    (key) => key,
  );
  expect(charts[0]?.title).toContain("Invoices:");
  expect(charts[0]?.series[0]?.name).toContain("Invoices:");
});

it("sorts only scalar columns, keeps active filters, ticks checklist lists, and keeps file fields editable", () => {
  const columns: ReadonlyArray<KinEngineColumn> = [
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
  expect(engineSortableColumns(columns).map((one) => one.name)).toEqual(["what", "due", "ticked"]);
  const sorted = engineSorted({ search: "logo" }, "due", true);
  expect(sorted).toEqual({ search: "logo", sort: { name: "due", down: true } });
  expect(engineClearSort(sorted)).toEqual({ search: "logo" });

  const linkRows: ReadonlyArray<KinEngineRow> = [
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
  expect(engineFilterChoices(columns[1]!, linkRows, { yes: "Yes", no: "No" })).toEqual({
    kind: "values",
    of: [
      { id: "p1", label: "Alpha" },
      { id: "p2", label: "Beta" },
    ],
  });
  expect(engineFilterChoices(columns[1]!, [], { yes: "Yes", no: "No" }, ["p1"])).toEqual({
    kind: "values",
    of: [{ id: "p1", label: "p1" }],
  });

  const checklist: KinEngineListBlock = {
    _tag: "list",
    id: "task.steps",
    label: "Steps",
    kind: "steps",
    views: ["rows"],
    columns: [columns[0]!, columns[5]!],
    can: [],
    rows: [],
    count: 0,
    empty: "No steps yet.",
  };
  const look = kinListLook(checklist, {
    now: Date.parse(`${KIN_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
    locale: "en",
    m: mSource,
  });
  expect(engineToggleColumn(look)?.name).toBe("ticked");
  expect(engineAsksOf(columns, { cells: {} }).map((one) => one.name)).toContain("proof");
});
