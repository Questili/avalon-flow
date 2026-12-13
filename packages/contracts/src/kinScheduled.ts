import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinAgentId, KinChatError, KinChatId, KinOrgId, KinPersonId } from "./kinChat.ts";
import { CanonicalUtcTimestamp, MemoryItemEvery } from "./kinLead.ts";
import { kinEntityId } from "./kinSchemas.ts";
import { TimeZone } from "./kinTime.ts";
import { KinTriggerSchedule } from "./kinTriggers.ts";

export const KinScheduledId = kinEntityId("KinScheduledId");
export type KinScheduledId = typeof KinScheduledId.Type;
const Instant = Schema.toEncoded(CanonicalUtcTimestamp);
const Text = KinTrimmedText;
const Person = Schema.Struct({ personId: KinPersonId, name: Schema.String });

export const KinScheduledRun = Schema.Union([
  Schema.Struct({ at: Instant, outcome: Schema.Literals(["posted", "nothing_new", "handed_off"]) }),
  Schema.Struct({ at: Instant, outcome: Schema.Literal("could_not_run"), reason: Schema.String }),
]);
export type KinScheduledRun = typeof KinScheduledRun.Type;

export const KinScheduledRow = Schema.Struct({
  id: KinScheduledId,
  owner: Person,
  title: Schema.String,
  agentRuns: Schema.Boolean,
  completed: Schema.Boolean,
  agent: Schema.NullOr(Schema.Struct({ agentId: KinAgentId, name: Schema.String })),
  destination: Schema.NullOr(Schema.Struct({ chatId: KinChatId, name: Schema.String })),
  createdAt: Instant,
  schedule: KinTriggerSchedule,
  /** The fixed time is a target; nextAt is the window opening unless waiting for allowance. */
  around: Schema.optional(Schema.Boolean),
  timeZone: TimeZone,
  nextAt: Schema.NullOr(Instant),
  waitsUntil: Schema.NullOr(Instant),
  pause: Schema.NullOr(
    Schema.Struct({
      by: Schema.NullOr(Person),
      note: Schema.NullOr(Schema.String),
    }),
  ),
  lastRun: Schema.NullOr(KinScheduledRun),
  runState: Schema.optional(Schema.Literals(["starting", "running"])),
  can: Schema.Struct({
    pause: Schema.Boolean,
    resume: Schema.Boolean,
    delete: Schema.Boolean,
    runNow: Schema.Boolean,
    edit: Schema.Boolean,
  }),
});
export type KinScheduledRow = typeof KinScheduledRow.Type;

export const KinScheduledListInput = Schema.Struct({
  orgId: KinOrgId,
  scope: Schema.Literals(["mine", "everyone"]),
});
export type KinScheduledListInput = typeof KinScheduledListInput.Type;
export const KinScheduledList = Schema.Struct({
  items: Schema.Array(KinScheduledRow),
  canListEveryone: Schema.Boolean,
  allowance: Schema.Struct({
    usedToday: NonNegativeInt,
    cap: NonNegativeInt,
    resetsAt: Instant,
    // False when the host enforces no daily run ceiling; absent from a host that predates it.
    limited: Schema.optional(Schema.Boolean),
  }),
});
export type KinScheduledList = typeof KinScheduledList.Type;

export const KinScheduledKey = Schema.Struct({ orgId: KinOrgId, id: KinScheduledId });
export type KinScheduledKey = typeof KinScheduledKey.Type;
export const KinScheduledDetail = Schema.Struct({
  item: KinScheduledRow,
  words: Schema.String,
  runs: Schema.Array(KinScheduledRun).check(Schema.isMaxLength(5)),
});
export type KinScheduledDetail = typeof KinScheduledDetail.Type;
export const KinScheduledPause = KinScheduledKey.mapFields((fields) => ({
  ...fields,
  note: Schema.optional(Text.check(Schema.isMaxLength(240))),
}));
export type KinScheduledPause = typeof KinScheduledPause.Type;
export const KinScheduledEdit = KinScheduledKey.mapFields((fields) => ({
  ...fields,
  title: Text.check(Schema.isMaxLength(200)),
  words: Text.check(Schema.isMaxLength(8_000)),
  every: MemoryItemEvery,
  around: Schema.optional(Schema.Boolean),
}));
export type KinScheduledEdit = typeof KinScheduledEdit.Type;

const ScheduledError = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
export const KinScheduledRpcs = [
  Rpc.make("kin.scheduled.list", {
    payload: KinScheduledListInput,
    success: KinScheduledList,
    error: ScheduledError,
  }),
  Rpc.make("kin.scheduled.get", {
    payload: KinScheduledKey,
    success: KinScheduledDetail,
    error: ScheduledError,
  }),
  Rpc.make("kin.scheduled.pause", { payload: KinScheduledPause, error: ScheduledError }),
  Rpc.make("kin.scheduled.resume", { payload: KinScheduledKey, error: ScheduledError }),
  Rpc.make("kin.scheduled.delete", { payload: KinScheduledKey, error: ScheduledError }),
  Rpc.make("kin.scheduled.runNow", { payload: KinScheduledKey, error: ScheduledError }),
  Rpc.make("kin.scheduled.edit", { payload: KinScheduledEdit, error: ScheduledError }),
] as const;
