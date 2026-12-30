import { avalonCellLook } from "@t3tools/client-runtime/avalon/engine/cells";
import { avalonMergeEditConflict } from "@t3tools/client-runtime/avalon/engine/forms";
import {
  AVALON_ENGINE_SAMPLES,
  AVALON_ENGINE_SAMPLE_TODAY,
} from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { avalonPageTabs, spaceLook } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonShortList } from "@t3tools/client-runtime/avalon/engine/stack";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineColumn,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineSearchHit } from "@t3tools/contracts/avalonEngineSearch";
import type { AvalonEngineSavedView } from "@t3tools/contracts/avalonEngineViews";
import { mSource } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ConfirmDialogRequest } from "../../../components/ui/Dialog.types";
import { avalonListPickActions, avalonListPickSelection } from "../components/avalonListPick";
import type { AvalonBarAct, AvalonBarChoice } from "../components/avalonMenus";
import {
  cancelEngineAdd,
  createEngineLinkedAddController,
  hasPendingEngineAdd,
  pendingEngineAddCount,
  settleEngineAdd,
} from "./engineAdds";
import { engineListMenu } from "./engineListMenu";
import type { EngineListState } from "./EngineLists";
import {
  engineAsksOf,
  engineCharts,
  engineFieldOpenPlan,
  enginePageItems,
  engineRecordRequiredFields,
} from "./enginePage";
import {
  beginPickerSearch,
  initialPickerSearch,
  pickerSearchView,
  settlePickerSearch,
} from "./enginePickerSearch";
import {
  engineClearSort,
  engineFilterChoices,
  engineReturnSearch,
  engineEarlySearch,
  engineSearchTargets,
  engineSectionSearchChip,
  engineSorted,
  engineTabSearch,
} from "./engineQuery";
import { engineBack, engineFormBefore, engineStepSays, engineStepWay } from "./engineUndo";
import { createEngineUploadTracker } from "./engineUploads";

