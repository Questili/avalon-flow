import {
  AVALON_GOAL_MEASURES,
  AvalonChatError,
  AvalonGoalMeasure,
  AvalonNumberCadence,
  AvalonNumberDecimal,
  AvalonNumberDirection,
  AvalonNumberSource,
  AvalonRecordId,
  type AvalonGoal,
  type AvalonGoalSaveInput,
  type AvalonMoney,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AvalonToolText } from "./leadSchemas.ts";
import * as SqlClient from "effect/sql/SqlClient";

import { NumberSpec, NumberSpecJson } from "../numbers/numberRows.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRecords, requestHashOf } from "./AvalonRecords.ts";
import { fieldText, isMoney, parseFields, type FieldValue } from "./lists.ts";
import { homeCurrency, recordingCurrency } from "./companyProfile.ts";
import { dayIn, formatMoney, formatMoneyPlain, parseAmount, roundToWhole } from "./money.ts";
import { inList, ownerWriter, theOwner } from "./ownerWork.ts";
import { playbookThreshold } from "./playbooks.ts";
import { aboutInHome, ratesWords } from "./recordedRate.ts";
import { countedPayment, endOfDay, ownerZone, startOfDay } from "./recordRows.ts";

/**
 * Company goals: entries of the built-in `goals` list. The server counts each one's progress
 * from Avalon's own rows, so a goal only states what it measures, its target and its dates.
 */

/** What `record_create` and `record_update` take for a goal (list goals); due is its date. */
export const GoalInputs = {
  measure: Schema.optional(AvalonGoalMeasure).annotate({
    description: "manual: a number you keep current.",
  }),
  target: Schema.optional(AvalonToolText(60)).annotate({
    description: "Money as said for revenue_received, else a number.",
  }),
  current: Schema.optional(Schema.NullOr(Schema.Finite)).annotate({
    description: "A manual goal's number now; its source in notes.",
  }),
  unit: Schema.optional(Schema.NullOr(AvalonToolText(40))),
};
const WatchedNumberInputs = {
  direction: Schema.optional(Schema.NullOr(AvalonNumberDirection)),
  above: Schema.optional(Schema.NullOr(AvalonNumberDecimal)),
  below: Schema.optional(Schema.NullOr(AvalonNumberDecimal)),
  every: Schema.optional(Schema.NullOr(AvalonNumberCadence)),
  spec: Schema.optional(Schema.NullOr(NumberSpec)),
  source: Schema.optional(Schema.NullOr(AvalonNumberSource)),
};
const WatchedNumberFields = Schema.Struct(WatchedNumberInputs);
const encodeNumberSpec = Schema.encodeEffect(NumberSpecJson);

export const GOAL_INPUTS = ["measure", "target", "current", "unit"] as const;

const isMeasure = (text: string | null): text is AvalonGoalMeasure =>
  text !== null && (AVALON_GOAL_MEASURES as ReadonlyArray<string>).includes(text);
export const isMoneyMeasure = (measure: AvalonGoalMeasure): measure is "revenue_received" =>
  measure === "revenue_received";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** A target as said: money for revenue, in the company's currency, else a whole count. */
const goalTarget = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  measure: AvalonGoalMeasure,
  text: string,
) {
  if (isMoneyMeasure(measure)) {
    const home = yield* recordingCurrency(orgId).pipe(
      Effect.catchTags({ SqlError: unavailableOn }),
    );
    const parsed = parseAmount(text, home);
    if ("error" in parsed) return yield* parsed.error;
    return parsed.money;
  }
  const count = Number(text.replace(/[\s,]/g, ""));
  if (!Number.isFinite(count) || count <= 0)
    return yield* invalid(`A ${measure.replaceAll("_", " ")} goal's target is a number.`);
  return String(count);
});

