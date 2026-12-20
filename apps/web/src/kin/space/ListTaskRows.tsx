import { kinSpaceParentField } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  KIN_SPACE_MOVE_TITLE,
  kinSpaceMoveGroups,
  kinSpaceMoveOrder,
  kinSpaceMoveRank,
  type KinSpaceMoveRank,
} from "@t3tools/client-runtime/kin/kinSpaceTaskMove";
import { kinLateWords } from "@t3tools/client-runtime/kin/kinTaskRecord";
import { KIN_TASKS, KIN_TASK_FILTER } from "@t3tools/client-runtime/kin/kinTasksList";
import { kinWorkDueDays } from "@t3tools/client-runtime/kin/kinWork";
import {
  kinSpaceIsBuiltin,
  KinRecordState,
  type KinRecord,
  type KinSpaceField,
  type KinSpaceRow,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { KinInitials } from "../KinAvatar";
import { KIN_TASK_LEAD_TONE, KIN_TASK_ROW_OPEN, KinTaskTick } from "../KinTaskRowParts";
import { KinWorkPrivateMark } from "../KinWorkParts";
import { toastKinDone, toastKinUndo } from "../kinUndoToast";
import { UNDO_FOR } from "./kit";
import { fieldOf, GroupBand, GroupLabel, nameColumn, nameOf, type Drawn } from "./listParts";
import { SPACE_HAIRLINE, SpaceSurface } from "./surfaces";
import { ChoiceValue } from "./values";

const isRecordState = Schema.is(KinRecordState);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The fields that make a list's records tasks: a record state, and who has it, when, for whom. */
export interface TaskShape {
  readonly state: KinSpaceField;
  readonly owner: KinSpaceField | undefined;
  readonly due: KinSpaceField | undefined;
  /** A link to the client it is for, where the list has one. */
  readonly party: KinSpaceField | undefined;
  /** The one choice of the list's own drawn on the right, such as a proof's stage. */
  readonly chip: KinSpaceField | undefined;
}

/**
 * Work, and a list of the team's own whose states are a task's, draws as Tasks does. Deals,
 * clients, projects and invoices keep their own rows: their state means something else.
 */
export function taskShape(drawn: Drawn): TaskShape | null {
  if (drawn.list !== "work" && kinSpaceIsBuiltin(drawn.list)) return null;
  if (
    drawn.kit.view.opened?.some(
      (one) => one.list === drawn.list && (one.actions?.length ?? 0) > 0,
    ) === true
  )
    return null;
  if (drawn.groups.some((group) => group.rows.some((row) => row.can.states !== undefined)))
    return null;
  const state = fieldOf(drawn, "state");
  const options = state?.options ?? [];
  if (state?.kind !== "choice" || options.length === 0) return null;
  if (!options.every((option) => isRecordState(option.id))) return null;
  const owner = fieldOf(drawn, "owner");
  const due = fieldOf(drawn, "due");
  const chip = drawn.block.columns
    .filter((name) => name !== nameColumn(drawn))
    .map((name) => fieldOf(drawn, name))
    .find((field) => field?.kind === "choice" && field.name !== "state");
  const parent = kinSpaceParentField(drawn.kit, drawn.block, drawn.fields);
  return {
    state,
    owner: owner?.kind === "person" ? owner : undefined,
    due: due?.kind === "date" ? due : undefined,
    party: drawn.fields.find(
      (field) => field.kind === "link" && field.to === "clients" && field.name !== parent,
    ),
    chip,
  };
}

type Move = "needsYou" | "waiting" | "rest" | "closed";
const MOVE_ORDER: ReadonlyArray<Move> = ["needsYou", "waiting", "rest", "closed"];
const MOVE_LABEL: Record<Move, string> = { ...KIN_TASKS.groups, closed: KIN_TASK_FILTER.done };

const closed = (state: KinRecordState) => state === "done" || state === "dropped";

interface TaskFacts {
  readonly state: KinRecordState;
  readonly mine: boolean;
  /** As Tasks says it: "Late", "3 days late"; null when it isn't. */
  readonly late: string | null;
  readonly today: boolean;
  readonly rank: KinSpaceMoveRank;
}

/**
 * Whose move a Space task is, from what its row carries. A row has no cards, asks or waiting-on,
 * so this is Tasks' move (`kinWorkMove`) for a task its holder alone answers for.
 */
const moveOf = (facts: TaskFacts): Move =>
  closed(facts.state)
    ? "closed"
    : !facts.mine
      ? "rest"
      : facts.state === "waiting" && facts.late === null
        ? "waiting"
        : "needsYou";

/**
 * Records that are tasks, as Tasks draws them: the circle that marks one done or reopens it, the
 * title, who has it with one coloured word (late, due today, working), and its own choice on the
 * right. Ungrouped, they fall under whose move it is; a lone heading is never drawn.
 */
export function ListTaskRows(
  props: Drawn & { readonly shape: TaskShape; readonly summaryLeads?: boolean },
) {
  const { block, kit, shape } = props;
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());
  const compact = kit.listTools !== undefined;
  const keepOrder = block.source.sort !== undefined;
  const zones = { zone: kit.view.zone ?? null };
  const now = new Date(kit.now);
  const factsByKey = new Map<string, TaskFacts>();
  for (const group of props.groups) {
    for (const row of group.rows) {
      const raw = row.values[shape.state.name];
      const state = isRecordState(raw) ? raw : "open";
      const due = row.values[shape.due?.name ?? ""];
      const dueRaw = typeof due === "string" ? due : null;
      const dueAt = dueRaw === null ? Number.NaN : Date.parse(dueRaw);
      const dueMs = Number.isNaN(dueAt) ? null : dueAt;
      // Days from now the way Tasks counts them, so a row here and in Tasks agree.
      const dated =
        dueRaw !== null && !closed(state)
          ? { dueAt: dueRaw as NonNullable<KinRecord["dueAt"]>, dueAllDay: DATE_ONLY.test(dueRaw) }
          : null;
      const days = dated === null ? null : kinWorkDueDays(dated, zones, now);
      const mine = row.values[shape.owner?.name ?? ""] === kit.view.me;
      factsByKey.set(row.key, {
        state,
        mine,
        late: dated !== null && days !== null && days < 0 ? kinLateWords(dated, zones, now) : null,
        today: days === 0,
        rank: kinSpaceMoveRank({ state, mine, days, dueMs }),
      });
    }
  }
  const factsOf = (row: KinSpaceRow) => factsByKey.get(row.key)!;

  const allRows = props.groups.flatMap((group) => group.rows);
  const groups =
    block.groupBy !== undefined
      ? props.groups.map((group) => ({
          key: group.value ?? "",
          label: <GroupLabel drawn={props} value={group.value} />,
          count: props.groupCount?.(group.value) ?? group.rows.length,
          rows: group.rows,
        }))
      : compact
        ? kinSpaceMoveGroups(allRows, (row) => factsOf(row).rank, keepOrder).map(
            ({ move, rows }) => ({
              key: move,
              label: (
                <span className="font-semibold text-foreground">{KIN_SPACE_MOVE_TITLE[move]}</span>
              ),
              // Only the loaded rows are sorted here; a count before the last page would undercount.
              count: props.complete === true ? rows.length : null,
              rows,
            }),
          )
        : MOVE_ORDER.map((move) => {
            const placed = allRows.filter((row) => moveOf(factsOf(row)) === move);
            const rows = keepOrder
              ? placed
              : [...placed].sort((a, b) => kinSpaceMoveOrder(factsOf(a).rank, factsOf(b).rank));
            return {
              key: move,
              label: <span className="font-semibold text-foreground">{MOVE_LABEL[move]}</span>,
              // Only the loaded rows are sorted here; a count before the last page would undercount.
              count: props.complete === true ? rows.length : null,
              rows,
            };
          });
  const shown = groups.filter((group) => group.rows.length > 0);
  const banded = props.everyBand === true || (shown.length > 1 && props.summaryLeads !== true);

  const tick = async (row: KinSpaceRow, to: "done" | "open") => {
    const was = row.values[shape.state.name] ?? null;
    setSaving((prev) => new Set(prev).add(row.key));
    const out = await kit.send.change({
      _tag: "edit",
      list: props.list,
      key: row.key,
      rev: row.rev,
      values: { [shape.state.name]: to },
    });
    setSaving((prev) => {
      const next = new Set(prev);
      next.delete(row.key);
      return next;
    });
    if (!out.ok) {
      toastKinDone("", out.problem);
      return;
    }
    toastKinUndo({
      title: to === "done" ? TICKED : kit.m(KIN_SPACE_COPY.reopened),
      timeout: UNDO_FOR,
      undone: kit.m(KIN_SPACE_COPY.restored),
      undo: async () => {
        const back = await kit.send.change({
          _tag: "edit",
          list: props.list,
          key: row.key,
          rev: out.value.rev,
          values: { [shape.state.name]: was },
        });
        return back.ok ? null : back.problem;
      },
    });
  };

  const renderRow = (row: KinSpaceRow) => (
    <li key={row.key}>
      <TaskRow
        drawn={props}
        row={row}
        facts={factsOf(row)}
        saving={saving.has(row.key)}
        onTick={
          shape.state.writes &&
          row.can.states === undefined &&
          row.can.edit &&
          (shape.state.options ?? []).some((one) => one.id === "done") &&
          (shape.state.options ?? []).some((one) => one.id === "open")
            ? (to) => void tick(row, to)
            : null
        }
      />
    </li>
  );

  return (
    <SpaceSurface className="overflow-hidden">
      {!banded ? (
        <ul className={cn("flex flex-col divide-y px-2", SPACE_HAIRLINE)}>
          {shown.flatMap((group) => group.rows).map(renderRow)}
        </ul>
      ) : (
        shown.map((group) => (
          <div key={group.key} className={cn("border-t first:border-t-0", SPACE_HAIRLINE)}>
            <GroupBand label={group.label} count={group.count} sum={null} />
            <ul className={cn("flex flex-col divide-y px-2", SPACE_HAIRLINE)}>
              {group.rows.map(renderRow)}
            </ul>
          </div>
        ))
      )}
    </SpaceSurface>
  );
}