it("puts every record of every sample page on the phone once, under keys of its own", () => {
  for (const [name, page] of Object.entries(AVALON_ENGINE_SAMPLES)) {
    const look = spaceLook(page, {
      now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      zone: "Asia/Kolkata",
      locale: "en",
      m: mSource,
    });
    const [tabs] = avalonPageTabs(look).filter((one) => one._tag === "tabs");
    const lists = look.blocks.filter((block) => block._tag === "list");
    const drawn = lists.flatMap(({ id }) => {
      const items = enginePageItems(
        look,
        { day: (day) => day, undated: "No date" },
        `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
        { picked: tabs === undefined ? {} : { [tabs.id]: id }, only: id },
      );
      expect(new Set(items.map((item) => item.id)).size, name).toBe(items.length);
      // The list that is open is the only one there.
      expect(
        items.flatMap((item) => ("list" in item ? [item.list.id] : [])),
        name,
      ).toSatisfy((ids: ReadonlyArray<string>) => ids.every((one) => one === id));
      return items.flatMap((item) =>
        item.kind === "row"
          ? [`${item.list.id}/${item.row.id}`]
          : item.kind === "board"
            ? item.list.lanes.flatMap((lane) => lane.rows.map((row) => `${item.list.id}/${row.id}`))
            : [],
      );
    });
    const sent = page.blocks.flatMap((block) =>
      block._tag === "list" ? block.rows.map((row) => `${block.id}/${row.id}`) : [],
    );
    expect(drawn.toSorted(), name).toEqual(sent.toSorted());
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

it("shows one list in full on a page, and starts each of a record's short until one is opened", () => {
  const holds = (one: AvalonEnginePageView) =>
    one.blocks.some((block) => block._tag === "list" && block.rows.length > 0);
  const samples = Object.values(AVALON_ENGINE_SAMPLES).filter(holds);
  const page = samples.find((one) => one.about === undefined)!;
  const record = samples.find((one) => one.blocks.some((block) => block._tag === "record"))!;
  const mine = page.blocks.find((block) => block._tag === "list" && block.rows.length > 0)!;
  if (mine._tag !== "list") throw new Error("no list");
  const { groups: _groups, by: _by, on: _on, views: _views, ...plain } = mine;
  const list = {
    ...plain,
    views: ["rows" as const],
    count: 90,
    next: "more",
    rows: Array.from({ length: 30 }, (_, at) => ({ ...mine.rows[0]!, id: `r${at}` })),
  };
  const other = { ...list, id: "home.other", label: "Other", kind: "others" };
  const bars = AVALON_ENGINE_SAMPLES.invoiceList.blocks.filter((block) => block._tag === "bars");
  const shown = (
    on: AvalonEnginePageView,
    blocks: typeof page.blocks,
    reader: Parameters<typeof enginePageItems>[3] = {},
  ) =>
    enginePageItems(
      spaceLook(
        { ...on, blocks },
        { now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
      ),
      { day: (day) => day, undated: "No date" },
      `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
      reader,
    );
  const count = (items: ReturnType<typeof shown>, id: string) =>
    items.filter((item) => item.kind === "row" && item.list.id === id).length;
  const kinds = (items: ReturnType<typeof shown>) => [...new Set(items.map((item) => item.kind))];

  // Two kinds of record and a chart: one row of tabs, and only what is picked under it.
  const all = [list, other, ...bars];
  const first = shown(page, all);
  expect(first.filter((item) => item.kind === "head")).toHaveLength(1);
  expect([count(first, list.id), count(first, other.id)]).toEqual([30, 0]);
  expect(first.at(-1)).toMatchObject({ kind: "foot", cut: false });
  expect(count(shown(page, all, { picked: { [list.id]: other.id } }), list.id)).toBe(0);
  expect(kinds(shown(page, all, { picked: { [list.id]: bars[0]!.id } }))).toEqual([
    "tabs",
    "block",
  ]);

  // Words typed go through the whole Space: what other lists hold comes after the open one's own.
  const hit = (id: string) => ({ id }) as AvalonEngineSearchHit;
  const found = { hits: [hit("r0"), hit("elsewhere")], heading: "More", waiting: false };
  const { next: _next, ...ended } = list;
  const typed = shown(page, [ended], { searching: true, found });
  expect(typed.slice(-2)).toMatchObject([
    { kind: "group", label: "More" },
    { kind: "found", hit: { id: "elsewhere" } },
  ]);
  const none = { ...ended, rows: [], count: 0 };
  expect(kinds(shown(page, [none], { searching: true, found }))).toEqual(["found"]);
  expect(kinds(shown(page, [none], { searching: true }))).toEqual(["empty"]);

  // Under the Space's own row of tabs there is no second one: each list starts short, and opens whole.
  const context = { now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en" };
  const stacked: NonNullable<Parameters<typeof enginePageItems>[3]>["stacked"] = ({ block }) =>
    avalonShortList(block, { ...context, m: mSource });
  const under = shown(page, all, { stacked });
  expect(kinds(under)).toEqual(["section", "row", "block"]);
  // The second holds the same records, so its name is enough.
  expect([count(under, list.id), count(under, other.id)]).toEqual([3, 0]);
  const alone = shown(page, all, { stacked, only: other.id });
  expect(kinds(alone)).toEqual(["head", "row", "foot"]);
  expect(count(alone, other.id)).toBe(30);
  // A match that a short list leaves out isn't told again as found elsewhere.
  const both = { stacked, searching: true, found: { ...found, hits: [hit("r9")] } };
  const { next: _more, ...last } = other;
  expect(kinds(shown(page, [ended, last], both))).not.toContain("found");

  const own = record.blocks.filter((block) => block._tag === "record");
  const parts = shown(record, [...own, list, other]);
  expect([count(parts, list.id), count(parts, other.id)]).toEqual([4, 4]);
  expect(parts.filter((item) => item.kind === "foot" && item.cut)).toHaveLength(2);
  const opened = shown(record, [...own, list, other], { only: other.id });
  expect([count(opened, list.id), count(opened, other.id)]).toEqual([0, 30]);
  expect(kinds(opened)).toEqual(["head", "row", "foot"]);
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
  const tabs = enginePageItems(
    look,
    { day: (day) => day, undated: "No date" },
    `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
  ).flatMap((item) => (item.kind === "head" ? [item.tabs?.lists.map((one) => one.id)] : []));
  expect(tabs).toEqual([[mine.id, none.id, stopped.id]]);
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

it("lists a multi-day stay under every calendar day it covers on the phone", () => {
  const staysBlock = {
    _tag: "list" as const,
    id: "home.stays",
    label: "Stays",
    kind: "stays",
    views: ["calendar" as const, "rows" as const],
    on: "from",
    columns: [
      {
        name: "from",
        label: "From",
        type: { _tag: "date" as const, time: false },
        worked: false,
        editable: true,
        until: "to",
      },
      {
        name: "to",
        label: "To",
        type: { _tag: "date" as const, time: false },
        worked: false,
        editable: true,
      },
    ],
    rows: [
      {
        id: "stays:zoya",
        kind: "stays",
        rev: 1,
        title: "Zoya",
        cells: { from: "2026-12-28", to: "2026-12-30" },
        can: [],
      },
      {
        id: "stays:arjun",
        kind: "stays",
        rev: 1,
        title: "Arjun",
        cells: { from: "2026-12-29", to: "2026-12-29" },
        can: [],
      },
    ],
    count: 2,
    can: [],
    empty: "None",
  };
  const page = {
    ...AVALON_ENGINE_SAMPLES.invoiceList,
    blocks: [staysBlock],
  };
  const look = spaceLook(page, {
    now: Date.parse("2026-12-23T06:00:00Z"),
    zone: "Asia/Kolkata",
    locale: "en-GB",
    m: mSource,
  });
  const items = enginePageItems(
    look,
    { day: (day) => `am ${day}`, undated: "No date" },
    "2026-12-23T11:30",
  );
  // The heading is said in the phone's language, not the lane's English.
  expect(items.find((item) => item.kind === "group")).toMatchObject({ label: "am 2026-12-28" });
  const rowsByGroup: Array<[string, ReadonlyArray<string>]> = [];
  for (const item of items) {
    if (item.kind === "group") rowsByGroup.push([item.id, []]);
    else if (item.kind === "row") (rowsByGroup.at(-1)![1] as string[]).push(item.row.title);
  }
  expect(rowsByGroup).toEqual([
    ["home.stays/2026-12-28", ["Zoya"]],
    ["home.stays/2026-12-29", ["Zoya", "Arjun"]],
  ]);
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

it("never restores suggested move defaults or guessed nulls on undo, while keeping true edit undo", () => {
  const closedOn = {
    name: "closed_on",
    label: "Closed on",
    type: { _tag: "date" as const, time: false },
    need: true,
    start: "2026-12-25",
  };
  const lostReason = {
    name: "lost_reason",
    label: "Why it was lost",
    type: { _tag: "text" as const },
    need: true,
  };
  const openDealRow: AvalonEngineRow = {
    id: "deals:1",
    kind: "deals",
    rev: 1,
    title: "Acme",
    cells: { name: "Acme", stage: "proposal" },
    can: ["win", "lose"],
  };
  const win: AvalonEngineDoable = {
    id: "win",
    kind: "deals",
    label: "Mark won",
    asks: [closedOn],
    confirm: false,
    to: "won",
    back: { proposal: "reopen" },
  };
  const winBefore = engineFormBefore({
    doable: win,
    row: openDealRow,
    label: "Won",
    stage: "proposal",
  });
  const winCmd: AvalonEngineCommand = {
    do: "move",
    id: "deals:1",
    rev: 1,
    by: "win",
    with: { closed_on: "2026-12-25" },
  };
  expect(
    engineBack(winCmd, winBefore!, {
      _tag: "done",
      seq: 10,
      wrote: [{ id: "deals:1", kind: "deals", rev: 2 }],
    }),
  ).toEqual([{ do: "move", id: "deals:1", rev: 2, by: "reopen" }]);

  // An omitted move field without a suggested default is never guessed as null either.
  const lose: AvalonEngineDoable = {
    id: "lose",
    kind: "deals",
    label: "Mark lost",
    asks: [lostReason, closedOn],
    confirm: false,
    to: "lost",
    back: { proposal: "reopen" },
  };
  const loseBefore = engineFormBefore({
    doable: lose,
    row: openDealRow,
    label: "Lost",
    stage: "proposal",
  });
  expect(
    engineBack(
      {
        do: "move",
        id: "deals:1",
        rev: 1,
        by: "lose",
        with: { lost_reason: "Paused", closed_on: "2026-12-25" },
      },
      loseBefore!,
      { _tag: "done", seq: 11, wrote: [{ id: "deals:1", kind: "deals", rev: 2 }] },
    ),
  ).toEqual([{ do: "move", id: "deals:1", rev: 2, by: "reopen" }]);

  // A field truly present in the row IS restored to its stored value, ignoring any move suggestion.
  const winWithNotes: AvalonEngineDoable = {
    ...win,
    asks: [
      {
        name: "notes",
        label: "Notes",
        type: { _tag: "text" },
        need: false,
        start: "Suggested note",
      },
      closedOn,
    ],
  };
  const rowWithNotes: AvalonEngineRow = {
    ...openDealRow,
    cells: { ...openDealRow.cells, notes: "Stored note" },
  };
  const notesBefore = engineFormBefore({
    doable: winWithNotes,
    row: rowWithNotes,
    label: "Won",
    stage: "proposal",
  });
  expect(
    engineBack(
      {
        do: "move",
        id: "deals:1",
        rev: 1,
        by: "win",
        with: { notes: "New note", closed_on: "2026-12-25" },
      },
      notesBefore!,
      { _tag: "done", seq: 12, wrote: [{ id: "deals:1", kind: "deals", rev: 2 }] },
    ),
  ).toEqual([
    { do: "move", id: "deals:1", rev: 2, by: "reopen" },
    { do: "edit", id: "deals:1", with: { notes: "Stored note" } },
  ]);

  // Edit forms carry true stored values (with undefined meaning stored null) and keep edit undo.
  const edit: AvalonEngineDoable = {
    id: "edit",
    kind: "deals",
    label: "Edit deal",
    asks: [
      {
        name: "notes",
        label: "Notes",
        type: { _tag: "text" },
        need: false,
        start: "Existing note",
      },
      {
        name: "expected",
        label: "Expected",
        type: { _tag: "date", time: false },
        need: false,
      },
    ],
    confirm: false,
  };
  const editBefore = engineFormBefore({
    doable: edit,
    row: openDealRow,
    label: "Changed",
    stage: "proposal",
  });
  expect(
    engineBack(
      {
        do: "edit",
        id: "deals:1",
        rev: 1,
        with: { notes: "Updated", expected: "2027-01-10" },
      },
      editBefore!,
      { _tag: "done", seq: 13, wrote: [{ id: "deals:1", kind: "deals", rev: 2 }] },
    ),
  ).toEqual([
    {
      do: "edit",
      id: "deals:1",
      rev: 2,
      with: { notes: "Existing note", expected: null },
    },
  ]);
});

it("says in the form what nothing takes back, and only alerts for a step with no form", () => {
  const issue = {
    id: "issue",
    label: "Issue",
    asks: [
      { name: "issued", label: "Issued", type: { _tag: "date", time: false }, need: true },
    ] as const,
    confirm: true,
    final: true,
    blanks: { labels: ["Client"] },
  };
  const says = (step: Parameters<typeof engineStepSays>[0]) =>
    engineStepSays(step, mSource, "This can't be undone.");
  expect(engineStepWay(issue)).toBe("form");
  expect(says(issue)).toBe("Still empty: Client. This can't be undone.");
  // With no form, the alert is all that stands between a tap and the change.
  const remove = { id: "reverse", label: "Remove invoice", asks: [], confirm: true, final: true };
  expect(engineStepWay(remove)).toBe("alert");
  expect(says(remove)).toBe("This can't be undone.");
  expect(engineStepWay({ ...remove, confirm: false })).toBe("now");
  // A step that can be taken back has nothing to warn of.
  expect(says({ label: "Rename" })).toBeNull();
});

const gtStub = ((strings: TemplateStringsArray, ...values: ReadonlyArray<unknown>) =>
  strings.reduce((acc, part, index) => {
    const value = values[index];
    if (value === undefined) return acc + part;
    if (typeof value === "object" && value !== null) {
      return acc + part + Object.values(value).map(String).join("");
    }
    return acc + part + String(value);
  }, "")) as unknown as Parameters<typeof engineListMenu>[0]["gt"];

function flattenMenu(
  items: ReadonlyArray<AvalonBarAct | AvalonBarChoice>,
): ReadonlyArray<AvalonBarAct | AvalonBarChoice> {
  return items.flatMap((item) => ("items" in item ? [item, ...flattenMenu(item.items)] : [item]));
}

it("requires confirmation before deleting a shared saved view, disables while saving, and keeps unmatched bulk/Fill actions disabled", () => {
  const sample = AVALON_ENGINE_SAMPLES.taskBoard;
  const rawBlock = sample.blocks.find((one) => one._tag === "list")!;
  const block = {
    ...rawBlock,
    columns: [
      ...rawBlock.columns,
      {
        name: "estimate",
        label: "Estimate",
        type: { _tag: "number" as const },
        worked: false,
        editable: true,
      },
    ],
    can: [
      ...rawBlock.can,
      { id: "edit", kind: rawBlock.kind, label: "Edit", asks: [], confirm: false },
    ],
  };
  const look = spaceLook(
    { ...sample, blocks: sample.blocks.map((one) => (one.id === block.id ? block : one)) },
    {
      now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      locale: "en",
      m: mSource,
    },
  );
  const listLook = look.blocks.find((one) => one._tag === "list")!;

  const sharedView: AvalonEngineSavedView = {
    id: "v-shared",
    name: "Team Urgent",
    shared: true,
    ownerId: "dev",
    spec: { search: "urgent" },
    canEdit: true,
    updatedAt: 1,
  };
  const personalView: AvalonEngineSavedView = {
    ...sharedView,
    id: "v-mine",
    name: "My Focus",
    shared: false,
  };

  const makeState = (over: Partial<EngineListState> = {}): EngineListState =>
    ({
      block,
      matched: true,
      fresh: 0,
      gone: new Set(),
      moved: false,
      query: { search: "urgent" },
      setQuery: vi.fn(),
      clearNarrowing: vi.fn(),
      narrowed: true,
      loading: false,
      failed: null,
      retry: vi.fn(),
      refresh: vi.fn(),
      more: null,
      hold: vi.fn(),
      showNew: vi.fn(),
      open: vi.fn(),
      live: true,
      views: ["rows"],
      view: "rows",
      setView: vi.fn(),
      boardBy: undefined,
      calendarOn: undefined,
      many: "tasks",
      saved: [sharedView, personalView],
      canShare: true,
      activeView: sharedView,
      dirty: false,
      applyView: vi.fn(),
      saveView: vi.fn(async () => null),
      deleteView: vi.fn(async () => true),
      saving: false,
      saveProblem: null,
      clearSaveProblem: vi.fn(),
      ...over,
    }) as EngineListState;

  // 1. Shared saved view deletion asks for confirmation naming the view & Space.
  const confirms: Array<ConfirmDialogRequest> = [];
  const sharedState = makeState();
  const sharedMenu = engineListMenu({
    list: listLook,
    state: sharedState,
    people: new Map(),
    picked: new Map(),
    currency: "USD",
    onAsk: vi.fn(),
    onSelect: vi.fn(),
    onFill: vi.fn(),
    spaceName: "Engineering",
    onConfirm: (req) => confirms.push(req),
    barSearch: "",
    now: new Date(Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`)),
    zone: "UTC",
    today: AVALON_ENGINE_SAMPLE_TODAY,
    fixed: false,
    onRecord: false,
    gt: gtStub,
    m: mSource,
  });

  // Secondary list saved-view search surfaces an explicit removable chip when barSearch differs.
  const searchChip = sharedMenu.chosen.find((c) => c.id === "search");
  expect(searchChip?.label).toBe("Search: “urgent”");
  searchChip?.off();
  expect(sharedState.setQuery).toHaveBeenCalledWith({});

  const removeShared = flattenMenu(sharedMenu.items).find((one) => one.id === "saved:remove");
  expect(removeShared).toBeDefined();
  expect("disabled" in removeShared! && removeShared.disabled).toBe(false);
  if ("onPress" in removeShared!) removeShared.onPress();
  expect(sharedState.deleteView).not.toHaveBeenCalled();
  expect(confirms).toHaveLength(1);
  expect(confirms[0]!.title).toContain("Team Urgent");
  expect(confirms[0]!.message).toContain("Engineering");
  expect(confirms[0]!.destructive).toBe(true);
  confirms[0]!.onConfirm();
  expect(sharedState.deleteView).toHaveBeenCalledWith("v-shared");

  // 2. While saving/deleting, remove & edit controls are disabled and do not re-trigger.
  const savingConfirms: Array<ConfirmDialogRequest> = [];
  const savingState = makeState({ saving: true });
  const savingMenu = engineListMenu({
    list: listLook,
    state: savingState,
    people: new Map(),
    picked: new Map(),
    currency: "USD",
    onAsk: vi.fn(),
    onSelect: vi.fn(),
    onFill: vi.fn(),
    spaceName: "Engineering",
    onConfirm: (req) => savingConfirms.push(req),
    barSearch: "urgent",
    now: new Date(Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`)),
    zone: "UTC",
    today: AVALON_ENGINE_SAMPLE_TODAY,
    fixed: false,
    onRecord: false,
    gt: gtStub,
    m: mSource,
  });
  // When barSearch matches the list search, no duplicate search chip is emitted.
  expect(savingMenu.chosen.find((c) => c.id === "search")).toBeUndefined();
  const removeSaving = flattenMenu(savingMenu.items).find((one) => one.id === "saved:remove");
  expect("disabled" in removeSaving! && removeSaving.disabled).toBe(true);
  if ("onPress" in removeSaving!) removeSaving.onPress();
  expect(savingConfirms).toHaveLength(0);
  expect(savingState.deleteView).not.toHaveBeenCalled();

  // 3. Personal view deletion stays fast (no confirmation dialog).
  const personalConfirms: Array<ConfirmDialogRequest> = [];
  const personalState = makeState({ activeView: personalView });
  const personalMenu = engineListMenu({
    list: listLook,
    state: personalState,
    people: new Map(),
    picked: new Map(),
    currency: "USD",
    onAsk: vi.fn(),
    onSelect: vi.fn(),
    onFill: vi.fn(),
    spaceName: "Engineering",
    onConfirm: (req) => personalConfirms.push(req),
    barSearch: "",
    now: new Date(Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`)),
    zone: "UTC",
    today: AVALON_ENGINE_SAMPLE_TODAY,
    fixed: false,
    onRecord: false,
    gt: gtStub,
    m: mSource,
  });
  const removePersonal = flattenMenu(personalMenu.items).find((one) => one.id === "saved:remove");
  if ("onPress" in removePersonal!) removePersonal.onPress();
  expect(personalConfirms).toHaveLength(0);
  expect(personalState.deleteView).toHaveBeenCalledWith("v-mine");

  // 4. Unmatched list disables Select several and Fill actions even if invoked.
  const onSelect = vi.fn();
  const onFill = vi.fn();
  const unmatchedState = makeState({
    matched: false,
    block: { ...block, rows: [], count: 0 },
  });
  const unmatchedMenu = engineListMenu({
    list: { ...listLook, block: { ...block, rows: [], count: 0 }, rows: [], count: 0 },
    state: unmatchedState,
    people: new Map(),
    picked: new Map(),
    currency: "USD",
    onAsk: vi.fn(),
    onSelect,
    onFill,
    spaceName: "Engineering",
    onConfirm: vi.fn(),
    barSearch: "",
    now: new Date(Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`)),
    zone: "UTC",
    today: AVALON_ENGINE_SAMPLE_TODAY,
    fixed: false,
    onRecord: false,
    gt: gtStub,
    m: mSource,
  });
  const flatUnmatched = flattenMenu(unmatchedMenu.items);
  const selectItem = flatUnmatched.find((one) => one.id === "select:several");
  expect(selectItem).toBeDefined();
  expect("disabled" in selectItem! && selectItem.disabled).toBe(true);
  if ("onPress" in selectItem!) selectItem.onPress();
  const fillItems = flatUnmatched.filter((one) => one.id.startsWith("fill:"));
  expect(fillItems.length).toBeGreaterThan(0);
  for (const item of fillItems) {
    expect("disabled" in item && item.disabled).toBe(true);
    if ("onPress" in item) item.onPress();
  }
  expect(onSelect).not.toHaveBeenCalled();
  expect(onFill).not.toHaveBeenCalled();
});

it("keeps multi-list search in sync across rapid stacked edits, search changes, clears, and tab switches while protecting saved-view searches and keeping failed stacked lists visible", () => {
  // Stacked rapid typing ("a" -> "ac" -> "acme"): targets every non-saved list regardless of render/pending state.
  const stackedLists = [
    { id: "deals", query: { search: "a" }, savedSearch: undefined },
    { id: "clients", query: { search: "a" }, savedSearch: undefined },
  ];
  expect(engineSearchTargets({ lists: stackedLists, opened: null, previous: "a" })).toEqual([
    "deals",
    "clients",
  ]);

  // Stacked search-change ("renewal" -> "beta") and clear (""): zero-match/unrendered Clients still updates & clears.
  const afterRenewal = [
    { id: "deals", query: { search: "renewal" }, savedSearch: undefined },
    { id: "clients", query: { search: "renewal" }, savedSearch: undefined },
  ];
  expect(engineSearchTargets({ lists: afterRenewal, opened: null, previous: "renewal" })).toEqual([
    "deals",
    "clients",
  ]);

  // Tabbed search ("acme") targets both tabs unless Team holds its own protected saved-view search.
  const tabbedPlain = [
    { id: "mine", query: {}, savedSearch: undefined },
    { id: "team", query: {}, savedSearch: undefined },
  ];
  expect(engineSearchTargets({ lists: tabbedPlain, opened: null, previous: "" })).toEqual([
    "mine",
    "team",
  ]);
  // Typed while the page loaded: its lists take the words, and a page with nothing to search drops them.
  const { blocks } = AVALON_ENGINE_SAMPLES.taskBoard;
  expect(engineEarlySearch({ blocks }, "acme")).toBe("acme");
  expect(engineEarlySearch({ blocks, unused: true }, "acme")).toBe("");
  expect(engineEarlySearch({ blocks: [] }, "acme")).toBe("");
  // Switching to a newly opened tab syncs the active bar search unless it owns a saved-view search.
  expect(engineTabSearch({ query: {}, savedSearch: undefined }, "acme")).toEqual({
    search: "acme",
  });
  expect(
    engineTabSearch({ query: { search: "urgent" }, savedSearch: "urgent" }, "acme"),
  ).toBeNull();

  // Protected saved-view search on secondary list is never clobbered by page-bar typing or clearing.
  const withSaved = [
    { id: "mine", query: { search: "acme" }, savedSearch: undefined },
    { id: "team", query: { search: "urgent" }, savedSearch: "urgent" },
  ];
  expect(engineSearchTargets({ lists: withSaved, opened: null, previous: "acme" })).toEqual([
    "mine",
  ]);

  // Opening one list targets only that list.
  expect(engineSearchTargets({ lists: withSaved, opened: "team", previous: "" })).toEqual(["team"]);

  // Returning from an opened list syncs every unprotected stacked list back to the active bar search.
  expect(
    engineReturnSearch(
      [
        { id: "deals", query: { search: "acme" }, savedSearch: undefined },
        { id: "clients", query: {}, savedSearch: undefined },
        { id: "saved", query: { search: "urgent" }, savedSearch: "urgent" },
      ],
      "acme",
    ),
  ).toEqual([{ id: "clients", query: { search: "acme" } }]);

  // Stacked section search chip surfaces whenever a section's active search differs from the bar.
  expect(engineSectionSearchChip("urgent", "acme")).toBe("urgent");
  expect(engineSectionSearchChip("urgent", "")).toBe("urgent");
  expect(engineSectionSearchChip("acme", "acme")).toBeNull();
  expect(engineSectionSearchChip(undefined, "acme")).toBeNull();

  // Stacked page with one healthy list and one stopped/failed list keeps BOTH lists so Retry renders.
  const sample = AVALON_ENGINE_SAMPLES.taskBoard;
  const baseList = sample.blocks.find((one) => one._tag === "list")!;
  const dealsList = { ...baseList, id: "home.deals", label: "Deals" };
  const failedClients = {
    ...baseList,
    id: "home.clients",
    label: "Clients",
    rows: [],
    count: 0,
    stopped: "Search failed",
  };
  const stackedLook = spaceLook(
    { ...sample, blocks: [dealsList, failedClients] },
    { now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`), locale: "en", m: mSource },
  );
  const stackedItems = enginePageItems(
    stackedLook,
    { day: (day) => day, undated: "No date" },
    `${AVALON_ENGINE_SAMPLE_TODAY}T11:30`,
    {
      searching: true,
      stacked: ({ block }) =>
        avalonShortList(block, {
          now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
          locale: "en",
          m: mSource,
        }),
      keep: (id) => id === failedClients.id,
    },
  );
  expect(
    stackedItems.filter((item) => item.kind === "section").map((item) => item.list.id),
  ).toEqual(["home.deals", "home.clients"]);
  expect(
    stackedItems.some((item) => item.kind === "empty" && item.list.id === "home.clients"),
  ).toBe(true);
});

