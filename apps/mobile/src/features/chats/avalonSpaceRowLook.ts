import { avalonSpaceCell } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { avalonSpaceRowColumns } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  avalonSpaceMoveRank,
  type AvalonSpaceMove,
} from "@t3tools/client-runtime/avalon/avalonSpaceTaskMove";
import type { AvalonAvatarView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AVALON_TASK_FILTER,
  AVALON_TASKS,
  type AvalonTaskLine,
} from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  avalonWorkAvatar,
  type AvalonWorkRowView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  avalonSpaceDayIn,
  avalonSpaceIsBuiltin,
  avalonSpaceValueKey,
  AvalonRecordState,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceListBlock,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
  type AvalonSpaceWhere,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { avalonSpaceOwnerOf } from "./state/avalonSpaceKit";

const isRecordState = Schema.is(AvalonRecordState);

export interface AvalonSpaceRowContext {
  readonly list: AvalonSpaceList;
  readonly block: Pick<AvalonSpaceListBlock, "columns" | "total" | "groupBy">;
  readonly fields: ReadonlyMap<string, AvalonSpaceField>;
  readonly text: (
    field: AvalonSpaceField | undefined,
    value: AvalonSpaceValue | undefined,
  ) => string | null;
  readonly me: string;
  readonly now: number;
  readonly zone: string | undefined;
  /** The field the rows are grouped by, which no row repeats. */
  readonly groupedBy: string | undefined;
  readonly parentField?: string | undefined;
  /** True when the list has governed actions (e.g. Purchase Orders): rows never draw task circles. */
  readonly governed?: boolean | undefined;
}

/** One Space row as the phone draws it: Tasks' row for anything with a status, a plain one otherwise. */
export interface AvalonSpaceRowLook {
  readonly row: AvalonWorkRowView;
  readonly line: AvalonTaskLine;
  readonly avatar: AvalonAvatarView | null;
  /** Whether the list's records have a status, so the Tasks row draws them. */
  readonly stated: boolean;
  /** The Space's own fields, beside the title on the right. */
  readonly aside: ReadonlyArray<string>;
  readonly amount: string | null;
  readonly move: AvalonSpaceMove;
  readonly late: boolean;
  readonly dueMs: number | null;
}

const OWN = "xSpace";

/** A Space's own fields this block shows on the right: its columns', else its choices. */
export function avalonSpaceAsideFields(
  block: Pick<AvalonSpaceListBlock, "columns">,
  fields: ReadonlyArray<AvalonSpaceField>,
): ReadonlyArray<string> {
  const named = block.columns.filter((name) => name.startsWith(OWN));
  if (named.length) return named.slice(0, 2);
  const choice = block.columns.find(
    (name) =>
      name !== "state" && fields.some((field) => field.name === name && field.kind === "choice"),
  );
  if (choice) return [choice];
  return fields
    .filter((field) => field.name.startsWith(OWN) && field.kind === "choice")
    .map((field) => field.name)
    .slice(0, 1);
}

/** The amount column: the block's total, else its last money column. */
export function avalonSpaceAmountField(
  block: Pick<AvalonSpaceListBlock, "columns" | "total">,
  fields: ReadonlyMap<string, AvalonSpaceField>,
): string | undefined {
  return (
    block.total ??
    avalonSpaceRowColumns(block, [...fields.values()]).rest.findLast((name) => {
      const kind = fields.get(name)?.kind;
      return kind === "money";
    })
  );
}

/** Whether a tap on the row's circle may finish or reopen it through the Space. */
const ticks = (list: AvalonSpaceList, state: AvalonSpaceField | undefined) =>
  (list === "work" || !avalonSpaceIsBuiltin(list)) &&
  state?.writes === true &&
  state.options?.some((one) => one.id === "done") === true &&
  state.options.some((one) => one.id === "open");

