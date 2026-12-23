import * as Schema from "effect/Schema";
import { AvalonTrimmedText } from "@t3tools/contracts";

export const AVALON_UI_TOOL_NAME = "avalon_ui";

/**
 * What `avalon_ui` takes. The program is checked by `compileUi`, size and nesting before any
 * decoding, so a refusal can say what to change.
 */
export const UiInput = Schema.Struct({
  program: Schema.Unknown.annotate({
    description:
      "The figure: {v:1, title, fallback, root, state, data, nodes}, flat, every child named by id.",
  }),
});

export type UiInput = typeof UiInput.Type;

export const UiResult = Schema.Struct({ figure: AvalonTrimmedText, next: Schema.String });

export const AVALON_UI_TOOL_DESCRIPTION = [
  "Add an interactive figure to your reply when the person needs to try numbers: a calculator with sliders, a filtered table, tabs, or a form that sends you their answers. A static chart is avalon_chart; a designed page is avalon_visual.",
  'program: {v:1, title, fallback (one plain sentence for readers that can\'t draw it), root (a node id), state: [{id, type:"number", initial, min, max} | {id, type:"text", initial, maxLength} | {id, type:"boolean", initial} | {id, type:"choice", initial, options}], data: [{id, source:"static", columns, rows (one cell per column)}], nodes}.',
  "Nodes: stack {children}, grid {columns 2-4, children}, metric {label, value, format: avalon_chart's unit}, table {data, columns:[{field, label}]}, filterBar {data, filters:[{field, bind, label}]}, tabs {bind: a choice slot, items:[{value, label, child}]}, form {fields:[{bind, label}], submit:{label, action}}, calculator {children}, slider {bind: a number slot with min and max, label, step}, chart {chart: as avalon_chart makes it}, actionButton {label, action}. Each node has an id and a kind.",
  'Values: {op:"literal", value}, {op:"ref", ref:"$state.<id>"}, add, sub, mul, div, min, max {args}, round {arg, digits}, eq, ne, lt, lte, gt, gte {args:[a, b]}, if {cond, yes, no}, count {data}, sum and avg {data, field}. No code.',
  'Actions: {kind:"reply", fields:[slot ids]} sends their values as the person\'s own message. To change a record, use space_do.',
  "Everything you write here must be fine for everyone in the chat. It shows under your reply; put the figure line it returns where it belongs. A refusal says what to change.",
].join("\n");
