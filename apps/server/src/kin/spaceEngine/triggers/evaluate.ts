import {
  formatKinMoney,
  type KinEngineTriggerAction,
  type KinEngineTriggerPeriod,
  type KinEngineTriggerWhen,
} from "@t3tools/contracts";

import { addDate, allReads, cx, empty, nextMonth, run, type Rec } from "../engine.ts";
import { walk, type C, type Node } from "../lang.ts";
import { kindWords, labelOf, readable } from "../service/words.ts";
import type { Raw, RawRow } from "../types.ts";

/** Date bounds matching SpaceEngine's page periods (`from` inclusive, `before` exclusive). */
export const periodRange = (
  today: string,
  period: KinEngineTriggerPeriod | undefined,
): { readonly from?: string; readonly before?: string } => {
  if (period === undefined) return {};
  switch (period) {
    case "today":
      return { from: today, before: addDate(today, 1, "days") ?? today };
    case "this_month":
      return { from: `${today.slice(0, 7)}-01`, before: `${nextMonth(today.slice(0, 7))}-01` };
    case "last_month": {
      const [year, month] = today.split("-").map(Number) as [number, number];
      const last = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
      return { from: `${last}-01`, before: `${today.slice(0, 7)}-01` };
    }
    case "this_year":
      return {
        from: `${today.slice(0, 4)}-01-01`,
        before: `${Number(today.slice(0, 4)) + 1}-01-01`,
      };
  }
};

/** Full compiled figure key ("space__figure") from either "space.figure" or "figure". */
export const figureKeyOf = (space: string, figure: string) =>
  figure.includes(".") ? figure.replace(".", "__") : `${space}__${figure}`;

/** Display form of a figure ("space.figure"). */
export const figureLabelOf = (space: string, figure: string) =>
  figure.includes(".") ? figure : `${space}.${figure}`;

/** Extracts the numeric value of a figure for threshold comparison; undefined when unreadable. */
export const figureNumber = (
  value: Raw,
  currency: string | undefined,
  home: string,
): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const bag = value as Readonly<Record<string, number>>;
    const code = currency ?? home;
    const held = bag[code];
    return typeof held === "number" && Number.isFinite(held) ? held : 0;
  }
  return undefined;
};

export const isCrossed = (side: "above" | "below", value: number, threshold: number) =>
  side === "above" ? value > threshold : value < threshold;

const plainRecord = (id: string, kind: string, stage: string): Rec => ({
  id,
  kind,
  stage,
  rev: 1,
  cur: "",
  f: {},
  by: "",
  at: "2000-01-01T00:00",
  changed: "2000-01-01T00:00",
  since: "2000-01-01T00:00",
});

/** True only when `node` can be evaluated strictly from the cells the viewer was already given. */
const knownFrom = (c: C, row: RawRow, node: Node): boolean => {
  let known = true;
  walk(node, (one) => {
    if (one.op === "agg" || one.op === "via" || one.op === "fact") known = false;
    if (one.op === "stage" && row.stage === null) known = false;
    if (one.op === "field" && row.cells[one.name] === undefined) known = false;
    if (one.op === "value" && row.cells[one.name] === undefined)
      known &&= knownFrom(c, row, c.kinds[one.kind]!.values[one.name]!.node);
  });
  return known;
};

const answering = (c: C, row: RawRow, me: string, now: string) => {
  const plain = (value: Raw | undefined) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.values(value).reduce((sum, minor) => sum + minor, 0)
      : value;
  const cells = Object.fromEntries(
    Object.entries(row.cells).map(([name, value]) => [name, plain(value)]),
  );
  const record: Rec = {
    ...plainRecord(row.id, row.kind, row.stage ?? ""),
    cur: row.currency ?? "",
    f: cells,
  };
  const at = cx(c, { ...empty(c, now.slice(0, 10)), now }, me);
  const worked: Array<Raw> = [];
  for (const value of Object.values(c.kinds[row.kind]!.values)) {
    const cell = cells[value.name];
    if (cell !== undefined) worked[value.i] = cell;
  }
  at.memo.set(record, worked);
  return (node: Node) => (knownFrom(c, row, node) ? run(at, node, record) : undefined);
};

export type LateHit = { readonly wait: string; readonly due: string };

/**
 * Waits on `row` whose due date/time has passed and whose record is not done, evaluated strictly
 * over the cells `row` already exposes to the viewer.
 */
