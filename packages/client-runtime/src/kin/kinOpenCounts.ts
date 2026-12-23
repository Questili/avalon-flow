import {
  kinChatWaiting,
  kinPulseFactRecord,
  kinWorkMoveOrder,
  type KinOpenRead,
  type KinOrgId,
  type KinPersonId,
  type KinPulseFact,
  type KinPulseScreenRead,
  type KinRecord,
  type KinWaitingItem,
  type KinWorkMoveCounts,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { KinInboxState } from "./kinInboxModel.ts";
import type { KinInboxScreenState } from "./kinScreenState.ts";

/** What a deal or prospect stopping moving reads as: Tasks lists these for whoever has it. */
export const KIN_DEAL_SENSES: ReadonlySet<KinPulseFact["sense"]> = new Set<KinPulseFact["sense"]>([
  "deal_no_next_step",
  "deal_quiet",
  "deal_date_passed",
]);

/** An entry of a list shown as a section that is late, due today, or off its check. */
export const KIN_ENTRY_SENSES: ReadonlySet<KinPulseFact["sense"]> = new Set<KinPulseFact["sense"]>([
  "entry_late",
  "entry_check",
]);

const lateOf = (record: KinRecord, zone?: string | null) => {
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

const byOrder = (a: KinRecord, b: KinRecord, zone?: string | null) =>
  kinWorkMoveOrder(lateOf(a, zone), lateOf(b, zone));

/** The most urgent open tasks first, in the order Tasks lists them inside a group. */
export const kinTasksMostUrgent = <R extends KinRecord>(
  records: ReadonlyArray<R>,
  limit: number,
): ReadonlyArray<R> =>
  records
    .filter((record) => record.state !== "done" && record.state !== "dropped")
    .sort(byOrder)
    .slice(0, limit);

export const KIN_PERSON_TASKS_SHOWN = 5;

export const kinPersonTasksCountText = (count: number) =>
  count === 1 ? "1 open task" : `${count} open tasks`;
export const kinPersonTasksOnMoreText = (count: number) => `on ${count} more`;
export const kinPersonTasksOnOnlyText = (count: number) =>
  `On ${count === 1 ? "1 open task" : `${count} open tasks`}`;

/**
 * A person's page's count: the tasks they hold, then the ones they are only on. Split only when
 * the page holds every task the host counted; otherwise the host's total stands.
 */
export function kinPersonTasksCount(
  page: { readonly total: number; readonly records: ReadonlyArray<KinRecord> },
  person: KinPersonId,
): string {
  const { total, records } = page;
  if (records.length < total) return kinPersonTasksCountText(total);
  const held = records.filter(
    (record) => record.owner?._tag === "person" && record.owner.personId === person,
  ).length;
  const on = total - held;
  return on === 0
    ? kinPersonTasksCountText(held)
    : held === 0
      ? kinPersonTasksOnOnlyText(on)
      : `${kinPersonTasksCountText(held)} · ${kinPersonTasksOnMoreText(on)}`;
}

export const kinNeedsYouCount = (input: {
  readonly counts: Pick<KinWorkMoveCounts, "needsYou"> | null;
  readonly dealFacts?: number;
}): number | null =>
  input.counts === null ? null : input.counts.needsYou + (input.dealFacts ?? 0);

export function kinTasksDealFactsOf(
  pulse: KinPulseScreenRead | null | undefined,
  input: { readonly ownerLevel: boolean; readonly me: string | null },
): ReadonlyArray<KinPulseFact> {
  const all = (pulse?.facts ?? []).filter((fact) => fact.handled === null);
  return all.filter(
    (fact) =>
      (KIN_DEAL_SENSES.has(fact.sense) ||
        KIN_ENTRY_SENSES.has(fact.sense) ||
        fact.sense === "mail_gap" ||
        fact.sense === "mail_sender_checks") &&
      ((fact.actor._tag === "person" && fact.actor.personId === input.me) ||
        (fact.actor._tag === "people" && fact.actor.personIds.some((id) => id === input.me)) ||
        (fact.actor._tag === "owner" && input.ownerLevel)),
  );
}

function kinOpenFacts(read: KinOpenRead): KinPulseScreenRead {
  const facts = read.rows.flatMap((row) => (row.item._tag === "fact" ? [row.item.fact] : []));
  return { asOf: read.asOf, total: facts.length, facts };
}

const kinOpenWaitingItems = (read: KinOpenRead): ReadonlyArray<KinWaitingItem> =>
  read.rows.flatMap((row) => (row.item._tag === "waiting" ? [row.item.waiting] : []));

const inboxCache = new WeakMap<KinInboxState, WeakMap<KinOpenRead, KinInboxState>>();

/**
 * The inbox with this org's waiting rows taken from the list, so Waiting on you, its banner and
 * the chats it marks Needs you show the list's. Unchanged while there is no list (an older host),
 * or when the host's row cap cut some of the viewer's cards: the inbox holds every one.
 */
export function kinInboxWithOpen(
  inbox: KinInboxState,
  orgId: KinOrgId | null,
  read: KinOpenRead | null | undefined,
): KinInboxState {
  if (read == null || orgId === null) return inbox;
  const held = inboxCache.get(inbox)?.get(read);
  if (held !== undefined) return held;
  const items = kinOpenWaitingItems(read);
  if (items.filter((item) => item.waitsFor === undefined).length < read.counts.waiting)
    return inbox;
  const next: KinInboxState = {
    ...inbox,
    waiting: [...inbox.waiting.filter((item) => item.orgId !== orgId), ...items],
  };
  const byRead = inboxCache.get(inbox) ?? new WeakMap<KinOpenRead, KinInboxState>();
  byRead.set(read, next);
  inboxCache.set(inbox, byRead);
  return next;
}

/**
 * The read as it stands once these answers were tapped: a fact answered here leaves at once and
 * the live read brings it back, as handled or open again (after an Undo), when it changes.
 */
export function kinAttentionShown(
  read: KinPulseScreenRead | null,
  answered: ReadonlySet<string>,
): KinPulseScreenRead | null {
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
        (key) => !gone.some((fact) => kinPulseFactRecord(fact) === key),
      ),
    },
  };
}

