import {
  KIN_UI_LIMITS,
  KIN_UI_RESERVED_NAMES,
  KinChatError,
  KinUiProgram,
  kinChartProblem,
  type KinUiAction,
  type KinUiDataset,
  type KinUiExpr,
  type KinUiNode,
  type KinUiStateSlot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

/**
 * The fields a figure's `spaceEdit` may change: a task's own words and state, written through
 * Work's own writer with the person's rights. Everything else changes on the record's page.
 */
export const KIN_UI_EDITABLE_FIELDS: ReadonlySet<string> = new Set(["title", "state", "notes"]);

/** Past these a raw program is refused before it is decoded at all. */
const RAW_DEPTH = 48;
const RAW_VALUES = 12_000;

export interface CompiledUi {
  readonly program: KinUiProgram;
  /** Each action by the id of the form or button that carries it. */
  readonly actions: ReadonlyMap<string, { readonly label: string; readonly action: KinUiAction }>;
  /** Every word and number the figure shows as authored, for the audience check. */
  readonly literals: ReadonlyArray<string>;
}

const invalid = (problems: ReadonlyArray<string>) =>
  new KinChatError({
    reason: "invalid_state",
    message: `Nothing was made: ${problems.slice(0, 5).join(" ")}${
      problems.length > 5 ? ` (${problems.length - 5} more)` : ""
    }`,
  });

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * Size, nesting and key names of the raw value, walked without recursion so a hostile shape
 * costs no more than its bytes. Run before any schema decodes it.
 */
export const rawProblem = (raw: unknown): string | null => {
  let json: string;
  try {
    json = JSON.stringify(raw) ?? "";
  } catch {
    return "The program must be plain JSON.";
  }
  if (utf8Bytes(json) > KIN_UI_LIMITS.bytes)
    return `The program is over ${KIN_UI_LIMITS.bytes / 1024} KiB; show fewer rows or nodes.`;
  const stack: Array<{ readonly value: unknown; readonly depth: number }> = [
    { value: raw, depth: 0 },
  ];
  let seen = 0;
  while (stack.length > 0) {
    const { value, depth } = stack.pop()!;
    if (++seen > RAW_VALUES) return "The program has too many values.";
    if (depth > RAW_DEPTH) return "The program nests too deeply.";
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) stack.push({ value: item, depth: depth + 1 });
      continue;
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) return "The program must be plain JSON.";
    for (const key of Object.keys(value)) {
      if (key === "__proto__" || KIN_UI_RESERVED_NAMES.has(key))
        return `"${key}" is a reserved name.`;
      stack.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
  return null;
};

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();
const decodeProgram = Schema.decodeUnknownEffect(KinUiProgram);

/** Where a decode failed, by path only: the schema's message can quote the value. */
const decodeProblem = (error: unknown) => {
  if (!Schema.isSchemaError(error)) return "The program doesn't match the kin_ui shape.";
  const issue = formatIssue(error.issue).issues[0];
  const path = issue?.path?.map(String).join(".") ?? "";
  return path === ""
    ? "The program doesn't match the kin_ui shape."
    : `The program doesn't match the kin_ui shape at ${path}.`;
};

const childrenOf = (node: KinUiNode): ReadonlyArray<string> => {
  switch (node.kind) {
    case "stack":
    case "grid":
    case "calculator":
      return node.children;
    case "tabs":
      return node.items.map((item) => item.child);
    default:
      return [];
  }
};

const exprShape = (root: KinUiExpr) => {
  let count = 0;
  let deepest = 0;
  const refs: Array<string> = [];
  const reads: Array<{ readonly data: string; readonly field?: string }> = [];
  const stack: Array<{ readonly expr: KinUiExpr; readonly depth: number }> = [
    { expr: root, depth: 1 },
  ];
  while (stack.length > 0) {
    const { expr, depth } = stack.pop()!;
    count += 1;
    deepest = Math.max(deepest, depth);
    switch (expr.op) {
      case "literal":
        break;
      case "ref":
        refs.push(expr.ref.slice("$state.".length));
        break;
      case "round":
        stack.push({ expr: expr.arg, depth: depth + 1 });
        break;
      case "if":
        for (const part of [expr.cond, expr.yes, expr.no])
          stack.push({ expr: part, depth: depth + 1 });
        break;
      case "count":
        reads.push({ data: expr.data });
        break;
      case "sum":
      case "avg":
        reads.push({ data: expr.data, field: expr.field });
        break;
      default:
        for (const arg of expr.args) stack.push({ expr: arg, depth: depth + 1 });
    }
  }
  return { count, deepest, refs, reads };
};

const columnsOf = (dataset: KinUiDataset) =>
  dataset.source === "static" ? dataset.columns : dataset.fields;

/** Every check that needs the whole program: names, references, the tree, and each limit. */
const programProblems = (program: KinUiProgram): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  const ids = new Set<string>();
  const named = (id: string, what: string) => {
    if (KIN_UI_RESERVED_NAMES.has(id)) problems.push(`"${id}" is a reserved name.`);
    if (ids.has(id)) problems.push(`The id "${id}" is used twice (${what}).`);
    ids.add(id);
  };
  const slots = new Map<string, KinUiStateSlot>();
  for (const slot of program.state) {
    named(slot.id, "state");
    slots.set(slot.id, slot);
    switch (slot.type) {
      case "number":
        if (slot.min !== undefined && slot.max !== undefined && slot.min >= slot.max)
          problems.push(`State ${slot.id}: min must be below max.`);
        if (
          (slot.min !== undefined && slot.initial < slot.min) ||
          (slot.max !== undefined && slot.initial > slot.max)
        )
          problems.push(`State ${slot.id}: initial is outside min and max.`);
        break;
      case "text":
        if (Array.from(slot.initial).length > slot.maxLength)
          problems.push(`State ${slot.id}: initial is longer than maxLength.`);
        break;
      case "choice":
        if (new Set(slot.options).size !== slot.options.length)
          problems.push(`State ${slot.id}: options repeat.`);
        if (!slot.options.includes(slot.initial))
          problems.push(`State ${slot.id}: initial must be one of its options.`);
        break;
      case "boolean":
        break;
    }
  }
  const datasets = new Map<string, KinUiDataset>();
  let cells = 0;
  let spaces = 0;
  for (const dataset of program.data) {
    named(dataset.id, "data");
    datasets.set(dataset.id, dataset);
    const columns = columnsOf(dataset);
    for (const column of columns)
      if (KIN_UI_RESERVED_NAMES.has(column)) problems.push(`"${column}" is a reserved name.`);
    if (new Set(columns).size !== columns.length)
      problems.push(`Data ${dataset.id}: a column is named twice.`);
    if (dataset.source === "space") {
      spaces += 1;
      continue;
    }
    for (const [index, row] of dataset.rows.entries())
      if (row.length !== columns.length)
        problems.push(
          `Data ${dataset.id}: row ${index + 1} has ${row.length} cells for ${columns.length} columns.`,
        );
    cells += dataset.rows.reduce((total, row) => total + row.length, 0);
  }
  if (spaces > KIN_UI_LIMITS.spaceBindings)
    problems.push(`At most ${KIN_UI_LIMITS.spaceBindings} datasets read a space.`);
  if (cells > KIN_UI_LIMITS.staticCells)
    problems.push(`Static data has ${cells} cells; keep it to ${KIN_UI_LIMITS.staticCells}.`);

  const nodes = new Map<string, KinUiNode>();
  for (const node of program.nodes) {
    named(node.id, "node");
    nodes.set(node.id, node);
  }
  const slot = (id: string, where: string, types?: ReadonlyArray<KinUiStateSlot["type"]>) => {
    const found = slots.get(id);
    if (found === undefined) problems.push(`${where} binds "${id}", which is not in state.`);
    else if (types !== undefined && !types.includes(found.type))
      problems.push(`${where} binds "${id}", which must be a ${types.join(" or ")} slot.`);
    return found;
  };
  const dataOf = (id: string, where: string, source?: KinUiDataset["source"]) => {
    const found = datasets.get(id);
    if (found === undefined) problems.push(`${where} reads "${id}", which is not in data.`);
    else if (source !== undefined && found.source !== source)
      problems.push(`${where} needs "${id}" to be ${source} data.`);
    return found;
  };
  const field = (dataset: KinUiDataset | undefined, name: string, where: string) => {
    if (dataset !== undefined && !columnsOf(dataset).includes(name))
      problems.push(`${where}: "${name}" is not a column of ${dataset.id}.`);
  };
  let exprNodes = 0;
  const expr = (value: KinUiExpr, where: string) => {
    const shape = exprShape(value);
    exprNodes += shape.count;
    if (shape.deepest > KIN_UI_LIMITS.exprDepth)
      problems.push(`${where}: the expression nests past ${KIN_UI_LIMITS.exprDepth}.`);
    for (const ref of shape.refs) slot(ref, where);
    for (const read of shape.reads) {
      const dataset = dataOf(read.data, where);
      if (read.field !== undefined) field(dataset, read.field, where);
    }
  };
  const action = (value: KinUiAction, where: string) => {
    if (value.kind === "reply") {
      for (const id of value.fields) slot(id, where);
      return;
    }
    const dataset = dataOf(value.data, where, "space");
    slot(value.selection.slice("$state.".length), where, ["text"]);
    const changed = new Set<string>();
    for (const one of value.fields) {
      field(dataset, one.field, where);
      slot(one.bind, where);
      if (!KIN_UI_EDITABLE_FIELDS.has(one.field))
        problems.push(`${where}: a figure changes only ${[...KIN_UI_EDITABLE_FIELDS].join(", ")}.`);
      if (changed.has(one.field)) problems.push(`${where}: "${one.field}" is changed twice.`);
      changed.add(one.field);
    }
  };
  for (const node of program.nodes) {
    const where = `Node ${node.id}`;
    switch (node.kind) {
      case "metric":
        expr(node.value, where);
        break;
      case "table": {
        const dataset = dataOf(node.data, where);
        for (const column of node.columns) field(dataset, column.field, where);
        break;
      }
      case "filterBar": {
        const dataset = dataOf(node.data, where);
        for (const filter of node.filters) {
          field(dataset, filter.field, where);
          slot(filter.bind, where, ["text", "choice"]);
        }
        break;
      }
      case "tabs": {
        const bound = slot(node.bind, where, ["choice"]);
        for (const item of node.items)
          if (bound?.type === "choice" && !bound.options.includes(item.value))
            problems.push(`${where}: tab "${item.value}" is not an option of ${node.bind}.`);
        break;
      }
      case "form":
        for (const one of node.fields) slot(one.bind, where);
        action(node.submit.action, where);
        break;
      case "slider": {
        const bound = slot(node.bind, where, ["number"]);
        if (bound?.type === "number") {
          if (bound.min === undefined || bound.max === undefined)
            problems.push(`${where}: ${node.bind} needs both min and max for a slider.`);
          else if (node.step > bound.max - bound.min)
            problems.push(`${where}: step is wider than the slider's range.`);
        }
        break;
      }
      case "chart": {
        const problem = kinChartProblem(node.chart);
        if (problem !== null) problems.push(`${where}: ${problem}`);
        break;
      }
      case "spaceView":
        dataOf(node.data, where, "space");
        break;
      case "actionButton":
        action(node.action, where);
        break;
      default:
        break;
    }
    for (const child of childrenOf(node))
      if (!nodes.has(child)) problems.push(`${where} names "${child}", which is not a node.`);
  }
  if (exprNodes > KIN_UI_LIMITS.exprNodes)
    problems.push(`Expressions have ${exprNodes} parts; keep them to ${KIN_UI_LIMITS.exprNodes}.`);

  // The tree from root: each node once, no cycle, no deeper than the limit, none left out.
  if (!nodes.has(program.root)) problems.push(`root "${program.root}" is not a node.`);
  else {
    const parents = new Map<string, number>();
    const stack: Array<{
      readonly id: string;
      readonly depth: number;
      readonly path: ReadonlySet<string>;
    }> = [{ id: program.root, depth: 1, path: new Set([program.root]) }];
    const reached = new Set<string>();
    while (stack.length > 0) {
      const { id, depth, path } = stack.pop()!;
      reached.add(id);
      if (depth > KIN_UI_LIMITS.depth) {
        problems.push(`The tree is deeper than ${KIN_UI_LIMITS.depth} at ${id}.`);
        continue;
      }
      const node = nodes.get(id);
      if (node === undefined) continue;
      for (const child of childrenOf(node)) {
        if (path.has(child)) {
          problems.push(`Node ${child} contains itself.`);
          continue;
        }
        parents.set(child, (parents.get(child) ?? 0) + 1);
        if (parents.get(child) === 2) problems.push(`Node ${child} appears in two places.`);
        if (parents.get(child)! > 1 || !nodes.has(child)) continue;
        stack.push({ id: child, depth: depth + 1, path: new Set([...path, child]) });
      }
    }
    for (const id of nodes.keys())
      if (!reached.has(id)) problems.push(`Node ${id} is not reachable from root.`);
  }
  return problems;
};

