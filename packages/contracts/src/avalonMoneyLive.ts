import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonListsResult, AvalonMoneySummary, AvalonReceiptsResult } from "./avalonFinance.ts";
import { AvalonListId } from "./avalonMoney.ts";
import { AvalonCash, AvalonMoneyBudgets, AvalonOutlook } from "./avalonMoneyAnswers.ts";
import { AvalonGoalsResult } from "./avalonPulse.ts";

/**
 * `avalon.money.subscribe`: Money's figures for the owner level, kept current on the host. Each part
 * is the read of the same name (`avalon.work.money` without its rows, `avalon.work.cash`, …), built again
 * when something that can move it changes and sent only when it differs from what was sent.
 */
export const AVALON_MONEY_PARTS = [
  "summary",
  "cash",
  "outlook",
  "budgets",
  "receipts",
  "goals",
  "lists",
] as const;
export const AvalonMoneyPart = Schema.Literals(AVALON_MONEY_PARTS);
export type AvalonMoneyPart = typeof AvalonMoneyPart.Type;

export const AvalonMoneySubscribeInput = Schema.Struct({
  orgId: AvalonOrgId,
  parts: Schema.Array(AvalonMoneyPart).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AVALON_MONEY_PARTS.length),
  ),
  /** The `hash` of the parts held from an earlier session; unchanged, the stream starts `current`. */
  held: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});
export type AvalonMoneySubscribeInput = typeof AvalonMoneySubscribeInput.Type;

/** The parts asked for, as their reads answer; `summary` with `upcoming` empty. */
export const AvalonMoneyLive = Schema.Struct({
  summary: Schema.optional(AvalonMoneySummary),
  cash: Schema.optional(AvalonCash),
  outlook: Schema.optional(AvalonOutlook),
  budgets: Schema.optional(AvalonMoneyBudgets),
  receipts: Schema.optional(AvalonReceiptsResult),
  goals: Schema.optional(AvalonGoalsResult),
  /** The lists' definitions with their open counts, archived ones left out (`avalon.work.lists`). */
  lists: Schema.optional(AvalonListsResult),
});
export type AvalonMoneyLive = typeof AvalonMoneyLive.Type;

/** The summary's fields that moved; a task moves only `upcomingTotal`. */
export const AvalonMoneySummaryChange = AvalonMoneySummary.mapFields(
  Struct.map(Schema.optionalKey),
);
export type AvalonMoneySummaryChange = typeof AvalonMoneySummaryChange.Type;

export const AvalonMoneyEvent = Schema.Union([
  Schema.TaggedStruct("snapshot", { live: AvalonMoneyLive, hash: Schema.String }),
  Schema.TaggedStruct("current", { hash: Schema.String }),
  Schema.TaggedStruct("changed", {
    summary: Schema.optional(AvalonMoneySummaryChange),
    cash: Schema.optional(AvalonCash),
    outlook: Schema.optional(AvalonOutlook),
    budgets: Schema.optional(AvalonMoneyBudgets),
    receipts: Schema.optional(AvalonReceiptsResult),
    goals: Schema.optional(AvalonGoalsResult),
    lists: Schema.optional(AvalonListsResult),
    /** Lists whose open count alone moved: a task opened or closed moves Work's. */
    listsOpen: Schema.optional(
      Schema.Array(Schema.Struct({ list: AvalonListId, open: NonNegativeInt })).check(
        Schema.isMaxLength(200),
      ),
    ),
    hash: Schema.String,
  }),
]);
export type AvalonMoneyEvent = typeof AvalonMoneyEvent.Type;
export type AvalonMoneyChange = Extract<AvalonMoneyEvent, { readonly _tag: "changed" }>;