/** `kinInboxWithOpen` on a screen's inbox, once it is ready. */
export function kinInboxScreenWithOpen(
  state: KinInboxScreenState,
  orgId: KinOrgId | null,
  read: KinOpenRead | null | undefined,
): KinInboxScreenState {
  if (state._tag !== "ready") return state;
  const value = kinInboxWithOpen(state.inbox.value, orgId, read);
  return value === state.inbox.value ? state : { ...state, inbox: { ...state.inbox, value } };
}

/**
 * The Tasks badge and Tasks' Needs you heading: the list's tasks Tasks counts and its deal facts
 * (`kinNeedsYouCount`). Null from a host whose list doesn't count Tasks' tasks.
 */
export function kinOpenTasksCount(
  read: KinOpenRead,
  viewer: { readonly ownerLevel: boolean; readonly me: string | null },
): number | null {
  if (read.counts.tasks === undefined) return null;
  return read.counts.tasks + kinTasksDealFactsOf(kinOpenFacts(read), viewer).length;
}

/**
 * The list as it stands once these facts were answered here: they leave at once, with their
 * count, until the host's list says where they stand now.
 */
export function kinOpenShown(read: KinOpenRead, answered: ReadonlySet<string>): KinOpenRead {
  if (
    answered.size === 0 &&
    !read.rows.some(({ item }) => item._tag === "waiting" && !kinChatWaiting(item.waiting))
  )
    return read;
  let removedWaiting = 0;
  let removedFacts = 0;
  const rows = read.rows.filter(({ item }) => {
    if (item._tag === "waiting" && !kinChatWaiting(item.waiting)) {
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
