import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { CanonicalUtcTimestamp } from "./kinLead.ts";
import {
  KIN_PULSE_LATER_SENSES,
  KinPulseActor,
  KinPulseAside,
  KinPulseHandled,
  KinPulseOutline,
  KinPulseScreenRead as CurrentPulse,
  KinPulseThresholdSource,
  KinPulseWake,
} from "./kinPulse.ts";
import { KinRecordId } from "./kinWork.ts";

const KIN_PULSE_SENSES = [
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

const KinPulseSense = Schema.Literals(KIN_PULSE_SENSES);

const KinPulseFamily = Schema.Literals(["work", "money", "system", "goals", "code"]);

const KinPulseFact = Schema.Struct({
  sense: KinPulseSense,
  family: KinPulseFamily,
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  subject: Schema.Struct({
    kind: Schema.Literals(["record", "worker", "task", "budget", "agent", "pull_request", "bank"]),
    key: TrimmedNonEmptyString,
    title: Schema.String.check(Schema.isMaxLength(280)),
    recordId: Schema.optional(KinRecordId),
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
      from: KinPulseThresholdSource,
    }),
  ),
  consequence: Schema.String.check(Schema.isMaxLength(500)),
  actor: KinPulseActor,
  sensitive: Schema.Boolean,
  wake: KinPulseWake,
  handled: Schema.NullOr(KinPulseHandled),
  stage: Schema.optional(Schema.Literals(["heads_up", "draft"])),
  aside: Schema.optional(KinPulseAside),
});

const KinPulseRead = Schema.Struct({
  asOf: CanonicalUtcTimestamp,
  total: NonNegativeInt,
  facts: Schema.Array(KinPulseFact),
  setAside: Schema.optional(Schema.Array(KinPulseAside)),
});

const KinPulseScreenRead = Schema.Struct({
  ...KinPulseRead.fields,
  outline: Schema.optional(KinPulseOutline),
  tasksNeedsYou: Schema.optional(NonNegativeInt),
});
const decodeCurrentPulse = Schema.decodeUnknownSync(CurrentPulse);
const decodePreviousPulse = Schema.decodeUnknownSync(KinPulseScreenRead);

const asOf = "2026-11-22T00:00:00.000Z";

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
  const later = new Set<string>(KIN_PULSE_LATER_SENSES);
  const legacyFacts = facts.filter(({ sense }) => !later.has(sense));
  const wire = { asOf, total: legacyFacts.length, facts: legacyFacts };
  expect(decodePreviousPulse(wire).facts.map(({ sense }) => sense)).toEqual(["task_late"]);
  expect(decodeCurrentPulse({ asOf, total: facts.length, facts }).facts).toHaveLength(5);
});