describe("record conflict undo, nested linked adds, editable reach fields, picker search & uploads", () => {
  it("uses authoritative server conflict values for Undo on retry and suppresses Undo for unverified fields", () => {
    const edit: AvalonEngineDoable = {
      id: "edit",
      kind: "deals",
      label: "Edit deal",
      confirm: false,
      asks: [
        { name: "title", label: "Title", type: { _tag: "text" }, need: true, start: "A" },
        { name: "notes", label: "Notes", type: { _tag: "text" }, need: false, start: "X" },
        { name: "extra", label: "Extra", type: { _tag: "text" }, need: false, start: "D" },
      ],
    };
    const row: AvalonEngineRow = {
      id: "deals:1",
      kind: "deals",
      rev: 1,
      title: "A",
      cells: { title: "A", notes: "X", extra: "D" },
      can: ["edit"],
    };
    const firstBefore = engineFormBefore({
      doable: edit,
      row,
      label: "Changed",
      stage: undefined,
    })!;
    // Attempt 1 edited overlapping `title` (colleague saved "B") and disjoint `notes` (still "X").
    const over = avalonMergeEditConflict({
      prev: null,
      initialCells: firstBefore.row.cells,
      commands: [{ do: "edit", id: "deals:1", rev: 1, with: { title: "C", notes: "Y" } }],
      over: { rev: 2, by: "Rhea", cells: { title: "B" } },
    });
    const retryBefore = engineFormBefore({
      doable: edit,
      row,
      over,
      label: "Changed",
      stage: undefined,
    })!;
    // Retrying with C and Y restores colleague's B and verified X, never stale A.
    expect(
      engineBack(
        { do: "edit", id: "deals:1", rev: 2, with: { title: "C", notes: "Y" } },
        retryBefore,
        { _tag: "done", seq: 20, wrote: [{ id: "deals:1", kind: "deals", rev: 3 }] },
      ),
    ).toEqual([{ do: "edit", id: "deals:1", rev: 3, with: { title: "B", notes: "X" } }]);

    // Adding an unverified field (`extra`) before retrying suppresses Undo so colleague edits aren't clobbered.
    expect(
      engineBack(
        { do: "edit", id: "deals:1", rev: 2, with: { title: "C", extra: "F" } },
        retryBefore,
        { _tag: "done", seq: 21, wrote: [{ id: "deals:1", kind: "deals", rev: 3 }] },
      ),
    ).toBeNull();
  });

  it("locks concurrent nested linked adds, checks focus before pushing fallback, and cleans up on cancel/unmount", async () => {
    const add = {
      can: {
        id: "add",
        kind: "clients",
        label: "New client",
        confirm: false,
        asks: [{ name: "name", label: "Name", type: { _tag: "text" as const }, need: true }],
      },
      title: "name",
    };
    const pending: Array<boolean> = [];
    const pushed: Array<{ readonly token: string }> = [];
    const picked: Array<string> = [];
    let focused = true;
    let mounted = true;
    let resolveSend:
      | ((
          value:
            | {
                readonly _tag: "done";
                readonly seq: number;
                readonly wrote: ReadonlyArray<{
                  readonly id: string;
                  readonly kind: string;
                  readonly rev: number;
                }>;
              }
            | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean },
        ) => void)
      | null = null;
    let sendCount = 0;

    const controller = createEngineLinkedAddController({
      owner: "form-1",
      isBusy: () => false,
      isMounted: () => mounted,
      isFocused: () => focused,
      onPendingChange: (next) => pending.push(next),
      send: () => {
        sendCount += 1;
        return new Promise((resolve) => {
          resolveSend = resolve;
        });
      },
      pushForm: ({ token }) => pushed.push({ token }),
      m: mSource,
    });

    // Start one-step add: locks immediately, blocking simultaneous second add.
    const first = controller.run(add, "Acme", (part) => picked.push(part.id ?? ""));
    expect(controller.isLocked()).toBe(true);
    expect(pending).toEqual([true]);
    await controller.run(add, "Second", (part) => picked.push(part.id ?? ""));
    expect(sendCount).toBe(1);

    // Delayed failure after user navigated away does NOT push a fallback form or leak callbacks.
    focused = false;
    resolveSend!({ _tag: "unsent", say: "Offline", retry: true });
    await first;
    expect(controller.isLocked()).toBe(false);
    expect(pending).toEqual([true, false]);
    expect(pushed).toEqual([]);
    expect(pendingEngineAddCount()).toBe(0);

    // Failure while focused pushes fallback form; cancelling cleans up the retained callback.
    focused = true;
    const second = controller.run(add, "Orbit", (part) => picked.push(part.id ?? ""));
    resolveSend!({ _tag: "unsent", say: "Needs form", retry: false });
    await second;
    expect(pushed).toHaveLength(1);
    const token = pushed[0]!.token;
    expect(hasPendingEngineAdd(token)).toBe(true);
    expect(controller.isLocked()).toBe(true);
    expect(cancelEngineAdd(token)).toBe(true);
    expect(hasPendingEngineAdd(token)).toBe(false);
    expect(controller.isLocked()).toBe(false);

    // Settling a pushed form delivers the record; unmounting disposes any remaining callbacks and ignores late resolves.
    const third = controller.run(add, "Loom", (part) => picked.push(part.id ?? ""));
    resolveSend!({ _tag: "unsent", say: "Needs form", retry: false });
    await third;
    expect(settleEngineAdd(pushed[1]!.token, { id: "clients:9", text: "Loom" })).toBe(true);
    expect(picked).toEqual(["clients:9"]);

    const fourth = controller.run(add, "Late", (part) => picked.push(part.id ?? ""));
    mounted = false;
    controller.dispose();
    resolveSend!({
      _tag: "done",
      seq: 5,
      wrote: [{ id: "clients:10", kind: "clients", rev: 1 }],
    });
    await fourth;
    expect(picked).toEqual(["clients:9"]);
    expect(pendingEngineAddCount()).toBe(0);
  });

  it("offers edit alongside open for populated reach/link fields and omits None on required inline choices", () => {
    const context = {
      now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
      locale: "en",
      m: mSource,
    };
    const mapUrl = (q: string) => `https://maps.example/?q=${q}`;
    const editableFields: ReadonlyArray<{
      readonly column: AvalonEngineColumn;
      readonly raw: AvalonEngineRow["cells"][string];
    }> = [
      {
        column: {
          name: "site",
          label: "Website",
          type: { _tag: "text", as: "web" },
          worked: false,
          editable: true,
        },
        raw: "acme.example",
      },
      {
        column: {
          name: "phone",
          label: "Phone",
          type: { _tag: "text", as: "phone" },
          worked: false,
          editable: true,
        },
        raw: "+1 555 0100",
      },
      {
        column: {
          name: "address",
          label: "Address",
          type: { _tag: "text", as: "address" },
          worked: false,
          editable: true,
        },
        raw: "123 Market St",
      },
      {
        column: {
          name: "client",
          label: "Client",
          type: { _tag: "link", kind: "clients", many: false },
          worked: false,
          editable: true,
        },
        raw: { _tag: "links", to: [{ id: "clients:1", title: "Acme" }] },
      },
    ];
    for (const { column, raw } of editableFields) {
      const cell = avalonCellLook(column, raw, context);
      const editablePlan = engineFieldOpenPlan({ cell, raw, canEdit: true, mapUrl });
      expect(editablePlan.opens.length, column.name).toBe(1);
      expect(editablePlan.showEditAction, column.name).toBe(true);
      const readOnlyPlan = engineFieldOpenPlan({ cell, raw, canEdit: false, mapUrl });
      expect(readOnlyPlan.opens.length, column.name).toBe(1);
      expect(readOnlyPlan.showEditAction, column.name).toBe(false);
    }

    const editDoable: AvalonEngineDoable = {
      id: "edit",
      kind: "tasks",
      label: "Edit",
      confirm: false,
      asks: [
        {
          name: "priority",
          label: "Priority",
          need: true,
          type: {
            _tag: "choice",
            of: [
              { id: "high", label: "High" },
              { id: "low", label: "Low" },
            ],
          },
        },
        {
          name: "category",
          label: "Category",
          need: false,
          type: { _tag: "choice", of: [{ id: "ops", label: "Ops" }] },
        },
      ],
    };
    const required = engineRecordRequiredFields(editDoable);
    expect(required.has("priority")).toBe(true);
    expect(required.has("category")).toBe(false);

    const choices = [
      { value: "high", label: "High" },
      { value: "low", label: "Low" },
    ];
    const reqActions = avalonListPickActions({ choices, current: "high", needs: "Choose" });
    expect(reqActions.map((one) => one.id)).toEqual(["pick:high", "pick:low"]);
    expect(
      avalonListPickSelection({
        event: "nothing",
        current: "high",
        needs: "Choose",
        disabled: false,
      }),
    ).toBeUndefined();

    const optActions = avalonListPickActions({ choices, current: "high", needs: undefined });
    expect(optActions.map((one) => one.id)).toEqual(["pick:high", "pick:low", "nothing"]);
    expect(
      avalonListPickSelection({
        event: "nothing",
        current: "high",
        needs: undefined,
        disabled: false,
      }),
    ).toBeNull();
  });

  it("hides stale picker matches during debounce/fetch and rejects superseded responses", () => {
    let state = initialPickerSearch<ReadonlyArray<string>>();
    state = beginPickerSearch("Al", 1);
    state = settlePickerSearch(state, { query: "Al", generation: 1, data: ["Alice"] });
    expect(pickerSearchView(state, "Al")).toEqual({ _tag: "ready", data: ["Alice"] });

    // As soon as the user types "Bo" (before debounce fires), "Alice" is hidden behind reading.
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "reading" });

    // New search starts at generation 2; late response from generation 1 or superseded retry is ignored.
    state = beginPickerSearch("Bo", 2);
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "reading" });
    state = settlePickerSearch(state, { query: "Al", generation: 1, data: ["Alice"] });
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "reading" });
    state = settlePickerSearch(state, { query: "Bo", generation: 2, data: null });
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "failed" });

    // Retry bumps generation to 3; a late failure from generation 2 cannot overwrite generation 3.
    state = beginPickerSearch("Bo", 3);
    state = settlePickerSearch(state, { query: "Bo", generation: 2, data: null });
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "reading" });
    state = settlePickerSearch(state, { query: "Bo", generation: 3, data: ["Bob"] });
    expect(pickerSearchView(state, "Bo")).toEqual({ _tag: "ready", data: ["Bob"] });
  });

  it("tracks upload ownership across remove/replace, partial claim on save, and late post-unmount disposal", () => {
    const file = (id: string): AvalonAttachment => ({
      type: "file",
      id,
      name: `${id}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 100,
    });
    const released: Array<ReadonlyArray<string>> = [];
    const tracker = createEngineUploadTracker((items) => released.push(items.map((one) => one.id)));

    const up1 = file("up-1");
    const up2 = file("up-2");
    const up3 = file("up-3");
    const upLate = file("up-late");

    // Upload up-1 and up-2; remove up-1 before save -> only up-1 is released immediately.
    expect(tracker.track([up1, up2])).toEqual([up1, up2]);
    tracker.releaseIds(["up-1"]);
    expect(released).toEqual([["up-1"]]);
    expect(tracker.pendingIds()).toEqual(["up-2"]);

    // Upload up-3, save claiming ONLY up-2 (e.g. up-3 was replaced/unreferenced) -> up-3 is released, up-2 is filed.
    tracker.track([up3]);
    tracker.claim([up2], true);
    expect(released).toEqual([["up-1"], ["up-3"]]);
    expect(tracker.pendingIds()).toEqual([]);

    // Unmount disposes tracker; any upload that resolves AFTER unmount is released immediately.
    const up4 = file("up-4");
    tracker.track([up4]);
    tracker.dispose();
    expect(released).toEqual([["up-1"], ["up-3"], ["up-4"]]);
    expect(tracker.track([upLate])).toEqual([]);
    expect(released).toEqual([["up-1"], ["up-3"], ["up-4"], ["up-late"]]);
  });
});