/** The goal fields an agent row or update names, checked; `undefined` leaves one as it is. */
export const goalFields = Effect.fn("AvalonGoals.fields")(function* (
  orgId: AvalonOrgId,
  row: {
    readonly measure?: string | undefined;
    readonly target?: string | undefined;
    readonly current?: number | null | undefined;
    readonly unit?: string | null | undefined;
  } & typeof WatchedNumberFields.Type,
  before?: Readonly<Record<string, FieldValue>>,
) {
  const was = before === undefined ? null : fieldText(before, "measure");
  const measure = row.measure ?? was ?? undefined;
  if (row.measure !== undefined && !isMeasure(row.measure))
    return yield* invalid(`A goal measures ${AVALON_GOAL_MEASURES.join(", ")}.`);
  // A target kept across a change of measure would be read the other way, money as a count.
  const next = row.measure ?? null;
  if (
    before !== undefined &&
    row.target === undefined &&
    isMeasure(next) &&
    isMoneyMeasure(next) !== (isMeasure(was) && isMoneyMeasure(was))
  )
    return yield* invalid(
      isMoneyMeasure(next)
        ? `A revenue received goal's target is an amount: send the target with the measure, such as target "50,000".`
        : `A ${next.replaceAll("_", " ")} goal's target is a number: send the target with the measure, such as target "12".`,
    );
  if (row.target !== undefined && (measure === undefined || measure === null))
    return yield* invalid("Say what the goal measures with its target.");
  const fields: Record<string, FieldValue | null> = {};
  if (row.measure !== undefined) fields.measure = row.measure;
  if (row.target !== undefined && isMeasure(measure ?? null))
    fields.target = yield* goalTarget(orgId, measure as AvalonGoalMeasure, row.target);
  if (row.current !== undefined) fields.current = row.current === null ? null : String(row.current);
  if (row.unit !== undefined) fields.unit = row.unit;
  for (const key of ["direction", "above", "below", "every", "source"] as const) {
    if (row[key] !== undefined) fields[key] = row[key];
  }
  if (row.spec !== undefined)
    fields.spec =
      row.spec === null
        ? null
        : yield* encodeNumberSpec(row.spec).pipe(
            Effect.mapError(() =>
              invalid("Use a built-in number or count a list in named states."),
            ),
          );
  return fields;
});

interface GoalRow {
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  readonly rev: number;
  readonly state: "open" | "done" | "dropped";
  readonly dueAt: number | null;
  readonly createdAt: number;
  readonly fields: string;
}

/** How far a straight line from start to target has got by `at`. */
const paceAt = (target: number, start: number, end: number | null, at: number) =>
  end === null || at >= end ? target : at <= start ? 0 : (target * (at - start)) / (end - start);

/**
 * Every goal not dropped, with progress counted now. `money` false leaves out goals that count
 * money, for people the owner keeps money from.
 */
// oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- goals are the whole team's by design; `money` hides what members may not see.
export const goalsNow = Effect.fn("AvalonGoals.now")(function* (
  orgId: AvalonOrgId,
  at: number,
  options: { readonly money: boolean; readonly recordIds?: ReadonlyArray<string> },
) {
  const sql = yield* SqlClient.SqlClient;
  if (options.recordIds?.length === 0) return { goals: [], behindPercent: 0 };
  const zone = yield* ownerZone(orgId);
  const rows = yield* sql<GoalRow>`SELECT r.record_id AS "recordId", r.key, r.title, r.rev,
      r.state, r.due_at AS "dueAt", r.created_at AS "createdAt", r.fields_json AS fields
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'goals'
      AND ${options.recordIds === undefined ? sql`r.state <> 'dropped'` : sql`r.record_id IN ${sql.in(options.recordIds)}`}
    ORDER BY r.state = 'done', r.due_at IS NULL, r.due_at, LENGTH(r.key), r.key`;
  const behindPercent = (yield* playbookThreshold(orgId, "goal_behind_percent")).value;
  const goals: Array<AvalonGoal> = [];
  let home: string | undefined;
  for (const row of rows) {
    const fields = parseFields(row.fields);
    const measureText = fieldText(fields, "measure");
    if (!isMeasure(measureText)) continue;
    const measure = measureText;
    if (isMoneyMeasure(measure) && !options.money) continue;
    const startsOn = fieldText(fields, "startsOn") ?? dayIn(row.createdAt, zone);
    const start = startOfDay(startsOn, zone);
    const end = row.dueAt;
    const until = Math.min(at, end ?? at);
    const targetField = fields.target;
    const money: AvalonMoney | undefined =
      targetField !== undefined && isMoney(targetField) ? targetField : undefined;
    if (options.recordIds !== undefined && !options.money && money !== undefined) continue;
    const target =
      money !== undefined
        ? money.minor
        : typeof targetField === "string"
          ? Number(targetField)
          : Number.NaN;
    if (!Number.isFinite(target) || target <= 0) continue;
    const untilDay = dayIn(until, zone);
    let current: number;
    let notCounted: AvalonGoal["notCounted"];
    let about: AvalonGoal["about"];
    if (isMoneyMeasure(measure)) {
      home ??= yield* homeCurrency(orgId);
      const currency = money?.currency ?? home;
      const received = yield* ownerLevelReceivedByCurrency(orgId, startsOn, untilDay);
      current = received.find((one) => one.currency === currency)?.minor ?? 0;
      const other = received.filter((one) => one.currency !== currency);
      if (other.length > 0) {
        notCounted = other.map((one) => ({ currency: one.currency, received: one }));
        about = yield* aboutInHome(orgId, [{ currency, minor: current }, ...other], home, at);
      }
    } else {
      current = yield* ownerLevelProgressOf(orgId, measure, {
        start,
        until,
        startsOn,
        untilDay,
        currency: "",
        manual: Number(fieldText(fields, "current") ?? 0) || 0,
      });
    }
    const expected = paceAt(target, start, end, at);
    const unit = fieldText(fields, "unit");
    goals.push({
      recordId: AvalonRecordId.make(row.recordId),
      key: row.key,
      title: row.title,
      rev: row.rev,
      state: row.state,
      measure,
      ...(money === undefined ? {} : { currency: money.currency }),
      ...(unit === null ? {} : { unit }),
      target,
      current,
      ...(notCounted === undefined ? {} : { notCounted }),
      ...(about === undefined ? {} : { about }),
      expected,
      startsOn,
      dueOn: end === null ? null : dayIn(end, zone),
      behind:
        row.state === "open" &&
        end !== null &&
        at > start &&
        current < target &&
        current < expected * (1 - behindPercent / 100),
    });
  }
  return { goals, behindPercent };
});

