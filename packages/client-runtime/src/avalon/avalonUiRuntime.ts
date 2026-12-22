import { msg } from "gt-i18n";
import {
  AVALON_UI_CREATE_TARGET,
  AVALON_UI_LIMITS,
  type AvalonUiAction,
  type AvalonUiBoundData,
  type AvalonUiCell,
  type AvalonUiExpr,
  type AvalonUiNode,
  type AvalonUiProposal,
  type AvalonUiProposeInput,
  type AvalonUiRow,
  type AvalonUiSnapshot,
  type AvalonUiStateSlot,
  type AvalonUiSubscribeInput,
} from "@t3tools/contracts";

export const AVALON_UI_COPY = {
  saved: msg("Saved"),
  loading: msg("Loading…"),
  confirm: msg("Confirm"),
  cancel: msg("Cancel"),
  review: msg("Review changes"),
  before: msg("Before"),
  after: msg("After"),
  select: msg("Select"),
  selected: msg("Selected"),
  unavailable: msg("Unavailable"),
  noResults: msg("No results"),
  checkRecordBeforeChange: msg("Check the record before making another change."),
  shownRowsOnly: msg("Only the rows shown here are included."),
} as const;

export type AvalonUiReady = Extract<AvalonUiSnapshot, { _tag: "ready" }>;
type Rows = Extract<AvalonUiBoundData, { _tag: "rows" }>;
type Values = Readonly<Record<string, AvalonUiCell>>;
type Sort = { readonly field: string; readonly descending: boolean };
export interface AvalonUiLocal {
  readonly values: Values;
  readonly sorts: Readonly<Record<string, Sort>>;
}
export type AvalonUiInteraction =
  | { readonly kind: "set"; readonly id: string; readonly value: AvalonUiCell }
  | { readonly kind: "sort"; readonly id: string; readonly field: string };

export function avalonUiInitial(snapshot: AvalonUiReady): AvalonUiLocal {
  return {
    values: Object.fromEntries(snapshot.state.map((slot) => [slot.id, slot.initial])),
    sorts: {},
  };
}

function valid(slot: AvalonUiStateSlot, value: AvalonUiCell) {
  switch (slot.type) {
    case "choice":
      return typeof value === "string" && slot.options.includes(value);
    case "boolean":
      return typeof value === "boolean";
    case "text":
      return typeof value === "string" && Array.from(value).length <= slot.maxLength;
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        (slot.min === undefined || value >= slot.min) &&
        (slot.max === undefined || value <= slot.max)
      );
  }
}

export function avalonUiReduce(
  snapshot: AvalonUiReady,
  state: AvalonUiLocal,
  event: AvalonUiInteraction,
): AvalonUiLocal {
  if (event.kind === "set") {
    const slot = snapshot.state.find((one) => one.id === event.id);
    if (!slot || !valid(slot, event.value)) return state;
    return { ...state, values: { ...state.values, [slot.id]: event.value } };
  }
  const table = snapshot.nodes.find((one) => one.id === event.id);
  if (
    table?.kind !== "table" ||
    !table.sortable ||
    !table.columns.some((column) => column.field === event.field)
  )
    return state;
  const prev = state.sorts[event.id];
  const descending = prev?.field === event.field && !prev.descending;
  return { ...state, sorts: { ...state.sorts, [event.id]: { field: event.field, descending } } };
}

const slotId = (ref: string) => ref.slice("$state.".length);
const finite = (value: number) => (Number.isFinite(value) ? value : null);
const compare = (a: AvalonUiCell, b: AvalonUiCell) => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a !== typeof b) return typeof a < typeof b ? -1 : 1;
  return a < b ? -1 : 1;
};

const AVALON_UI_STEPS = 5000;
const exhausted = Symbol("budget");
export interface AvalonUiProjection {
  readonly data: ReadonlyMap<string, Rows>;
  readonly tables: ReadonlyMap<string, readonly AvalonUiRow[]>;
  readonly metrics: ReadonlyMap<string, AvalonUiCell>;
  readonly steps: number;
}

