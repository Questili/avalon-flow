import { KIN_WORK_URGENT, KIN_WORK_STEPS } from "./kinWork.ts";
import { KIN_INVOICES } from "./kinInvoices.ts";
import type { KinSpaceOpenedRecord } from "@t3tools/contracts";
import {
  kinSpaceAggregate,
  kinSpaceValueKey,
  KinAgentId,
  KinPersonId,
  type KinSpaceList,
  type KinSpaceField,
  type KinSpaceView,
  type KinSpaceRow,
  type KinSpaceBlockSummary,
  type KinSpaceSum,
  type KinWorkPrincipal,
  type KinSpaceValue,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { KIN_SPACE_COPY, kinSpaceListView } from "./kinSpace.ts";

const isAgent = Schema.is(KinAgentId);
const isPerson = Schema.is(KinPersonId);
/** Whose deals a space is narrowed to, as its address keeps it: `person:<id>` or `agent:<id>`. */
export function kinSpaceOwnerOf(raw: unknown): KinWorkPrincipal | null {
  if (typeof raw !== "string") return null;
  const at = raw.indexOf(":");
  if (at < 0) return null;
  const [tag, id] = [raw.slice(0, at), raw.slice(at + 1)];
  if (tag === "person" && isPerson(id)) return { _tag: "person", personId: id };
  if (tag === "agent" && isAgent(id)) return { _tag: "agent", agentId: id };
  return null;
}

export { kinWorkPrincipalKey as kinSpaceOwnerParam } from "./kinWork.ts";

export interface KinSpaceDisplay {
  readonly view: KinSpaceView;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly m: (copy: typeof KIN_SPACE_COPY.none) => string;
}
export const summaryOf = (kit: KinSpaceDisplay, id: string): KinSpaceBlockSummary | undefined =>
  kit.view.summaries?.find((one) => one.id === id);

/** Formats server-computed sums as text, matching `sumText` for empty and hidden values. */
export function summarySumText(
  kit: KinSpaceDisplay,
  sums: ReadonlyArray<KinSpaceSum> | undefined,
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
export const reads = (kit: KinSpaceDisplay, list: KinSpaceList) =>
  kit.view.lists.some((one) => one.list === list);

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (
  kit: Pick<KinSpaceDisplay, "text" | "m">,
  field: KinSpaceField | undefined,
  value: string | null,
) => kit.text(field, value) ?? kit.m(KIN_SPACE_COPY.none);

/**
 * A sum of rows as text. Values this reader can't see add up to nothing shown, never a 0; a group
 * with no records at all is the block's currency's zero, when the block has one currency.
 */
export function sumText(
  kit: KinSpaceDisplay,
  field: string | undefined,
  rows: ReadonlyArray<KinSpaceRow>,
  zeroIn?: string | null,
): string | null {
  if (field === undefined) return null;
  if (rows.length === 0)
    return zeroIn === undefined || zeroIn === null ? null : kit.amount(0, zeroIn);
  if (rows.every((row) => kinSpaceValueKey(row.values[field]) === null)) return null;
  return kinSpaceAggregate({ op: "sum", field }, rows)
    .map((one) => kit.amount(one.amount, one.currency))
    .join(" + ");
}

export const fieldsOf = (kit: KinSpaceDisplay, list: KinSpaceList) =>
  kinSpaceListView(kit.view, list).fields;

/** Context for the opened Space card, without a second detail route. */
export function kinSpaceRecordText(
  record: KinSpaceOpenedRecord,
  amount: KinSpaceDisplay["amount"],
  options?: { readonly steps?: boolean },
) {
  const context = [
    record.urgent && KIN_WORK_URGENT.label,
    record.project,
    record.party,
    record.milestone,
  ]
    .filter(Boolean)
    .join(" · ");
  const steps =
    options?.steps !== false && record.checklist?.length
      ? [
          KIN_WORK_STEPS.title,
          ...record.checklist.map((step) => (step.done ? "✓ " : "○ ") + step.title),
        ].join("\n")
      : "";
  const payments = [
    record.received &&
      KIN_INVOICES.received + ": " + amount(record.received.minor, record.received.currency),
    record.balance &&
      KIN_INVOICES.balance + ": " + amount(record.balance.minor, record.balance.currency),
  ]
    .filter(Boolean)
    .join(" · ");
  return [context, record.brief, steps, payments].filter(Boolean).join("\n\n");
}