export const ownerLevelReceivedByCurrency = Effect.fn("AvalonGoals.ownerLevelReceivedByCurrency")(
  function* (orgId: AvalonOrgId, startsOn: string, untilDay: string, currency?: string) {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<AvalonMoney>`SELECT SUM(p.amount_minor) AS minor, p.currency
    FROM avalon_record_payments p
    JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
    WHERE p.org_id = ${orgId} AND ${countedPayment(sql)} AND p.withheld = 0
      AND r.register_id IN ('invoices', 'receipts')
      AND p.paid_on >= ${startsOn} AND p.paid_on <= ${untilDay}
      ${currency === undefined ? sql`` : sql`AND p.currency = ${currency}`}
    GROUP BY p.currency ORDER BY p.currency`;
  },
);

export const ownerLevelProgressOf = Effect.fn("AvalonGoals.progress")(function* (
  orgId: AvalonOrgId,
  measure: AvalonGoalMeasure,
  period: {
    readonly start: number;
    readonly until: number;
    readonly startsOn: string;
    readonly untilDay: string;
    readonly currency: string;
    readonly manual: number;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  switch (measure) {
    case "manual":
      return period.manual;
    case "revenue_received": {
      const [row] = yield* ownerLevelReceivedByCurrency(
        orgId,
        period.startsOn,
        period.untilDay,
        period.currency,
      );
      return row?.minor ?? 0;
    }
    case "clients_won": {
      const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM avalon_records r
        WHERE r.org_id = ${orgId} AND r.register_id = 'clients' AND r.state <> 'dropped'
          AND COALESCE(r.category, 'client') = 'client'
          AND r.created_at >= ${period.start} AND r.created_at <= ${period.until}`;
      return row?.count ?? 0;
    }
    case "tasks_done": {
      const [row] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM avalon_records r
        WHERE r.org_id = ${orgId} AND r.register_id = 'work' AND r.state = 'done'
          AND r.closed_at >= ${period.start} AND r.closed_at <= ${period.until}`;
      return row?.count ?? 0;
    }
  }
});

/** A goal's figures as a person or an agent reads them: "₹12,00,000 of ₹40,00,000". */
export const goalFigure = (goal: AvalonGoal, value: number, withUnit = true) =>
  goal.currency === undefined
    ? `${Math.round(value)}${goal.unit === undefined || !withUnit ? "" : ` ${goal.unit}`}`
    : formatMoneyPlain({ minor: roundToWhole(value, goal.currency), currency: goal.currency });

const andList = new Intl.ListFormat("en");

/** One line per goal for a prompt: where it stands against its line. */
export const goalLine = (goal: AvalonGoal) =>
  [
    `${goal.key} ${goal.title}: ${goalFigure(goal, goal.current, false)} of ${goalFigure(goal, goal.target)}`,
    goal.dueOn === null ? null : `by ${goal.dueOn}`,
    goal.state === "done"
      ? "reached"
      : goal.dueOn === null
        ? null
        : `${goalFigure(goal, goal.expected)} expected by now${goal.behind ? ", behind" : ""}`,
    goal.notCounted === undefined
      ? null
      : `plus ${andList.format(goal.notCounted.map((one) => formatMoney(one.received)))} received in other currencies that this goal doesn't count`,
    goal.about === undefined
      ? null
      : `about ${formatMoneyPlain(goal.about.total)} in all (approximate, at ${ratesWords(goal.about)})`,
  ]
    .filter((part) => part !== null)
    .join(", ");

/** A failed read of Avalon's rows reaches a client as Avalon being unavailable, logged here. */
const unavailableOn = (cause: unknown) =>
  Effect.logWarning("Avalon goals read failed", { cause }).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

const isOwnerOf = Effect.fn("AvalonGoals.isOwner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  return yield* theOwner(people, orgId).pipe(
    Effect.as(true),
    Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }),
  );
});

