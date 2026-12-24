import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AvalonRecordId,
  type AvalonMilestone,
  type AvalonMoney,
  type AvalonOrgId,
  type AvalonProjectMoney,
  type AvalonRecordRef,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { fieldText, isMoney, type FieldValues } from "./lists.ts";
import { homeCurrency } from "../../../work/companyProfile.ts";
import { addUp } from "../../../work/money.ts";
import { iso, principal } from "./recordRows.ts";
import { playbookThreshold } from "../../../work/playbooks.ts";
import { listDef } from "./registers.ts";
import { seenBy, type AvalonViewer } from "./teamView.ts";
import { DAY_MS } from "../../../durations.ts";

/**
 * The project spine on read: milestones and their progress, the people on it, its meetings, the
 * tasks whose spec section changed, and its money. Computed from entries every time; nothing stored.
 */

const OPEN = ["open", "doing", "waiting"] as const;

const titled = (title: string) => title as AvalonRecordRef["title"];

const ref = (recordId: string, key: string, title: string): AvalonRecordRef => ({
  recordId: AvalonRecordId.make(recordId),
  key,
  title: titled(title),
});

/** `person:<id>` or `agent:<id>`, as `members` and `attendees` store them. */
export const principalOfText = (text: string): AvalonWorkPrincipal | null => {
  const at = text.indexOf(":");
  return at < 0 ? null : principal(text.slice(0, at), text.slice(at + 1));
};

/**
 * The milestone rule: late once its day passed while open; at risk when it is due within the
 * playbook's `milestone_heads_up_days` and one of its open tasks is late or due after it.
 */
export const milestoneRisk = (input: {
  readonly state: string;
  readonly dueAt: number | null;
  readonly now: number;
  readonly headsUpDays: number;
  readonly tasks: ReadonlyArray<{ readonly dueAt: number | null; readonly open: boolean }>;
}) => {
  const open = input.state === "open";
  const late = open && input.dueAt !== null && input.dueAt < input.now;
  const atRisk =
    open &&
    !late &&
    input.dueAt !== null &&
    input.dueAt - input.now <= input.headsUpDays * DAY_MS &&
    input.tasks.some(
      (task) =>
        task.open &&
        task.dueAt !== null &&
        (task.dueAt < input.now || task.dueAt > (input.dueAt ?? Number.POSITIVE_INFINITY)),
    );
  return { late, atRisk };
};

export const milestonesOf = Effect.fn("AvalonProjectSpine.milestones")(function* (
  orgId: AvalonOrgId,
  project:
    | { readonly projectId: string }
    | { readonly recordId: string }
    | { readonly recordIds: ReadonlyArray<string> },
  now: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    recordId: string;
    key: string;
    title: string;
    state: AvalonMilestone["state"];
    dueAt: number | null;
    dueAllDay: number;
    rev: number;
  }>`SELECT r.record_id AS "recordId", r.key, r.title, r.state, r.due_at AS "dueAt",
      r.due_all_day AS "dueAllDay", r.rev
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'milestones'
      AND ${"projectId" in project ? sql`r.project_id = ${project.projectId}` : "recordIds" in project ? sql`r.record_id IN ${sql.in(project.recordIds.length === 0 ? [""] : [...project.recordIds])}` : sql`r.record_id = ${project.recordId}`}
      AND ${seenBy(sql, viewer)}
    ORDER BY r.state = 'dropped', r.due_at IS NULL, r.due_at, r.key
    ${"recordIds" in project ? sql`` : sql`LIMIT 50`}`;
  if (rows.length === 0) return [];
  const headsUpDays = (yield* playbookThreshold(orgId, "milestone_heads_up_days")).value;
  const tasks = yield* sql<{ milestone: string; state: string; dueAt: number | null }>`
    SELECT json_extract(r.fields_json, '$.milestone') AS milestone, r.state, r.due_at AS "dueAt"
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
      AND json_extract(r.fields_json, '$.milestone') IN ${sql.in(rows.map((row) => row.key))}
      AND r.state != 'dropped' AND ${seenBy(sql, viewer)}
    ORDER BY r.key`;
  return rows.map((row): AvalonMilestone => {
    const mine = tasks
      .filter((task) => task.milestone === row.key)
      .map((task) => ({
        dueAt: task.dueAt,
        open: (OPEN as ReadonlyArray<string>).includes(task.state),
      }));
    return {
      ...ref(row.recordId, row.key, row.title),
      state: row.state,
      dueAt: row.dueAt === null ? null : iso(row.dueAt),
      dueAllDay: row.dueAllDay === 1,
      total: mine.length,
      done: mine.filter((task) => !task.open).length,
      ...milestoneRisk({ state: row.state, dueAt: row.dueAt, now, headsUpDays, tasks: mine }),
      rev: row.rev,
    };
  });
});

/**
 * Quotes and invoices filed under the project, by the counted rule, per currency; a draft one is
 * no figure yet, as in what is still to invoice. Received is what Money counts as received on its
 * invoices and its own advances: an advance set against an invoice moves its payment there.
 */
export const moneyOf = Effect.fn("AvalonProjectSpine.money")(function* (
  orgId: AvalonOrgId,
  projectId: string,
  viewer: AvalonViewer,
) {
  const records = yield* AvalonRecords;
  const sums = Effect.fn("AvalonProjectSpine.sums")(function* (
    list: string,
    of: "issued" | "received",
  ) {
    const def = yield* listDef(orgId, list);
    if (def === undefined) return undefined;
    return yield* records.totals(orgId, {
      list,
      projectId,
      ...(of === "issued"
        ? { states: def.states.filter((state) => state !== "open" && state !== "dropped") }
        : { paidFrom: "0000-00-00" }),
      ...(viewer._tag === "ownerLevel" ? {} : { view: viewer.people }),
    });
  });
  const quotes = yield* sums("quotes", "issued");
  const invoices = yield* sums("invoices", "issued");
  const received = [
    ...((yield* sums("invoices", "received"))?.received ?? []),
    ...((yield* sums("receipts", "received"))?.received ?? []),
  ];
  const of = (money: ReadonlyArray<AvalonMoney> | undefined) => [...(money ?? [])];
  return {
    quoted: of(quotes?.accepted),
    awaitingAcceptance: of(quotes?.sent),
    invoiced: of(invoices?.total),
    received: [...addUp(received, yield* homeCurrency(orgId))],
    unpaid: of(invoices?.owed),
  } satisfies AvalonProjectMoney;
});

export function hourlyTerms(fields: FieldValues) {
  const amount = (key: string) => {
    const value = fields[key];
    return value !== undefined && isMoney(value) ? value : null;
  };
  return {
    billableHours: fieldText(fields, "billableHours"),
    hourlyRate: amount("hourlyRate"),
    hourlyCap: amount("hourlyCap"),
    agreedTotal: amount("agreedTotal"),
  };
}