/** One shared budget for the whole figure, not a fresh allowance for each metric or row. */
export function avalonUiProject(
  snapshot: AvalonUiReady,
  state: AvalonUiLocal,
): AvalonUiProjection | null {
  let steps = 0;
  const tick = () => {
    if (steps === AVALON_UI_STEPS) throw exhausted;
    steps++;
  };
  const data = new Map<string, Rows>();
  const tables = new Map<string, readonly AvalonUiRow[]>();
  const metrics = new Map<string, AvalonUiCell>();
  function read(expr: AvalonUiExpr, depth = 1): AvalonUiCell {
    tick();
    if (depth > AVALON_UI_LIMITS.exprDepth) throw exhausted;
    const child = (arg: AvalonUiExpr) => read(arg, depth + 1);
    switch (expr.op) {
      case "literal":
        return expr.value;
      case "ref":
        return state.values[slotId(expr.ref)] ?? null;
      case "if": {
        const cond = child(expr.cond);
        return typeof cond === "boolean" ? child(cond ? expr.yes : expr.no) : null;
      }
      case "count":
        return data.get(expr.data)?.rows.length ?? null;
      case "sum":
      case "avg": {
        const rows = data.get(expr.data);
        const col = rows?.columns.indexOf(expr.field) ?? -1;
        if (!rows || col < 0) return null;
        let sum = 0,
          count = 0;
        for (const row of rows.rows) {
          tick();
          const n = row.cells[col];
          if (typeof n === "number") {
            sum += n;
            count++;
          }
        }
        return finite(expr.op === "sum" ? sum : sum / count);
      }
      case "round": {
        const value = child(expr.arg);
        return typeof value === "number" ? Number(value.toFixed(expr.digits ?? 0)) : null;
      }
      case "eq":
      case "ne":
      case "lt":
      case "lte":
      case "gt":
      case "gte": {
        const a = child(expr.args[0]),
          b = child(expr.args[1]);
        if (expr.op === "eq") return a === b;
        if (expr.op === "ne") return a !== b;
        if (a === null || b === null || typeof a !== typeof b) return null;
        switch (expr.op) {
          case "lt":
            return a < b;
          case "lte":
            return a <= b;
          case "gt":
            return a > b;
          case "gte":
            return a >= b;
        }
      }
      default: {
        const first = child(expr.args[0]!);
        if (typeof first !== "number") return null;
        let n = first;
        for (const arg of expr.args.slice(1)) {
          const other = child(arg);
          if (typeof other !== "number") return null;
          switch (expr.op) {
            case "add":
              n += other;
              break;
            case "sub":
              n -= other;
              break;
            case "mul":
              n *= other;
              break;
            case "div":
              n /= other;
              break;
            case "min":
              n = Math.min(n, other);
              break;
            case "max":
              n = Math.max(n, other);
              break;
          }
          if (!Number.isFinite(n)) return null;
        }
        return n;
      }
    }
  }
  try {
    for (const source of snapshot.data) {
      if (source._tag !== "rows") continue;
      let rows = source.rows;
      for (const node of snapshot.nodes) {
        if (node.kind !== "filterBar" || node.data !== source.id) continue;
        for (const filter of node.filters) {
          const index = source.columns.indexOf(filter.field);
          const query = String(state.values[filter.bind] ?? "")
            .trim()
            .toLowerCase();
          const choice = snapshot.state.some(
            (slot) => slot.id === filter.bind && slot.type === "choice",
          );
          if (query === "" || (choice && query === "all")) continue;
          rows = rows.filter((row) => {
            tick();
            const value = String(row.cells[index] ?? "").toLowerCase();
            return choice ? value === query : value.includes(query);
          });
        }
      }
      data.set(source.id, { ...source, rows });
    }
    for (const node of snapshot.nodes) {
      if (node.kind === "metric") metrics.set(node.id, read(node.value));
      if (node.kind !== "table") continue;
      const source = data.get(node.data);
      const sort = state.sorts[node.id];
      if (!source || !sort) continue;
      const col = source.columns.indexOf(sort.field);
      if (col >= 0)
        tables.set(
          node.id,
          [...source.rows].sort((a, b) => {
            tick();
            return (sort.descending ? -1 : 1) * compare(a.cells[col] ?? null, b.cells[col] ?? null);
          }),
        );
    }
    return { data, tables, metrics, steps };
  } catch (error) {
    if (error === exhausted) return null;
    throw error;
  }
}

export function avalonUiAction(node: AvalonUiNode) {
  return node.kind === "form"
    ? node.submit.action
    : node.kind === "actionButton"
      ? node.action
      : null;
}