const literalsOf = (program: KinUiProgram): ReadonlyArray<string> => {
  const words: Array<string> = [program.title, program.fallback];
  const cell = (value: unknown) => {
    if (value !== null && value !== undefined) words.push(String(value));
  };
  for (const slot of program.state) {
    cell(slot.initial);
    if (slot.type === "choice") words.push(...slot.options);
    if (slot.type === "number") {
      cell(slot.min);
      cell(slot.max);
    }
  }
  for (const dataset of program.data) {
    words.push(...columnsOf(dataset));
    if (dataset.source === "static") for (const row of dataset.rows) row.forEach(cell);
    else words.push(dataset.space, dataset.part);
  }
  const expr = (root: KinUiExpr) => {
    const stack = [root];
    while (stack.length > 0) {
      const one = stack.pop()!;
      if (one.op === "literal") cell(one.value);
      else if (one.op === "round") stack.push(one.arg);
      else if (one.op === "if") stack.push(one.cond, one.yes, one.no);
      else if ("args" in one) stack.push(...one.args);
    }
  };
  for (const node of program.nodes) {
    switch (node.kind) {
      case "metric":
        words.push(node.label);
        expr(node.value);
        break;
      case "table":
        words.push(...node.columns.map((column) => column.label));
        break;
      case "filterBar":
        words.push(...node.filters.map((filter) => filter.label));
        break;
      case "tabs":
        for (const item of node.items) words.push(item.label, item.value);
        break;
      case "form":
        words.push(...node.fields.map((one) => one.label), node.submit.label);
        break;
      case "slider":
        words.push(node.label);
        break;
      case "chart": {
        const { chart } = node;
        words.push(chart.title, ...(chart.caption === null ? [] : [chart.caption]));
        words.push(...chart.labels);
        for (const series of [...chart.series, ...(chart.comparison ? [chart.comparison] : [])]) {
          words.push(series.name);
          series.values.forEach(cell);
        }
        if (chart.target !== undefined) words.push(chart.target.name, String(chart.target.value));
        if (chart.scatter !== undefined) {
          words.push(chart.scatter.xName, chart.scatter.yName);
          for (const series of chart.scatter.series) {
            words.push(series.name);
            for (const point of series.points) {
              cell(point.label);
              cell(point.x);
              cell(point.y);
            }
          }
        }
        break;
      }
      case "actionButton":
        words.push(node.label);
        break;
      default:
        break;
    }
  }
  return words;
};