/** Goals for a screen: the owner sees every one; anyone else, those that don't count money. */
export const list = Effect.fn("AvalonGoals.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  if (!people.some((person) => person.orgId === orgId))
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow couldn't find that.",
    });
  const at = yield* Clock.currentTimeMillis;
  const { goals } = yield* goalsNow(orgId, at, { money: yield* isOwnerOf(people, orgId) }).pipe(
    Effect.catchTags({ SqlError: unavailableOn }),
  );
  return { goals, asOf: DateTime.makeUnsafe(at) };
});

/** A Company holder adds a goal, or changes, reaches or drops one. */
export const save = Effect.fn("AvalonGoals.save")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonGoalSaveInput,
) {
  const person = yield* theOwner(people, input.orgId, "company");
  const records = yield* AvalonRecords;
  const zone = yield* ownerZone(input.orgId);
  if (input.dueOn < input.startsOn) return yield* invalid("A goal's date comes after its start.");
  const fields = {
    ...(yield* goalFields(input.orgId, {
      measure: input.measure,
      target: input.target,
      ...(input.current === undefined ? {} : { current: input.current }),
      ...(input.unit === undefined ? {} : { unit: input.unit }),
    })),
    startsOn: input.startsOn,
  };
  const due = { dueAt: endOfDay(input.dueOn, zone), dueAllDay: true };
  const writer = ownerWriter(person);
  const sensitive = isMoneyMeasure(input.measure);
  if (input.key !== undefined) yield* inList(input.orgId, input.key, "goals");
  const row =
    input.key === undefined
      ? (yield* records.create(input.orgId, writer, {
          list: "goals",
          originKey: `owner:${input.clientRequestId}`,
          requestHash: requestHashOf(input),
          title: input.title,
          owner: { _tag: "person", personId: person.personId },
          fields,
          ...due,
          ...(sensitive ? { sensitive: true } : {}),
          ...(input.state === undefined ? {} : { state: input.state }),
        })).row
      : yield* records.update(
          input.orgId,
          writer,
          input.key,
          {
            title: input.title,
            fields,
            ...due,
            ...(sensitive ? { sensitive: true } : {}),
            ...(input.state === undefined ? {} : { state: input.state }),
          },
          input.rev,
        );
  const at = yield* Clock.currentTimeMillis;
  const { goals } = yield* goalsNow(input.orgId, at, {
    money: yield* isOwnerOf(people, input.orgId),
  }).pipe(Effect.catchTags({ SqlError: unavailableOn }));
  const goal = goals.find((one) => one.key === row.key);
  if (goal !== undefined) return goal;
  // A dropped goal leaves the list; answer with what was saved.
  return {
    recordId: AvalonRecordId.make(row.recordId),
    key: row.key,
    title: row.title,
    rev: row.rev,
    state: row.state === "done" || row.state === "open" ? row.state : "dropped",
    measure: input.measure,
    target: 0,
    current: 0,
    expected: 0,
    startsOn: input.startsOn,
    dueOn: input.dueOn,
    behind: false,
  } satisfies AvalonGoal;
});
