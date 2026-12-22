import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonLabelText } from "./avalonChat.ts";
import { AvalonListsResult as CurrentLists } from "./avalonFinance.ts";
import { CanonicalUtcTimestamp } from "./avalonLead.ts";
import { AvalonCurrency, AvalonDay, AvalonListFieldKey, AvalonListId } from "./avalonMoney.ts";
import {
  AVALON_PULSE_LATER_SENSES,
  AvalonGoalsResult as CurrentGoals,
  AvalonPulseActor,
  AvalonPulseAside,
  AvalonPulseHandled,
  AvalonPulseOutline,
  AvalonPulseScreenRead as CurrentPulse,
  AvalonPulseThresholdSource,
  AvalonPulseWake,
} from "./avalonPulse.ts";
import { AvalonRecordId, AvalonRecordKey, AvalonRecordState } from "./avalonWork.ts";

// Previous wire schemas frozen from 71b9271c8b86fbdf1646cfb9e5a83bb7e0737940 (shared primitives unchanged).
const AvalonListFieldType = Schema.Literals([
  "text",
  "choice",
  "date",
  "person",
  "link",
  "money",
  "file",
]);

const Label = AvalonLabelText.check(Schema.isMaxLength(60));

const AvalonListField = Schema.Struct({
  key: AvalonListFieldKey,
  label: Label,
  type: AvalonListFieldType,
  choices: Schema.optional(Schema.Array(Label).check(Schema.isMaxLength(30))),
  link: Schema.optional(Schema.Literals(["clients", "projects"])),
  sensitive: Schema.Boolean,
  retired: Schema.optional(Schema.Literal(true)),
});

const AvalonStateLabels = Schema.Struct({
  open: Schema.optional(Label),
  doing: Schema.optional(Label),
  waiting: Schema.optional(Label),
  done: Schema.optional(Label),
  dropped: Schema.optional(Label),
});

const AvalonNumberingRule = Schema.Struct({
  prefix: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,8}$/)),
  series: Schema.Literals(["financial_year", "running"]),
  width: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(6)),
});

const AvalonListDefinition = Schema.Struct({
  list: AvalonListId,
  name: Label,
  prefix: Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9]{0,5}$/)),
  builtIn: Schema.Boolean,
  states: Schema.Array(AvalonRecordState),
  stateLabels: AvalonStateLabels,
  defaultState: AvalonRecordState,
  categories: Schema.Array(Label),
  categoryLabels: Schema.optional(Schema.Record(Schema.String, Label)),
  fields: Schema.Array(AvalonListField),
  sensitive: Schema.Boolean,
  amount: Schema.Boolean,
  currency: AvalonCurrency,
  payments: Schema.optional(Schema.Literal(true)),
  dueLabel: Schema.optional(Label),
  dateLabel: Schema.optional(Label),
  numbering: Schema.optional(AvalonNumberingRule),
  archivedAt: Schema.NullOr(IsoDateTime),
  rev: NonNegativeInt,
  open: NonNegativeInt,
});

const AvalonListsResult = Schema.Struct({ lists: Schema.Array(AvalonListDefinition) });

const AVALON_GOAL_MEASURES = ["revenue_received", "clients_won", "tasks_done", "manual"] as const;

const AvalonGoalMeasure = Schema.Literals(AVALON_GOAL_MEASURES);

const AvalonGoal = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  title: Schema.String,
  rev: NonNegativeInt,
  state: Schema.Literals(["open", "done", "dropped"]),
  measure: AvalonGoalMeasure,
  currency: Schema.optional(AvalonCurrency),
  unit: Schema.optional(Schema.String),
  target: Schema.Finite,
  current: Schema.Finite,
  expected: Schema.Finite,
  startsOn: AvalonDay,
  dueOn: Schema.NullOr(AvalonDay),
  behind: Schema.Boolean,
});

const AvalonGoalsResult = Schema.Struct({
  goals: Schema.Array(AvalonGoal),
  asOf: CanonicalUtcTimestamp,
});

const AVALON_PULSE_SENSES = [
  "task_late",
  "task_due_soon",
  "task_stalled",
  "waiting_long",
  "theirs_late",
  "to_confirm",
  "invoice_overdue",
  "quote_unanswered",
  "retainer_due",
  "renewal_due",
  "budget_over",
  "budget_near",
  "worker_failed",
  "task_stuck",
  "work_held",
  "client_quiet",
  "client_cold",
  "client_waiting_on_us",
  "goal_behind",
  "pr_open_long",
  "pr_failing",
  "pr_review_waiting",
  "pr_ready",
  "milestone_late",
  "milestone_at_risk",
  "project_no_plan",
  "project_quiet",
  "spec_changed",
  "meeting_passed",
  "meeting_soon",
  "holder_removed",
  "statement_missing",
  "deal_no_next_step",
  "deal_quiet",
  "deal_date_passed",
] as const;

const AvalonPulseSense = Schema.Literals(AVALON_PULSE_SENSES);

const AvalonPulseFamily = Schema.Literals(["work", "money", "system", "goals", "code"]);