const actionsOf = (program: KinUiProgram) => {
  const actions = new Map<string, { readonly label: string; readonly action: KinUiAction }>();
  for (const node of program.nodes) {
    if (node.kind === "form") actions.set(node.id, node.submit);
    if (node.kind === "actionButton") actions.set(node.id, node);
  }
  return actions;
};

/** A program as the host keeps it: checked whole, or refused with what to change. */
export const compileUi = Effect.fn("KinUi.compile")(function* (raw: unknown) {
  const tooBig = rawProblem(raw);
  if (tooBig !== null) return yield* invalid([tooBig]);
  const program = yield* decodeProgram(raw).pipe(
    Effect.mapError((error) => invalid([decodeProblem(error)])),
  );
  const problems = programProblems(program);
  if (problems.length > 0) return yield* invalid([...new Set(problems)]);
  return {
    program,
    actions: actionsOf(program),
    literals: literalsOf(program),
  } satisfies CompiledUi;
});

/** A stored program, read back: compiled again, so nothing kept from an older host slips by. */
export const recompile = (program: KinUiProgram) =>
  compileUi(program).pipe(
    Effect.mapError(
      // oxlint-disable-next-line t3code/require-error-cause -- a stored program that no longer compiles reads as gone; its problems are the agent's, never the reader's.
      () => new KinChatError({ reason: "not_found", message: "Avalon Flow record not found." }),
    ),
  );
