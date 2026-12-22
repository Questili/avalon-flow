import {
  AVALON_UI_CREATE_TARGET,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  type AvalonUiCell,
  type AvalonUiExpr,
  type AvalonUiProposal,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  avalonUiEdit,
  avalonUiInitial,
  avalonUiReduce,
  avalonUiProject,
  avalonUiReply,
  avalonUiReviewMachine,
  type AvalonUiReady,
  type AvalonUiReview,
} from "./avalonUiRuntime.ts";

const figure: AvalonUiReady = {
  _tag: "ready",
  figureId: "f_abcdefghij",
  revision: "1",
  title: "Studio",
  fallback: "Staff plan",
  root: "plan",
  state: [
    { id: "staff", type: "number", min: 1, max: 10, initial: 2 },
    { id: "filter", type: "text", maxLength: 8, initial: "" },
    { id: "tab", type: "choice", options: ["All", "Design"], initial: "All" },
    { id: "include", type: "boolean", initial: false },
    { id: "picked", type: "text", maxLength: 80, initial: "private-row-key" },
  ],
  data: [
    {
      _tag: "rows",
      id: "jobs",
      columns: ["team", "hours"],
      rows: [{ cells: ["Design", 8] }, { cells: ["Design", 3] }, { cells: ["Dev", null] }],
    },
  ],
  nodes: [
    {
      id: "plan",
      kind: "calculator",
      children: ["size", "search", "panels", "edit", "form"],
    },
    { id: "size", kind: "slider", bind: "staff", step: 1, label: "Team size" },
    {
      id: "total",
      kind: "metric",
      label: "Capacity",
      value: {
        op: "mul",
        args: [
          { op: "ref", ref: "$state.staff" },
          { op: "sum", data: "jobs", field: "hours" },
        ],
      },
    },
    {
      id: "search",
      kind: "filterBar",
      data: "jobs",
      filters: [
        { field: "team", label: "Team", bind: "filter" },
        { field: "team", bind: "tab", label: "Show" },
      ],
    },
    {
      id: "jobsTable",
      kind: "table",
      data: "jobs",
      columns: [{ field: "hours", label: "Hours" }],
      sortable: true,
    },
    {
      id: "panels",
      kind: "tabs",
      bind: "tab",
      items: [
        { value: "All", label: "All", child: "jobsTable" },
        { value: "Design", label: "Design", child: "total" },
      ],
    },
    {
      id: "edit",
      kind: "actionButton",
      label: "Change",
      action: {
        kind: "spaceEdit",
        selection: "$state.picked",
        data: "jobs",
        fields: [{ bind: "filter", field: "team" }],
      },
    },
    {
      id: "form",
      kind: "form",
      fields: [
        { bind: "include", label: "Include weekends" },
        { bind: "staff", label: "Team size" },
      ],
      submit: { label: "Draft", action: { kind: "reply", fields: ["include", "staff"] } },
    },
  ],
};
const initial = avalonUiInitial(figure);
const literal = (value: AvalonUiCell): AvalonUiExpr => ({ op: "literal", value });
function evaluate(value: AvalonUiExpr) {
  const snapshot: AvalonUiReady = {
    ...figure,
    nodes: [{ kind: "metric", id: "answer", label: "Answer", value }],
  };
  return avalonUiProject(snapshot, initial)?.metrics.get("answer");
}

it("evaluates the arithmetic and comparison vocabulary without coercion", () => {
  const args = [literal(5), literal(2)] as const;
  for (const [op, expected] of [
    ["add", 7],
    ["sub", 3],
    ["mul", 10],
    ["div", 2.5],
    ["min", 2],
    ["max", 5],
    ["eq", false],
    ["ne", true],
    ["lt", false],
    ["lte", false],
    ["gt", true],
    ["gte", true],
  ] as const) {
    expect(evaluate({ op, args }), op).toBe(expected);
  }
  expect(evaluate({ op: "round", arg: literal(1.2258), digits: 2 })).toBe(1.23);
  expect(
    evaluate({
      op: "if",
      cond: { op: "ref", ref: "$state.include" },
      yes: literal(null),
      no: literal("off"),
    }),
  ).toBe("off");
  expect(evaluate({ op: "eq", args: [literal("5"), literal(5)] })).toBe(false);
  expect(evaluate({ op: "div", args: [literal(1), literal(0)] })).toBeNull();
  expect(evaluate({ op: "add", args: [literal("5"), literal(1)] })).toBeNull();
  expect(evaluate({ op: "mul", args: [literal(Number.MAX_VALUE), literal(2)] })).toBeNull();
  expect(evaluate({ op: "count", data: "jobs" })).toBe(3);
  expect(evaluate({ op: "avg", data: "jobs", field: "hours" })).toBe(5.5);
  expect(evaluate({ op: "sum", data: "jobs", field: "hours" })).toBe(11);
  expect(evaluate({ op: "sum", data: "jobs", field: "hidden" })).toBeNull();
  expect(evaluate({ op: "count", data: "restricted" })).toBeNull();
});