export const lateWaitsForRow = (
  c: C,
  row: RawRow,
  me: string,
  now: string,
  onlyWait?: string,
): ReadonlyArray<LateHit> => {
  const kind = c.kinds[row.kind];
  if (kind === undefined || kind.waits.length === 0) return [];
  const answer = answering(c, row, me, now);
  if (kind.done !== undefined) {
    const done = answer(kind.done);
    if (done === undefined || done === true) return [];
  }
  const hits: Array<LateHit> = [];
  for (const wait of kind.waits) {
    if (onlyWait !== undefined && wait.name !== onlyWait) continue;
    if (wait.until === undefined) continue;
    if (wait.while !== undefined && answer(wait.while) !== true) continue;
    const due = answer(wait.until);
    if (typeof due === "string" && due.length > 0 && due < now.slice(0, due.length)) {
      hits.push({ wait: wait.name, due });
    }
  }
  return hits;
};

export const formatFigureValue = (
  c: C,
  key: string,
  value: number,
  currency: string | undefined,
  home: string,
) => {
  const ty = c.figures[key]?.node.ty;
  if (ty?.t === "money") return formatKinMoney(value, currency ?? home);
  if (ty?.t === "num" && ty.unit !== undefined) return `${value} ${ty.unit}`;
  return String(value);
};

export const stageWord = (c: C, kindName: string, stage: string) => {
  const held = c.kinds[kindName];
  const def = held?.d.stages?.[stage] as { words?: unknown } | undefined;
  return labelOf(stage, def);
};

export const kindOneWord = (c: C, kindName: string) => {
  const held = c.kinds[kindName];
  return held === undefined ? readable(kindName) : kindWords(kindName, held.d as never).one;
};

export const defaultTriggerName = (
  c: C,
  space: string,
  when: KinEngineTriggerWhen,
  actionDef: KinEngineTriggerAction,
  targetLabel: string,
  home: string,
) => {
  const action = actionDef._tag === "agent_turn" ? `Ask ${targetLabel}` : `Tell ${targetLabel}`;
  switch (when._tag) {
    case "added":
      return `${action} when a ${kindOneWord(c, when.kind).toLowerCase()} is added`;
    case "stage":
      return `${action} when a ${kindOneWord(c, when.kind).toLowerCase()} reaches ${stageWord(c, when.kind, when.stage)}`;
    case "late":
      return `${action} when a ${kindOneWord(c, when.kind).toLowerCase()} becomes late`;
    case "figure": {
      const key = figureKeyOf(space, when.figure);
      const limit = formatFigureValue(c, key, when.threshold, when.currency, home);
      const dir = when.side === "above" ? "goes above" : "drops below";
      return `${action} when ${readable(when.figure.split(".").at(-1) ?? when.figure)} ${dir} ${limit}`;
    }
  }
};

export type FireContext =
  | {
      readonly kind: "record";
      readonly spaceName: string;
      readonly kindLabel: string;
      readonly recordId: string;
      readonly title: string;
      readonly stage?: string | undefined;
      readonly due?: string | undefined;
      readonly fields: Readonly<Record<string, string>>;
      readonly headline: string;
    }
  | {
      readonly kind: "figure";
      readonly spaceName: string;
      readonly figure: string;
      readonly valueText: string;
      readonly thresholdText: string;
      readonly side: "above" | "below";
      readonly headline: string;
    };

export const formatNoticeBody = (ctx: FireContext, note?: string) => {
  const lines = [ctx.headline];
  if (note !== undefined && note.trim().length > 0) lines.push(note.trim());
  return lines.join("\n");
};

export const formatAgentPrompt = (triggerName: string, ctx: FireContext, instruction: string) => {
  const lines = [`Space trigger "${triggerName}" fired.`, ctx.headline];
  if (ctx.kind === "record") {
    lines.push(`Record: ${ctx.title} (${ctx.recordId})`);
    if (ctx.stage !== undefined) lines.push(`Stage: ${ctx.stage}`);
    if (ctx.due !== undefined) lines.push(`Due: ${ctx.due}`);
    const entries = Object.entries(ctx.fields).slice(0, 12);
    if (entries.length > 0) {
      lines.push("Details:");
      for (const [k, v] of entries) lines.push(`- ${k}: ${v}`);
    }
  } else {
    lines.push(`Figure: ${ctx.figure} is now ${ctx.valueText} (${ctx.side} ${ctx.thresholdText}).`);
  }
  lines.push(`Instruction: ${instruction}`);
  return lines.join("\n").slice(0, 1950);
};

/** Checks that a kind's `waits` formula doesn't require fields completely unavailable to `late`. */
export const kindHasLateWait = (c: C, kindName: string, waitName?: string) => {
  const kind = c.kinds[kindName];
  if (kind === undefined) return false;
  const waits =
    waitName === undefined ? kind.waits : kind.waits.filter((wait) => wait.name === waitName);
  return waits.some(
    (wait) => wait.until !== undefined && allReads(c, wait.until, kindName).length >= 0,
  );
};
