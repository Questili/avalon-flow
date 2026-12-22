import { AVALON_WORK_URGENT, AVALON_WORK_STEPS } from "./avalonWork.ts";
import { AVALON_INVOICES } from "./avalonInvoices.ts";
import type { AvalonSpaceOpenedRecord } from "@t3tools/contracts";
import {
  avalonSpaceAggregate,
  avalonSpaceValueKey,
  AvalonAgentId,
  AvalonPersonId,
  type AvalonSpaceList,
  type AvalonSpaceField,
  type AvalonSpaceView,
  type AvalonSpaceRow,
  type AvalonSpaceBlockSummary,
  type AvalonSpaceSum,
  type AvalonWorkPrincipal,
  type AvalonSpaceValue,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AVALON_SPACE_COPY, avalonSpaceListView } from "./avalonSpace.ts";

const isAgent = Schema.is(AvalonAgentId);
const isPerson = Schema.is(AvalonPersonId);
/** Whose deals a space is narrowed to, as its address keeps it: `person:<id>` or `agent:<id>`. */
export function avalonSpaceOwnerOf(raw: unknown): AvalonWorkPrincipal | null {
  if (typeof raw !== "string") return null;
  const at = raw.indexOf(":");
  if (at < 0) return null;
  const [tag, id] = [raw.slice(0, at), raw.slice(at + 1)];
  if (tag === "person" && isPerson(id)) return { _tag: "person", personId: id };
  if (tag === "agent" && isAgent(id)) return { _tag: "agent", agentId: id };
  return null;
}

export { avalonWorkPrincipalKey as avalonSpaceOwnerParam } from "./avalonWork.ts";

export interface AvalonSpaceDisplay {
  readonly view: AvalonSpaceView;
  readonly text: (
    field: AvalonSpaceField | undefined,
    value: AvalonSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly m: (copy: typeof AVALON_SPACE_COPY.none) => string;
}
export const summaryOf = (
  kit: AvalonSpaceDisplay,
  id: string,
): AvalonSpaceBlockSummary | undefined => kit.view.summaries?.find((one) => one.id === id);

/** Formats server-computed sums as text, matching `sumText` for empty and hidden values. */
export function summarySumText(
  kit: AvalonSpaceDisplay,
  sums: ReadonlyArray<AvalonSpaceSum> | undefined,
  options: {
    readonly count: number;
    readonly unseen?: boolean;
    readonly zeroIn?: string | null;
  },
): string | null {
  if (sums === undefined) return null;
  if (options.count === 0)
    return options.zeroIn === undefined || options.zeroIn === null
      ? null
      : kit.amount(0, options.zeroIn);
  if (options.unseen === true) return null;
  return sums.map((one) => kit.amount(one.amount, one.currency)).join(" + ");
}

/** Whether this reader is sent the list at all. */
export const reads = (kit: AvalonSpaceDisplay, list: AvalonSpaceList) =>
  kit.view.lists.some((one) => one.list === list);

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (
  kit: AvalonSpaceDisplay,
  field: AvalonSpaceField | undefined,
  value: string | null,
) => kit.text(field, value) ?? kit.m(AVALON_SPACE_COPY.none);

/**
 * A sum of rows as text. Values this reader can't see add up to nothing shown, never a 0; a group
 * with no records at all is the block's currency's zero, when the block has one currency.
 */
export function sumText(
  kit: AvalonSpaceDisplay,
  field: string | undefined,
  rows: ReadonlyArray<AvalonSpaceRow>,
  zeroIn?: string | null,
): string | null {
  if (field === undefined) return null;
  if (rows.length === 0)
    return zeroIn === undefined || zeroIn === null ? null : kit.amount(0, zeroIn);
  if (rows.every((row) => avalonSpaceValueKey(row.values[field]) === null)) return null;
  return avalonSpaceAggregate({ op: "sum", field }, rows)
    .map((one) => kit.amount(one.amount, one.currency))
    .join(" + ");
}

export const fieldsOf = (kit: AvalonSpaceDisplay, list: AvalonSpaceList) =>
  avalonSpaceListView(kit.view, list).fields;

/** Context for the opened Space card, without a second detail route. */
export function avalonSpaceRecordText(
  record: AvalonSpaceOpenedRecord,
  amount: AvalonSpaceDisplay["amount"],
  options?: { readonly steps?: boolean },
) {
  const context = [
    record.urgent && AVALON_WORK_URGENT.label,
    record.project,
    record.party,
    record.milestone,
  ]
    .filter(Boolean)
    .join(" · ");
  const steps =
    options?.steps !== false && record.checklist?.length
      ? [
          AVALON_WORK_STEPS.title,
          ...record.checklist.map((step) => (step.done ? "✓ " : "○ ") + step.title),
        ].join("\n")
      : "";
  const payments = [
    record.received &&
      AVALON_INVOICES.received + ": " + amount(record.received.minor, record.received.currency),
    record.balance &&
      AVALON_INVOICES.balance + ": " + amount(record.balance.minor, record.balance.currency),
  ]
    .filter(Boolean)
    .join(" · ");
  return [context, record.brief, steps, payments].filter(Boolean).join("\n\n");
}
