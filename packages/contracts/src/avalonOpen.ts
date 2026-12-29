import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonBillBatchId } from "./avalonBills.ts";
import { AvalonChatError, AvalonOrgId, AvalonWaitingItem } from "./avalonChat.ts";
import { AvalonEngineWaitItem } from "./avalonEngineWaits.ts";
import { CanonicalUtcTimestamp } from "./avalonLead.ts";
import { AvalonPulseFact } from "./avalonPulse.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

/**
 * Everything open for one person, computed by the host at read time: what needs attention, what
 * waits on them in chats, the tasks Tasks counts under their Needs you, and overdue invoices as
 * one row.
 */

export const AvalonOpenItem = Schema.Union([
  Schema.TaggedStruct("fact", { fact: AvalonPulseFact }),
  Schema.TaggedStruct("waiting", { waiting: AvalonWaitingItem }),
  Schema.TaggedStruct("task", {
    key: AvalonRecordKey,
    title: Schema.String.check(Schema.isMaxLength(300)),
    /** Absent for an undated task that waits on them, such as one handed back. */
    dueAt: Schema.optional(CanonicalUtcTimestamp),
    /** A day, not a time: shown as the day where the owner is. */
    dueAllDay: Schema.optional(Schema.Boolean),
    projectTitle: Schema.optional(Schema.String),
    clientTitle: Schema.optional(Schema.String),
  }),
  Schema.TaggedStruct("money", { invoices: PositiveInt }),
  Schema.TaggedStruct("spaceWait", { wait: AvalonEngineWaitItem }),
  /** Scanned bills nobody has decided on yet, one row a batch. */
  Schema.TaggedStruct("billBatch", {
    batchId: AvalonBillBatchId,
    addedAt: IsoDateTime,
    bills: PositiveInt,
  }),
]);
export type AvalonOpenItem = typeof AvalonOpenItem.Type;

export const AvalonOpenRow = Schema.Struct({
  /** "fact:<factKey>" | "waiting:<waitingId>" | "task:<recordKey>" | "money:overdue" | "bills:<batchId>" */
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(340)),
  late: Schema.Boolean,
  item: AvalonOpenItem,
});
export type AvalonOpenRow = typeof AvalonOpenRow.Type;

export const AvalonOpenCounts = Schema.Struct({
  /** Every row, uncapped: what Needs attention, or On me, counts. */
  needsYou: NonNegativeInt,
  /** The waiting rows, uncapped: Waiting on you and the evening summary. */
  waiting: NonNegativeInt,
  /**
   * The tasks Tasks counts under Needs you, uncapped, those a fact or a card stands for included:
   * the Tasks badge with the list's deal facts. Absent from older hosts.
   */
  tasks: Schema.optional(NonNegativeInt),
  /** Waiting records on this viewer across every live Space, uncapped. */
  spaceWaits: Schema.optional(NonNegativeInt),
  /** Waiting records on this viewer per live Space id, for badges. */
  spaces: Schema.optional(Schema.Record(Schema.String, NonNegativeInt)),
  /** This viewer's unfinished records per live Space id, those due later or without a day included. */
  yours: Schema.optional(Schema.Record(Schema.String, NonNegativeInt)),
  /** Batches of scanned bills still open for this viewer, uncapped. */
  billBatches: Schema.optional(NonNegativeInt),
});
export type AvalonOpenCounts = typeof AvalonOpenCounts.Type;

export const AvalonOpenRead = Schema.Struct({
  asOf: CanonicalUtcTimestamp,
  counts: AvalonOpenCounts,
  /** At most 200, in the order Needs you shows them. */
  rows: Schema.Array(AvalonOpenRow),
});
export type AvalonOpenRead = typeof AvalonOpenRead.Type;

export const AvalonOpenReadInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** The later senses (`AVALON_PULSE_LATER_SENSES`) this client reads; absent, none of them. */
  acceptSenses: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(Schema.isMaxLength(20)),
  ),
});
export type AvalonOpenReadInput = typeof AvalonOpenReadInput.Type;

export const AvalonOpenSubscribeInput = Schema.Struct({
  ...AvalonOpenReadInput.fields,
  /** The `hash` of the read held from an earlier session; unchanged, the stream starts `current`. */
  held: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});