/** `held` with a `changed` applied: the summary's moved fields over it, other parts whole. */
export function avalonMoneyApply(
  held: AvalonMoneyLive,
  change: AvalonMoneyChange,
): AvalonMoneyLive {
  const { _tag, hash: _hash, summary, listsOpen, ...whole } = change;
  const open = new Map((listsOpen ?? []).map((one) => [one.list, one.open]));
  return {
    ...held,
    ...whole,
    ...(summary === undefined || held.summary === undefined
      ? {}
      : { summary: { ...held.summary, ...summary } }),
    ...(open.size === 0 || held.lists === undefined || whole.lists !== undefined
      ? {}
      : {
          lists: {
            ...held.lists,
            lists: held.lists.lists.map((def) =>
              open.has(def.list) ? { ...def, open: open.get(def.list)! } : def,
            ),
          },
        }),
  };
}

/**
 * A part as two builds are compared: without when it was read, and goals without their pace
 * (`expected`), which moves with the clock. Sent, a part carries both as of its build.
 */
export function avalonMoneySettled(part: AvalonMoneyPart, value: unknown): unknown {
  if (value === undefined) return undefined;
  const { asOf: _asOf, ...rest } = value as { readonly asOf?: unknown };
  if (part !== "goals") return rest;
  const { goals } = value as AvalonGoalsResult;
  return { ...rest, goals: goals.map(({ expected: _expected, ...goal }) => goal) };
}

/** What changed after rebuilding some parts; a replacement when a merge would retain a field. */
export function avalonMoneyDiff(
  before: AvalonMoneyLive,
  after: AvalonMoneyLive,
): Omit<AvalonMoneyChange, "_tag" | "hash"> | { readonly replacement: AvalonMoneyLive } | null {
  const { summary } = after;
  const held = before.summary as Record<string, unknown> | undefined;
  if (
    summary !== undefined &&
    held !== undefined &&
    Object.keys(held).some(
      (field) =>
        held[field] !== undefined && summary[field as keyof AvalonMoneySummary] === undefined,
    )
  ) {
    // Installed clients merge summary patches; only a snapshot removes an omitted field.
    return { replacement: { ...before, ...after } };
  }

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: Record<string, unknown> = {};
  for (const part of AVALON_MONEY_PARTS) {
    if (part === "summary" || part === "lists") continue;
    const next = after[part];
    if (
      next !== undefined &&
      !same(avalonMoneySettled(part, before[part]), avalonMoneySettled(part, next))
    )
      out[part] = next;
  }
  const lists = listsChange(before.lists, after.lists);
  if (lists !== null) Object.assign(out, lists);
  if (summary !== undefined) {
    const moved = Object.entries(summary).filter(
      ([field, value]) => field !== "asOf" && !same(held?.[field], value),
    );
    if (moved.length > 0)
      out.summary = {
        asOf: summary.asOf,
        ...Object.fromEntries(moved),
      } as AvalonMoneySummaryChange;
  }
  return Object.keys(out).length === 0 ? null : (out as Omit<AvalonMoneyChange, "_tag" | "hash">);
}

/** The lists whole, or only the open counts that moved when nothing else did; null when neither. */
function listsChange(
  before: AvalonListsResult | undefined,
  after: AvalonListsResult | undefined,
): Pick<AvalonMoneyChange, "lists" | "listsOpen"> | null {
  if (after === undefined) return null;
  const shape = (result: AvalonListsResult | undefined) =>
    JSON.stringify(result?.lists.map(({ open: _open, ...def }) => def));
  if (before === undefined || shape(before) !== shape(after)) return { lists: after };
  const moved = after.lists.flatMap((def, index) =>
    def.open === before.lists[index]!.open ? [] : [{ list: def.list, open: def.open }],
  );
  return moved.length === 0 ? null : { listsOpen: moved };
}

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonMoneyLiveRpcs = [
  Rpc.make("avalon.money.subscribe", {
    payload: AvalonMoneySubscribeInput,
    success: AvalonMoneyEvent,
    error,
    stream: true,
  }),
] as const;

export const AVALON_MONEY_LIVE_RPC_SCOPES = {
  "avalon.money.subscribe": AuthAvalonChatScope,
} as const;