const AvalonPulseFact = Schema.Struct({
  sense: AvalonPulseSense,
  family: AvalonPulseFamily,
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  subject: Schema.Struct({
    kind: Schema.Literals(["record", "worker", "task", "budget", "agent", "pull_request", "bank"]),
    key: TrimmedNonEmptyString,
    title: Schema.String.check(Schema.isMaxLength(280)),
    recordId: Schema.optional(AvalonRecordId),
    number: Schema.optional(TrimmedNonEmptyString),
  }),
  scope: Schema.Struct({
    projectKey: Schema.optional(Schema.String),
    projectTitle: Schema.optional(Schema.String),
    clientKey: Schema.optional(Schema.String),
    clientTitle: Schema.optional(Schema.String),
  }),
  since: CanonicalUtcTimestamp,
  measure: Schema.optional(
    Schema.Struct({
      value: Schema.Finite,
      unit: Schema.Literals(["hours", "days", "percent", "count"]),
      threshold: Schema.Finite,
      from: AvalonPulseThresholdSource,
    }),
  ),
  consequence: Schema.String.check(Schema.isMaxLength(500)),
  actor: AvalonPulseActor,
  sensitive: Schema.Boolean,
  wake: AvalonPulseWake,
  handled: Schema.NullOr(AvalonPulseHandled),
  stage: Schema.optional(Schema.Literals(["heads_up", "draft"])),
  aside: Schema.optional(AvalonPulseAside),
});

const AvalonPulseRead = Schema.Struct({
  asOf: CanonicalUtcTimestamp,
  total: NonNegativeInt,
  facts: Schema.Array(AvalonPulseFact),
  setAside: Schema.optional(Schema.Array(AvalonPulseAside)),
});

const AvalonPulseScreenRead = Schema.Struct({
  ...AvalonPulseRead.fields,
  outline: Schema.optional(AvalonPulseOutline),
  tasksNeedsYou: Schema.optional(NonNegativeInt),
});

const decodeCurrentLists = Schema.decodeUnknownSync(CurrentLists);
const decodePreviousLists = Schema.decodeUnknownSync(AvalonListsResult);
const decodeCurrentGoals = Schema.decodeUnknownSync(CurrentGoals);
const decodePreviousGoals = Schema.decodeUnknownSync(AvalonGoalsResult);
const decodeCurrentPulse = Schema.decodeUnknownSync(CurrentPulse);
const decodePreviousPulse = Schema.decodeUnknownSync(AvalonPulseScreenRead);

const asOf = "2026-11-22T00:00:00.000Z";

it("reads downgraded list definitions but rejects a raw number field on old clients", () => {
  const list = {
    list: "stock",
    name: "Stock",
    prefix: "ST",
    builtIn: false,
    states: ["open"],
    stateLabels: {},
    defaultState: "open",
    categories: [],
    sensitive: false,
    amount: false,
    currency: "USD",
    archivedAt: null,
    rev: 1,
    open: 0,
  };
  const field = { key: "count", label: "Count", sensitive: false };
  const raw = { lists: [{ ...list, fields: [{ ...field, type: "number" }] }] };
  const legacy = { lists: [{ ...list, fields: [{ ...field, type: "text" }] }] };
  expect(decodeCurrentLists(raw)).toEqual(raw);
  expect(() => decodePreviousLists(raw)).toThrow();
  expect(decodePreviousLists(legacy)).toEqual(legacy);
  const done = { lists: [{ ...legacy.lists[0], canArchive: false }] };
  expect(decodeCurrentLists(done)).toEqual(done);
  expect(decodePreviousLists(done)).toEqual(legacy);
  // The bank register's mark and singular noun are new: an older client reads the list without them.
  const bank = { lists: [{ ...legacy.lists[0], bankRegister: true, noun: "bank transaction" }] };
  expect(decodeCurrentLists(bank)).toEqual(bank);
  expect(decodePreviousLists(bank)).toEqual(legacy);
});

it("keeps number goals readable as manual goals", () => {
  const wire = {
    asOf,
    goals: [
      {
        recordId: "goal-1",
        key: "G-1",
        title: "Stock count",
        rev: 1,
        state: "open",
        measure: "manual",
        unit: "units",
        target: 20,
        current: 12,
        expected: 10,
        startsOn: "2026-11-22",
        dueOn: null,
        behind: false,
      },
    ],
  };
  expect(decodePreviousGoals(wire)).toEqual(decodeCurrentGoals(wire));
});

it("keeps new pulse facts out of an unannounced screen answer", () => {
  const fact = {
    subject: { kind: "record", key: "ST-1", title: "Stock take" },
    scope: {},
    since: asOf,
    consequence: "Stock take needs attention",
    actor: { _tag: "owner" },
    sensitive: false,
    wake: "sweep",
    handled: null,
  };
  const facts = [
    { ...fact, key: "task_late:ST-1", sense: "task_late", family: "work" },
    { ...fact, key: "number_off:ST-1", sense: "number_off", family: "goals" },
    { ...fact, key: "number_stale:ST-1", sense: "number_stale", family: "goals" },
    { ...fact, key: "entry_late:ST-1", sense: "entry_late", family: "work" },
    { ...fact, key: "entry_check:ST-1", sense: "entry_check", family: "work" },
  ];
  const later = new Set<string>(AVALON_PULSE_LATER_SENSES);
  const legacyFacts = facts.filter(({ sense }) => !later.has(sense));
  const wire = { asOf, total: legacyFacts.length, facts: legacyFacts };
  expect(decodePreviousPulse(wire).facts.map(({ sense }) => sense)).toEqual(["task_late"]);
  expect(decodeCurrentPulse({ asOf, total: facts.length, facts }).facts).toHaveLength(5);
});