export type AvalonOpenSubscribeInput = typeof AvalonOpenSubscribeInput.Type;

/** The first read whole, or `current` when the held one stands; then what moved (`avalonOpenApply`). */
export const AvalonOpenEvent = Schema.Union([
  Schema.TaggedStruct("snapshot", { read: AvalonOpenRead, hash: Schema.String }),
  Schema.TaggedStruct("current", { hash: Schema.String }),
  Schema.TaggedStruct("changed", {
    asOf: CanonicalUtcTimestamp,
    counts: AvalonOpenCounts,
    /** New rows, and held ones that changed. */
    updated: Schema.Array(AvalonOpenRow),
    removed: Schema.Array(AvalonOpenRow.fields.id),
    /** Every id in order; absent when it is the held order less `removed`, new ones last. */
    order: Schema.optional(Schema.Array(AvalonOpenRow.fields.id)),
    hash: Schema.String,
  }),
]);
export type AvalonOpenEvent = typeof AvalonOpenEvent.Type;
export type AvalonOpenChange = Extract<AvalonOpenEvent, { readonly _tag: "changed" }>;

const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const naturalOrder = (
  held: ReadonlyArray<string>,
  removed: ReadonlySet<string>,
  updated: ReadonlyArray<AvalonOpenRow>,
) => {
  const kept = held.filter((id) => !removed.has(id));
  const known = new Set(kept);
  return [...kept, ...updated.map((row) => row.id).filter((id) => !known.has(id))];
};

/**
 * What moved from `held` to `next`, as `avalon.open.subscribe` sends it; null when nothing did.
 * `avalonOpenApply(held, change)` gives `next` back.
 */
export function avalonOpenDiff(
  held: AvalonOpenRead,
  next: AvalonOpenRead,
): Omit<AvalonOpenChange, "_tag" | "hash"> | null {
  const before = new Map(held.rows.map((row) => [row.id, JSON.stringify(row)]));
  const nextIds = new Set(next.rows.map((row) => row.id));
  const removed = held.rows.map((row) => row.id).filter((id) => !nextIds.has(id));
  const updated = next.rows.filter((row) => before.get(row.id) !== JSON.stringify(row));
  const order = next.rows.map((row) => row.id);
  const natural = naturalOrder(
    held.rows.map((row) => row.id),
    new Set(removed),
    updated,
  );
  const orderMoved = !sameIds(natural, order);
  const countsMoved =
    held.counts.needsYou !== next.counts.needsYou ||
    held.counts.waiting !== next.counts.waiting ||
    held.counts.tasks !== next.counts.tasks ||
    held.counts.spaceWaits !== next.counts.spaceWaits ||
    held.counts.billBatches !== next.counts.billBatches ||
    JSON.stringify(held.counts.spaces ?? null) !== JSON.stringify(next.counts.spaces ?? null) ||
    JSON.stringify(held.counts.yours ?? null) !== JSON.stringify(next.counts.yours ?? null);
  if (removed.length === 0 && updated.length === 0 && !orderMoved && !countsMoved) return null;
  return {
    asOf: next.asOf,
    counts: next.counts,
    updated,
    removed,
    ...(orderMoved ? { order } : {}),
  };
}

/** The read `held` with `change` applied: what the host read when it sent it. */
export function avalonOpenApply(
  held: AvalonOpenRead,
  change: Omit<AvalonOpenChange, "_tag" | "hash">,
): AvalonOpenRead {
  const byId = new Map(held.rows.map((row) => [row.id, row]));
  for (const id of change.removed) byId.delete(id);
  for (const row of change.updated) byId.set(row.id, row);
  const order =
    change.order ??
    naturalOrder(
      held.rows.map((row) => row.id),
      new Set(change.removed),
      change.updated,
    );
  return {
    asOf: change.asOf,
    counts: change.counts,
    rows: order.flatMap((id) => byId.get(id) ?? []),
  };
}

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonOpenRpcs = [
  Rpc.make("avalon.open.subscribe", {
    payload: AvalonOpenSubscribeInput,
    success: AvalonOpenEvent,
    error,
    stream: true,
  }),
] as const;
export const AVALON_OPEN_RPC_SCOPES = {
  "avalon.open.subscribe": AuthAvalonChatScope,
} as const;
