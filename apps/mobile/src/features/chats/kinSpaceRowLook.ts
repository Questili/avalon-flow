import { kinSpaceCell } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinSpaceRowColumns } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinSpaceMoveRank, type KinSpaceMove } from "@t3tools/client-runtime/kin/kinSpaceTaskMove";
import type { KinAvatarView } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  KIN_TASK_FILTER,
  KIN_TASKS,
  type KinTaskLine,
} from "@t3tools/client-runtime/kin/kinTasksList";
import { kinWorkAvatar, type KinWorkRowView } from "@t3tools/client-runtime/kin/kinWork";
import {
  kinSpaceDayIn,
  kinSpaceIsBuiltin,
  kinSpaceValueKey,
  KinRecordState,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceValue,
  type KinSpaceWhere,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { kinSpaceOwnerOf } from "./state/kinSpaceKit";

const isRecordState = Schema.is(KinRecordState);

export interface KinSpaceRowContext {
  readonly list: KinSpaceList;
  readonly block: Pick<KinSpaceListBlock, "columns" | "total" | "groupBy">;
  readonly fields: ReadonlyMap<string, KinSpaceField>;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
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
export interface KinSpaceRowLook {
  readonly row: KinWorkRowView;
  readonly line: KinTaskLine;
  readonly avatar: KinAvatarView | null;
  /** Whether the list's records have a status, so the Tasks row draws them. */
  readonly stated: boolean;
  /** The Space's own fields, beside the title on the right. */
  readonly aside: ReadonlyArray<string>;
  readonly amount: string | null;
  readonly move: KinSpaceMove;
  readonly late: boolean;
  readonly dueMs: number | null;
}

const OWN = "xSpace";

/** A Space's own fields this block shows on the right: its columns', else its choices. */
export function kinSpaceAsideFields(
  block: Pick<KinSpaceListBlock, "columns">,
  fields: ReadonlyArray<KinSpaceField>,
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
export function kinSpaceAmountField(
  block: Pick<KinSpaceListBlock, "columns" | "total">,
  fields: ReadonlyMap<string, KinSpaceField>,
): string | undefined {
  return (
    block.total ??
    kinSpaceRowColumns(block, [...fields.values()]).rest.findLast((name) => {
      const kind = fields.get(name)?.kind;
      return kind === "money";
    })
  );
}

/** Whether a tap on the row's circle may finish or reopen it through the Space. */
const ticks = (list: KinSpaceList, state: KinSpaceField | undefined) =>
  (list === "work" || !kinSpaceIsBuiltin(list)) &&
  state?.writes === true &&
  state.options?.some((one) => one.id === "done") === true &&
  state.options.some((one) => one.id === "open");

export function kinSpaceRowLook(row: KinSpaceRow, context: KinSpaceRowContext): KinSpaceRowLook {
  const { fields, text, block } = context;
  const cell = (name: string) => kinSpaceCell(name, fields.get(name), row, text);
  const columns = kinSpaceRowColumns(block, [...fields.values()]);
  const stateField = fields.get("state");
  const raw = stateField?.kind === "choice" ? kinSpaceValueKey(row.values.state) : null;
  const state = raw === null ? "open" : isRecordState(raw) ? raw : "open";
  const closed = raw === "done" || raw === "dropped";
  const ownerRaw = kinSpaceValueKey(row.values.owner);
  const owner = kinSpaceOwnerOf(ownerRaw);
  const holder = ownerRaw === null ? null : cell("owner");
  const dueField = fields.get("due")?.kind === "date" ? fields.get("due") : undefined;
  const dueRaw = dueField === undefined ? null : kinSpaceValueKey(row.values.due);
  const dueAt = dueRaw === null ? Number.NaN : Date.parse(dueRaw);
  const dueMs = Number.isNaN(dueAt) ? null : dueAt;
  const dayIn = kinSpaceDayIn(context.zone);
  const days = dueMs === null ? null : dayIn(dueMs) - dayIn(context.now);
  const late = !closed && days !== null && days < 0;
  const today = !closed && days === 0;
  const working = !closed && raw === "doing";
  const lead = late
    ? { text: KIN_TASK_FILTER.late, tone: "late" as const }
    : working && context.groupedBy !== "state"
      ? {
          text: stateField?.options?.find((one) => one.id === raw)?.name ?? KIN_TASKS.working,
          tone: "working" as const,
        }
      : today
        ? { text: KIN_TASKS.dueToday, tone: "soon" as const }
        : null;
  const dueText =
    dueField === undefined || today || closed || context.groupedBy === "due"
      ? null
      : cell("due") && `Due ${cell("due")}`;
  const amountField = kinSpaceAmountField(block, fields);
  const aside = kinSpaceAsideFields(block, [...fields.values()]).filter(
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
  const { move } = kinSpaceMoveRank({ state: raw, mine, days, dueMs });
  return {
    stated,
    row: {
      key: row.key,
      title,
      state,
      status: cell("state") ?? "",
      owner: holder ?? "",
      ownerAvatar:
        owner === null ? { kind: "person", seed: ownerRaw ?? row.key } : kinWorkAvatar(owner),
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
    avatar: owner === null ? null : kinWorkAvatar(owner),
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
export function kinSpaceFilterOptions(
  field: KinSpaceField,
  where: ReadonlyArray<KinSpaceWhere> | undefined,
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

const LATE: KinSpaceWhere = { field: "due", op: "before", value: "today" };
const WEEK: KinSpaceWhere = { field: "due", op: "before", value: "today+7" };
export const kinSpaceSameWhere = (a: KinSpaceWhere, b: KinSpaceWhere) =>
  a.field === b.field && a.op === b.op && JSON.stringify(a.value) === JSON.stringify(b.value);

/** Filter's choices: each choice field's values the block lets through, and late or due soon. */
export function kinSpaceFilterChoices(
  fields: ReadonlyArray<KinSpaceField>,
  where: ReadonlyArray<KinSpaceWhere> | undefined,
) {
  const byId = new Map<string, KinSpaceWhere>();
  const menus = fields.flatMap((field, at) => {
    if (field.kind !== "choice") return [];
    const options = kinSpaceFilterOptions(field, where);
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
        { id: "due:late", title: KIN_TASK_FILTER.late, where: LATE },
        { id: "due:week", title: KIN_TASK_FILTER.week, where: WEEK },
      ]
    : [];
  for (const one of dates) byId.set(one.id, one.where);
  return { menus, dates, byId };
}