export function avalonSpaceRowLook(
  row: AvalonSpaceRow,
  context: AvalonSpaceRowContext,
): AvalonSpaceRowLook {
  const { fields, text, block } = context;
  const cell = (name: string) => avalonSpaceCell(name, fields.get(name), row, text);
  const columns = avalonSpaceRowColumns(block, [...fields.values()]);
  const stateField = fields.get("state");
  const raw = stateField?.kind === "choice" ? avalonSpaceValueKey(row.values.state) : null;
  const state = raw === null ? "open" : isRecordState(raw) ? raw : "open";
  const closed = raw === "done" || raw === "dropped";
  const ownerRaw = avalonSpaceValueKey(row.values.owner);
  const owner = avalonSpaceOwnerOf(ownerRaw);
  const holder = ownerRaw === null ? null : cell("owner");
  const dueField = fields.get("due")?.kind === "date" ? fields.get("due") : undefined;
  const dueRaw = dueField === undefined ? null : avalonSpaceValueKey(row.values.due);
  const dueAt = dueRaw === null ? Number.NaN : Date.parse(dueRaw);
  const dueMs = Number.isNaN(dueAt) ? null : dueAt;
  const dayIn = avalonSpaceDayIn(context.zone);
  const days = dueMs === null ? null : dayIn(dueMs) - dayIn(context.now);
  const late = !closed && days !== null && days < 0;
  const today = !closed && days === 0;
  const working = !closed && raw === "doing";
  const lead = late
    ? { text: AVALON_TASK_FILTER.late, tone: "late" as const }
    : working && context.groupedBy !== "state"
      ? {
          text: stateField?.options?.find((one) => one.id === raw)?.name ?? AVALON_TASKS.working,
          tone: "working" as const,
        }
      : today
        ? { text: AVALON_TASKS.dueToday, tone: "soon" as const }
        : null;
  const dueText =
    dueField === undefined || today || closed || context.groupedBy === "due"
      ? null
      : cell("due") && `Due ${cell("due")}`;
  const amountField = avalonSpaceAmountField(block, fields);
  const aside = avalonSpaceAsideFields(block, [...fields.values()]).filter(
    (name) => name !== context.groupedBy,
  );
  const said = new Set([
    "title",
    "owner",
    "state",
    "due",
    amountField,
    context.groupedBy,
    context.parentField,
    ...aside,
  ]);
  const waiting =
    raw === "waiting" && !closed && context.groupedBy !== "state" ? cell("state") : null;
  const client = [...fields.values()].find(
    (field) => field.kind === "link" && field.to === "clients",
  );
  const details = [...(client ? [client.name] : []), ...columns.rest]
    .filter((name) => !said.has(name) && fields.get(name)?.kind !== "number")
    .map(cell)
    .find((one) => !!one);
  const timing = [dueText, waiting].filter(Boolean).join(" · ");
  const rest = timing && details ? timing + "\n" + details : timing || details || "";
  const title = cell(columns.name) ?? cell("title") ?? row.key;
  const taskStateChoices =
    stateField?.kind === "choice" &&
    (stateField.options?.length ?? 0) > 0 &&
    stateField.options!.every((option) => isRecordState(option.id));
  const stated =
    context.list !== "deals" &&
    context.list !== "clients" &&
    taskStateChoices &&
    context.governed !== true &&
    row.can.states === undefined;
  const tick =
    !stated ||
    row.can.states !== undefined ||
    !row.can.edit ||
    owner?._tag === "agent" ||
    !ticks(context.list, stateField)
      ? null
      : closed
        ? "reopen"
        : "done";
  const stateChip =
    !stated && stateField?.kind === "choice" && context.groupedBy !== "state"
      ? cell("state")
      : null;
  const chips = [
    ...(stateChip ? [stateChip] : []),
    ...aside.map(cell).filter((one): one is string => !!one),
  ];
  const amount = amountField === undefined ? null : cell(amountField);
  const parts = [holder, lead?.text ?? null, rest || null].filter((one): one is string => !!one);
  const mine = ownerRaw !== null && ownerRaw === context.me;
  const { move } = avalonSpaceMoveRank({ state: raw, mine, days, dueMs });
  return {
    stated,
    row: {
      key: row.key,
      title,
      state,
      status: cell("state") ?? "",
      owner: holder ?? "",
      ownerAvatar:
        owner === null ? { kind: "person", seed: ownerRaw ?? row.key } : avalonWorkAvatar(owner),
      due: dueText,
      late,
      suggested: false,
      tick,
      working,
      ownerRetired: false,
      about: null,
      holder: holder ?? "",
      detail: rest,
      line: parts.join(" · "),
      accessibilityLabel: [title, ...parts, ...chips, amount].filter(Boolean).join(". "),
      mark: null,
      markText: null,
      steps: null,
      urgent: false,
    },
    line: { holder, audience: null, with: null, lead, rest, urgent: false },
    avatar: owner === null ? null : avalonWorkAvatar(owner),
    aside: chips,
    amount,
    move,
    late,
    dueMs,
  };
}

/**
 * The values a choice filter may offer: those the block's own conditions on that field still let
 * through, so a list of open work never offers Done.
 */
export function avalonSpaceFilterOptions(
  field: AvalonSpaceField,
  where: ReadonlyArray<AvalonSpaceWhere> | undefined,
): ReadonlyArray<{ readonly id: string; readonly name: string }> {
  const own = (where ?? []).filter((one) => one.field === field.name);
  return (field.options ?? []).filter((option) =>
    own.every((one) =>
      one.op === "is"
        ? one.value === option.id
        : one.op === "not"
          ? one.value !== option.id
          : one.op === "in"
            ? Array.isArray(one.value) && one.value.includes(option.id)
            : true,
    ),
  );
}

const LATE: AvalonSpaceWhere = { field: "due", op: "before", value: "today" };
const WEEK: AvalonSpaceWhere = { field: "due", op: "before", value: "today+7" };
export const avalonSpaceSameWhere = (a: AvalonSpaceWhere, b: AvalonSpaceWhere) =>
  a.field === b.field && a.op === b.op && JSON.stringify(a.value) === JSON.stringify(b.value);

/** Filter's choices: each choice field's values the block lets through, and late or due soon. */
export function avalonSpaceFilterChoices(
  fields: ReadonlyArray<AvalonSpaceField>,
  where: ReadonlyArray<AvalonSpaceWhere> | undefined,
) {
  const byId = new Map<string, AvalonSpaceWhere>();
  const menus = fields.flatMap((field, at) => {
    if (field.kind !== "choice") return [];
    const options = avalonSpaceFilterOptions(field, where);
    if (options.length < 2) return [];
    return [
      {
        id: `field:${at}`,
        title: field.label,
        items: options.map((option, index) => {
          const id = `is:${at}:${index}`;
          byId.set(id, { field: field.name, op: "is", value: option.id });
          return { id, title: option.name };
        }),
      },
    ];
  });
  const due = fields.some((field) => field.name === "due" && field.kind === "date");
  const dates = due
    ? [
        { id: "due:late", title: AVALON_TASK_FILTER.late, where: LATE },
        { id: "due:week", title: AVALON_TASK_FILTER.week, where: WEEK },
      ]
    : [];
  for (const one of dates) byId.set(one.id, one.where);
  return { menus, dates, byId };
}