/** Tasks' own words for a tick (`kinWorkNoticeText`). */
const TICKED = "Marked done.";

function TaskRow(props: {
  readonly drawn: Drawn & { readonly shape: TaskShape };
  readonly row: KinSpaceRow;
  readonly facts: TaskFacts;
  readonly saving: boolean;
  readonly onTick: ((to: "done" | "open") => void) | null;
}) {
  const { drawn, row, facts } = props;
  const { kit, shape } = drawn;
  const title = nameOf(drawn, row);
  const text = (field: KinSpaceField | undefined) =>
    field === undefined ? null : kit.text(field, row.values[field.name]);
  // A column chosen ahead of the title leads the line under it, unless the row says it already.
  const firstChosen = drawn.block.columns[0];
  const first =
    firstChosen === undefined ||
    firstChosen === nameColumn(drawn) ||
    firstChosen === drawn.block.groupBy ||
    [shape.state, shape.owner, shape.due, shape.party, shape.chip].some(
      (field) => field?.name === firstChosen,
    )
      ? null
      : text(fieldOf(drawn, firstChosen));
  const ownerValue = row.values[shape.owner?.name ?? ""];
  const holder = text(shape.owner);
  const dueText = text(shape.due);
  const working =
    !closed(facts.state) &&
    facts.state === "doing" &&
    typeof ownerValue === "string" &&
    ownerValue.startsWith("agent:");
  const lead =
    facts.late !== null
      ? { text: facts.late, tone: "late" as const }
      : facts.today
        ? { text: KIN_TASKS.dueToday, tone: "soon" as const }
        : working
          ? { text: KIN_TASKS.working, tone: "working" as const }
          : null;
  const rest = [
    first,
    closed(facts.state) || (row.can.states && drawn.block.groupBy !== "state")
      ? text(shape.state)
      : null,
    facts.today || closed(facts.state) || (drawn.everyBand && !facts.late)
      ? null
      : dueText === null
        ? null
        : `Due ${dueText}`,
    shape.party === undefined || shape.party.name === drawn.block.groupBy
      ? null
      : text(shape.party),
  ].filter((part) => part !== null && part !== "");
  const chipValue = shape.chip === undefined ? undefined : row.values[shape.chip.name];
  const chipText = text(shape.chip);
  const open = drawn.opener(row);
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            "line-clamp-2 min-w-0 text-sm",
            closed(facts.state) ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {title}
        </span>
        {row.sensitive === true ? <KinWorkPrivateMark /> : null}
      </span>
      {/* Who has it never gives way: the rest of the line cuts off before it does. */}
      {holder === null && lead === null && rest.length === 0 ? null : (
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground max-sm:flex-wrap">
          {holder === null || typeof ownerValue !== "string" ? null : (
            <>
              <span aria-hidden className="shrink-0">
                <KinInitials seed={ownerValue} name={holder} size={16} />
              </span>
              <span className="max-w-[60%] shrink-0 truncate text-foreground/80">{holder}</span>
            </>
          )}
          {lead === null && rest.length === 0 ? null : (
            <span className="min-w-0 max-sm:basis-full max-sm:text-pretty sm:truncate">
              {holder === null ? null : (
                <span aria-hidden className="max-sm:hidden">
                  ·{" "}
                </span>
              )}
              {lead === null ? null : (
                <span className={cn("font-medium", KIN_TASK_LEAD_TONE[lead.tone])}>
                  {lead.text}
                </span>
              )}
              {lead !== null && rest.length > 0 ? " · " : null}
              {rest.join(" · ")}
            </span>
          )}
        </span>
      )}
    </>
  );
  return (
    <div className="flex items-start gap-1 py-0.5" aria-busy={props.saving}>
      <KinTaskTick
        state={facts.state}
        tick={props.onTick === null ? null : closed(facts.state) ? "reopen" : "done"}
        title={title}
        saving={props.saving}
        onTick={(to) => props.onTick?.(to)}
      />
      <div className="flex min-w-0 flex-1 flex-col pb-0.5">
        {open === undefined ? (
          <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1.5">{body}</div>
        ) : (
          <button
            type="button"
            data-kin-row={row.key}
            aria-current={kit.openKey === row.key ? true : undefined}
            onClick={open}
            className={KIN_TASK_ROW_OPEN}
          >
            {body}
          </button>
        )}
      </div>
      {shape.chip === undefined || typeof chipValue !== "string" || chipText === null ? null : (
        <span className="flex shrink-0 items-center self-center pe-2">
          <ChoiceValue field={shape.chip} id={chipValue} name={chipText} />
        </span>
      )}
    </div>
  );
}