export function avalonUiSelections(snapshot: AvalonUiReady, data?: string) {
  return snapshot.nodes.flatMap((node) => {
    const action = avalonUiAction(node);
    return action?.kind === "spaceEdit" && (data === undefined || data === action.data)
      ? [slotId(action.selection)]
      : [];
  });
}

/** A selection is a viewer-resolved key. Never copy it into a persistent composer draft. */
export function avalonUiReply(
  snapshot: AvalonUiReady,
  state: AvalonUiLocal,
  action: Extract<AvalonUiAction, { kind: "reply" }>,
) {
  const selections = new Set(avalonUiSelections(snapshot));
  const labels = new Map(
    snapshot.nodes.flatMap((node) =>
      node.kind === "form" ? node.fields.map((field) => [field.bind, field.label] as const) : [],
    ),
  );
  return action.fields
    .filter((id) => !selections.has(id))
    .map((id) => {
      const value = state.values[id];
      return `${labels.get(id) ?? id}: ${typeof value === "boolean" ? (value ? "Yes" : "No") : String(value ?? "")}`;
    })
    .join("\n");
}

export function avalonUiSelected(
  action: Exclude<AvalonUiAction, { kind: "reply" }>,
  state: AvalonUiLocal,
  projection: AvalonUiProjection,
) {
  if (action.kind === "spaceCreate")
    return projection.data.has(action.data) ? AVALON_UI_CREATE_TARGET : null;
  const selection = state.values[slotId(action.selection)];
  const row = projection.data.get(action.data)?.rows.find((one) => one.key === selection);
  if (typeof selection !== "string" || !row?.editable || row.rev === undefined) return null;
  return { selection, revision: row.rev };
}

export function avalonUiEdit(
  target: AvalonUiSubscribeInput,
  actionId: string,
  action: Exclude<AvalonUiAction, { kind: "reply" }>,
  state: AvalonUiLocal,
  projection: AvalonUiProjection,
  clientRequestId: string,
): AvalonUiProposeInput | null {
  const selected = avalonUiSelected(action, state, projection);
  if (!selected) return null;
  return {
    ...target,
    actionId,
    ...selected,
    clientRequestId,
    values: action.fields.map(({ field, bind }) => ({ field, value: state.values[bind] ?? null })),
  };
}

export const avalonUiReviewCell = (value: AvalonUiCell) =>
  value === "" ? '""' : String(value ?? "–");

export interface AvalonChangeReview {
  readonly record: string;
  readonly changes: AvalonUiProposal["changes"];
  readonly creating?: boolean;
  readonly busy: boolean;
  readonly settle: (confirm: boolean) => void;
}

export function avalonUiReviewProps(
  review: Extract<AvalonUiReview, { phase: "reviewing" | "confirming" }>,
  settle: AvalonChangeReview["settle"],
): AvalonChangeReview {
  const { record, changes, payload } = review.proposal;
  return {
    record,
    changes,
    creating:
      payload.key === AVALON_UI_CREATE_TARGET.selection &&
      payload.rev === AVALON_UI_CREATE_TARGET.revision,
    busy: review.phase === "confirming",
    settle,
  };
}

export type AvalonUiReview =
  | { readonly phase: "idle" | "proposing" | "done" | "error" | "cancelling" }
  | { readonly phase: "reviewing" | "confirming"; readonly proposal: AvalonUiProposal };

/** Each snapshot owns a separate machine. A late answer cannot restore a replaced review. */
export function avalonUiReviewMachine(
  current: () => boolean,
  publish: (state: AvalonUiReview) => void,
) {
  let state: AvalonUiReview = { phase: "idle" };
  function move(next: AvalonUiReview) {
    if (!current()) return;
    state = next;
    publish(next);
  }
  return {
    async propose(run: () => Promise<AvalonUiProposal | null>) {
      if (
        !current() ||
        !(state.phase === "idle" || state.phase === "error" || state.phase === "done")
      )
        return;
      move({ phase: "proposing" });
      const proposal = await run();
      move(proposal ? { phase: "reviewing", proposal } : { phase: "error" });
    },
    async settle(confirm: boolean, run: (proposal: AvalonUiProposal) => Promise<boolean>) {
      if (!current() || state.phase !== "reviewing") return;
      const { proposal } = state;
      move(confirm ? { phase: "confirming", proposal } : { phase: "cancelling" });
      const ok = await run(proposal);
      move({ phase: ok ? (confirm ? "done" : "idle") : "error" });
    },
  };
}
