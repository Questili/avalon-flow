import {
  avalonChatWaiting,
  avalonPulseFactRecord,
  avalonWorkMoveOrder,
  type AvalonOpenRead,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonPulseFact,
  type AvalonPulseScreenRead,
  type AvalonRecord,
  type AvalonWaitingItem,
  type AvalonWorkMoveCounts,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { AvalonInboxState } from "./avalonInboxModel.ts";
import type { AvalonInboxScreenState } from "./avalonScreenState.ts";

/** What a deal or prospect stopping moving reads as: Tasks lists these for whoever has it. */
export const AVALON_DEAL_SENSES: ReadonlySet<AvalonPulseFact["sense"]> = new Set<
  AvalonPulseFact["sense"]
>(["deal_no_next_step", "deal_quiet", "deal_date_passed"]);

/** An entry of a list shown as a section that is late, due today, or off its check. */
export const AVALON_ENTRY_SENSES: ReadonlySet<AvalonPulseFact["sense"]> = new Set<
  AvalonPulseFact["sense"]
>(["entry_late", "entry_check"]);

const lateOf = (record: AvalonRecord, zone?: string | null) => {
  const dueMs = record.dueAt === null ? null : Date.parse(record.dueAt);
  return {
    late: record.late,
    dueMs,
    createdMs: Date.parse(record.createdAt),
    key: record.key,
    urgent: record.urgent === true,
    ...(zone == null
      ? {}
      : {
          day:
            dueMs === null || Number.isNaN(dueMs)
              ? null
              : DateTime.formatIsoDate(DateTime.makeZonedUnsafe(dueMs, { timeZone: zone })),
        }),
  };
};

const byOrder = (a: AvalonRecord, b: AvalonRecord, zone?: string | null) =>
  avalonWorkMoveOrder(lateOf(a, zone), lateOf(b, zone));

/** The most urgent open tasks first, in the order Tasks lists them inside a group. */
export const avalonTasksMostUrgent = <R extends AvalonRecord>(
  records: ReadonlyArray<R>,
  limit: number,
): ReadonlyArray<R> =>
  records
    .filter((record) => record.state !== "done" && record.state !== "dropped")
    .sort(byOrder)
    .slice(0, limit);

export const AVALON_PERSON_TASKS_SHOWN = 5;

export const avalonPersonTasksCountText = (count: number) =>
  count === 1 ? "1 open task" : `${count} open tasks`;
export const avalonPersonTasksOnMoreText = (count: number) => `on ${count} more`;
export const avalonPersonTasksOnOnlyText = (count: number) =>
  `On ${count === 1 ? "1 open task" : `${count} open tasks`}`;

/**
 * A person's page's count: the tasks they hold, then the ones they are only on. Split only when
 * the page holds every task the host counted; otherwise the host's total stands.
 */
export function avalonPersonTasksCount(
  page: { readonly total: number; readonly records: ReadonlyArray<AvalonRecord> },
  person: AvalonPersonId,
): string {
  const { total, records } = page;
  if (records.length < total) return avalonPersonTasksCountText(total);
  const held = records.filter(
    (record) => record.owner?._tag === "person" && record.owner.personId === person,
  ).length;
  const on = total - held;
  return on === 0
    ? avalonPersonTasksCountText(held)
    : held === 0
      ? avalonPersonTasksOnOnlyText(on)
      : `${avalonPersonTasksCountText(held)} · ${avalonPersonTasksOnMoreText(on)}`;
}

export const avalonNeedsYouCount = (input: {
  readonly counts: Pick<AvalonWorkMoveCounts, "needsYou"> | null;
  readonly dealFacts?: number;
}): number | null =>
  input.counts === null ? null : input.counts.needsYou + (input.dealFacts ?? 0);

export function avalonTasksDealFactsOf(
  pulse: AvalonPulseScreenRead | null | undefined,
  input: { readonly ownerLevel: boolean; readonly me: string | null },
): ReadonlyArray<AvalonPulseFact> {
  const all = (pulse?.facts ?? []).filter((fact) => fact.handled === null);
  return all.filter(
    (fact) =>
      (AVALON_DEAL_SENSES.has(fact.sense) ||
        AVALON_ENTRY_SENSES.has(fact.sense) ||
        fact.sense === "mail_gap" ||
        fact.sense === "mail_sender_checks") &&
      ((fact.actor._tag === "person" && fact.actor.personId === input.me) ||
        (fact.actor._tag === "owner" && input.ownerLevel)),
  );
}

function avalonOpenFacts(read: AvalonOpenRead): AvalonPulseScreenRead {
  const facts = read.rows.flatMap((row) => (row.item._tag === "fact" ? [row.item.fact] : []));
  return { asOf: read.asOf, total: facts.length, facts };
}

const avalonOpenWaitingItems = (read: AvalonOpenRead): ReadonlyArray<AvalonWaitingItem> =>
  read.rows.flatMap((row) => (row.item._tag === "waiting" ? [row.item.waiting] : []));

const inboxCache = new WeakMap<AvalonInboxState, WeakMap<AvalonOpenRead, AvalonInboxState>>();

/**
 * The inbox with this org's waiting rows taken from the list, so Waiting on you, its banner and
 * the chats it marks Needs you show the list's. Unchanged while there is no list (an older host),
 * or when the host's row cap cut some of the viewer's cards: the inbox holds every one.
 */
export function avalonInboxWithOpen(
  inbox: AvalonInboxState,
  orgId: AvalonOrgId | null,
  read: AvalonOpenRead | null | undefined,
): AvalonInboxState {
  if (read == null || orgId === null) return inbox;
  const held = inboxCache.get(inbox)?.get(read);
  if (held !== undefined) return held;
  const items = avalonOpenWaitingItems(read);
  if (items.filter((item) => item.waitsFor === undefined).length < read.counts.waiting)
    return inbox;
  const next: AvalonInboxState = {
    ...inbox,
    waiting: [...inbox.waiting.filter((item) => item.orgId !== orgId), ...items],
  };
  const byRead = inboxCache.get(inbox) ?? new WeakMap<AvalonOpenRead, AvalonInboxState>();
  byRead.set(read, next);
  inboxCache.set(inbox, byRead);
  return next;
}

/**
 * The read as it stands once these answers were tapped: a fact answered here leaves at once and
 * the live read brings it back, as handled or open again (after an Undo), when it changes.
 */
export function avalonAttentionShown(
  read: AvalonPulseScreenRead | null,
  answered: ReadonlySet<string>,
): AvalonPulseScreenRead | null {
  if (read === null || answered.size === 0) return read;
  const gone = read.facts.filter((fact) => fact.handled === null && answered.has(fact.key));
  if (gone.length === 0) return read;
  const facts = read.facts.filter((fact) => fact.handled !== null || !answered.has(fact.key));
  const { outline } = read;
  if (outline === undefined) return { ...read, facts };
  const money = gone.filter((fact) => fact.family === "money").length;
  return {
    ...read,
    facts,
    outline: {
      ...outline,
      open: Math.max(0, outline.open - gone.length),
      money: Math.max(0, outline.money - money),
      // As a full read would: an answered fact covers its task only once it is back as handled.
      records: outline.records.filter(
        (key) => !gone.some((fact) => avalonPulseFactRecord(fact) === key),
      ),
    },
  };
}

/** `avalonInboxWithOpen` on a screen's inbox, once it is ready. */
export function avalonInboxScreenWithOpen(
  state: AvalonInboxScreenState,
  orgId: AvalonOrgId | null,
  read: AvalonOpenRead | null | undefined,
): AvalonInboxScreenState {
  if (state._tag !== "ready") return state;
  const value = avalonInboxWithOpen(state.inbox.value, orgId, read);
  return value === state.inbox.value ? state : { ...state, inbox: { ...state.inbox, value } };
}

/**
 * The Tasks badge and Tasks' Needs you heading: the list's tasks Tasks counts and its deal facts
 * (`avalonNeedsYouCount`). Null from a host whose list doesn't count Tasks' tasks.
 */
export function avalonOpenTasksCount(
  read: AvalonOpenRead,
  viewer: { readonly ownerLevel: boolean; readonly me: string | null },
): number | null {
  if (read.counts.tasks === undefined) return null;
  return read.counts.tasks + avalonTasksDealFactsOf(avalonOpenFacts(read), viewer).length;
}

/**
 * The list as it stands once these facts were answered here: they leave at once, with their
 * count, until the host's list says where they stand now.
 */
export function avalonOpenShown(
  read: AvalonOpenRead,
  answered: ReadonlySet<string>,
): AvalonOpenRead {
  if (
    answered.size === 0 &&
    !read.rows.some(({ item }) => item._tag === "waiting" && !avalonChatWaiting(item.waiting))
  )
    return read;
  let removedWaiting = 0;
  let removedFacts = 0;
  const rows = read.rows.filter(({ item }) => {
    if (item._tag === "waiting" && !avalonChatWaiting(item.waiting)) {
      if (item.waiting.waitsFor === undefined) removedWaiting++;
      return false;
    }
    if (item._tag === "fact" && answered.has(item.fact.key)) {
      removedFacts++;
      return false;
    }
    return true;
  });
  if (rows.length === read.rows.length) return read;
  return {
    ...read,
    rows,
    counts: {
      ...read.counts,
      needsYou: Math.max(0, read.counts.needsYou - removedWaiting - removedFacts),
      waiting: Math.max(0, read.counts.waiting - removedWaiting),
    },
  };
}
