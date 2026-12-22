import type { AvalonUiReady } from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import {
  EnvironmentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  type AvalonUiProposal,
  type AvalonUiRef,
} from "@t3tools/contracts";

export const figure: AvalonUiRef = {
  _tag: "ui",
  v: 1,
  figureId: "f_abcdefghij",
  title: "Studio capacity",
  fallback: "Weekly estimate",
};
export const environmentId = EnvironmentId.make("host");
export const target = {
  chatId: AvalonChatId.make("planning"),
  messageId: AvalonMessageId.make("plan"),
};
export const input = { orgId: AvalonOrgId.make("studio"), ...target, figureId: figure.figureId };
export const ready: AvalonUiReady = {
  _tag: "ready",
  figureId: figure.figureId,
  title: figure.title,
  fallback: figure.fallback,
  revision: "v1",
  root: "plan",
  state: [
    { id: "staff", type: "number", min: 0, max: 10, initial: 4 },
    { id: "query", type: "text", initial: "", maxLength: 32 },
    { id: "picked", type: "text", initial: "", maxLength: 80 },
    { id: "tab", type: "choice", initial: "list", options: ["list", "chart"] },
  ],
  nodes: [
    { kind: "stack", id: "plan", children: ["capacity", "filter", "tabs", "draft", "edit"] },
    { kind: "calculator", id: "capacity", children: ["slider", "grid"] },
    { kind: "slider", id: "slider", bind: "staff", label: "Designers", step: 2 },
    { kind: "grid", id: "grid", columns: 2, children: ["result", "count"] },
    {
      kind: "metric",
      id: "result",
      label: "Capacity",
      value: {
        op: "mul",
        args: [
          { op: "ref", ref: "$state.staff" },
          { op: "literal", value: 3 },
        ],
      },
    },
    { kind: "metric", id: "count", label: "Requests", value: { op: "count", data: "jobs" } },
    {
      kind: "filterBar",
      id: "filter",
      data: "jobs",
      filters: [{ field: "name", bind: "query", label: "Find" }],
    },
    {
      kind: "tabs",
      id: "tabs",
      bind: "tab",
      items: [
        { label: "Schedule", value: "list", child: "table" },
        { label: "History", value: "chart", child: "chart" },
      ],
    },
    {
      kind: "table",
      id: "table",
      data: "jobs",
      sortable: true,
      columns: [{ field: "name", label: "Client" }],
    },
    {
      kind: "chart",
      id: "chart",
      chart: {
        chart: "bar",
        title: "Last month",
        unit: { kind: "count" },
        labelType: "category",
        labels: ["Mon", "Tue"],
        series: [{ name: "Jobs", values: [10, 5] }],
        caption: null,
        comparison: null,
      },
    },
    {
      kind: "form",
      id: "draft",
      fields: [{ bind: "staff", label: "Team size" }],
      submit: { label: "Draft reply", action: { kind: "reply", fields: ["staff"] } },
    },
    { kind: "stack", id: "edit", children: ["tasks", "save"] },
    { kind: "spaceView", id: "tasks", data: "tasks", layout: "list" },
    {
      kind: "actionButton",
      id: "save",
      label: "Change staffing",
      action: {
        kind: "spaceEdit",
        data: "tasks",
        selection: "$state.picked",
        fields: [{ field: "headcount", bind: "staff" }],
      },
    },
  ],
  data: [
    {
      _tag: "rows",
      id: "jobs",
      columns: ["name"],
      rows: [{ cells: ["Orbit"] }, { cells: ["Lumen"] }],
    },
    {
      _tag: "rows",
      id: "tasks",
      columns: ["title"],
      rows: [{ key: "t1", rev: 7, editable: true, cells: ["Proofs"] }],
    },
  ],
};
export const proposal: AvalonUiProposal = {
  opId: "op1",
  record: "Authorized brochure",
  payloadHash: "host-seal",
  changes: [{ field: "headcount", before: 2, after: 4 }],
  payload: {
    v: 1,
    ...target,
    figureId: figure.figureId,
    actionId: "save",
    personId: "reader",
    clientRequestId: "request",
    key: "t1",
    rev: 7,
    values: [{ field: "headcount", value: 4 }],
  },
};

export const mixed = {
  body: [
    "```avalon_visual Delivery",
    "f_1234567890",
    "```",
    "",
    "Forecast",
    "",
    "```avalon_ui Studio capacity",
    figure.figureId,
    "```",
  ].join("\n"),
  embeds: [{ _tag: "visual", attachmentId: "delivery-frame", title: "Delivery", height: 240 }],
  ui: [figure],
} as const;