it("stops at 5,000 evaluation steps across metrics, including aggregate work", () => {
  const snapshot: AvalonUiReady = {
    ...figure,
    data: [
      {
        _tag: "rows",
        id: "jobs",
        columns: ["hours"],
        rows: Array.from({ length: 99 }, () => ({ cells: [1] })),
      },
    ],
    nodes: Array.from({ length: 50 }, (_, i) => ({
      kind: "metric",
      id: "m" + i,
      label: "Hours",
      value: { op: "sum", data: "jobs", field: "hours" },
    })),
  };
  expect(avalonUiProject(snapshot, initial)?.steps).toBe(5000);
  expect(
    avalonUiProject(
      {
        ...snapshot,
        nodes: [
          ...snapshot.nodes,
          { id: "extra", kind: "metric", label: "More", value: literal(1) },
        ],
      },
      initial,
    ),
  ).toBeNull();
});

it("filters aggregates, toggles table order and updates tabs, sliders and forms locally", () => {
  let state = initial;
  const set = (id: string, value: AvalonUiCell) => {
    state = avalonUiReduce(figure, state, { kind: "set", id, value });
  };
  const project = () => avalonUiProject(figure, state)!;
  for (const [id, value] of [
    ["staff", 0],
    ["staff", 11],
    ["staff", NaN],
    ["tab", "missing"],
    ["include", 1],
    ["filter", "123456789"],
    ["absent", true],
  ] as const)
    set(id, value);
  expect(state).toBe(initial);
  set("staff", 4);
  expect(project().metrics.get("total")).toBe(44);
  set("filter", "DEV");
  expect(project().data.get("jobs")?.rows).toHaveLength(1);
  expect(project().metrics.get("total")).toBe(0);
  set("filter", "");
  set("tab", "Design");
  const sort = () => {
    state = avalonUiReduce(figure, state, { kind: "sort", id: "jobsTable", field: "hours" });
    return project()
      .tables.get("jobsTable")
      ?.map((row) => row.cells[1]);
  };
  expect(sort()).toEqual([3, 8]);
  expect(sort()).toEqual([8, 3]);
  set("include", true);
  expect(
    avalonUiReply(figure, state, { kind: "reply", fields: ["staff", "include", "picked"] }),
  ).toBe("Team size: 4\nInclude weekends: Yes");
  expect(initial.values.staff).toBe(2);
});

it("drops late proposals and confirmations after losing the viewer epoch", async () => {
  let current = true;
  const phases: AvalonUiReview["phase"][] = [];
  const machine = avalonUiReviewMachine(
    () => current,
    (state) => phases.push(state.phase),
  );
  const proposal: AvalonUiProposal = {
    opId: "one",
    record: "Task",
    payloadHash: "hash",
    changes: [],
    payload: {
      v: 1,
      figureId: figure.figureId,
      chatId: "chat",
      messageId: "msg",
      actionId: "edit",
      clientRequestId: "request",
      personId: "person",
      key: "key",
      rev: 1,
      values: [],
    },
  };
  const pending = machine.propose(async () => proposal);
  current = false;
  await pending;
  expect(phases).toEqual(["proposing"]);
  current = true;
  const next = avalonUiReviewMachine(
    () => current,
    (state) => phases.push(state.phase),
  );
  await next.propose(async () => proposal);
  const confirm = next.settle(true, async () => true);
  current = false;
  await confirm;
  expect(phases).toEqual(["proposing", "proposing", "reviewing", "confirming"]);
});

it("targets a new entry on an empty register, never a prior selection or an unavailable dataset", () => {
  const target = {
    orgId: AvalonOrgId.make("org"),
    chatId: AvalonChatId.make("chat"),
    messageId: AvalonMessageId.make("msg"),
    figureId: figure.figureId,
  };
  const create = (data: AvalonUiReady["data"]) =>
    avalonUiEdit(
      target,
      "add",
      {
        kind: "spaceCreate",
        data: "jobs",
        fields: [{ field: "hours", bind: "staff" }],
      },
      initial,
      avalonUiProject({ ...figure, data }, initial)!,
      "request",
    );
  expect(create([{ _tag: "rows", id: "jobs", columns: ["hours"], rows: [] }])).toEqual({
    ...target,
    actionId: "add",
    ...AVALON_UI_CREATE_TARGET,
    clientRequestId: "request",
    values: [{ field: "hours", value: 2 }],
  });
  expect(create([{ _tag: "unavailable", id: "jobs" }])).toBeNull();
});
