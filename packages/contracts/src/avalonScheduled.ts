import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
} from "./avalonChat.ts";
import { CanonicalUtcTimestamp, MemoryItemEvery } from "./avalonLead.ts";
import { AvalonWorkHours } from "./avalonPeople.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import { TimeZone } from "./avalonTime.ts";
import { AvalonTriggerSchedule } from "./avalonTriggers.ts";

export const AvalonScheduledId = avalonEntityId("AvalonScheduledId");
export type AvalonScheduledId = typeof AvalonScheduledId.Type;
const Instant = Schema.toEncoded(CanonicalUtcTimestamp);
const Text = AvalonTrimmedText;
const Person = Schema.Struct({ personId: AvalonPersonId, name: Schema.String });

export const AvalonScheduledRun = Schema.Union([
  Schema.Struct({ at: Instant, outcome: Schema.Literals(["posted", "nothing_new", "handed_off"]) }),
  Schema.Struct({ at: Instant, outcome: Schema.Literal("could_not_run"), reason: Schema.String }),
]);
export type AvalonScheduledRun = typeof AvalonScheduledRun.Type;

export const AvalonScheduledRow = Schema.Struct({
  id: AvalonScheduledId,
  owner: Person,
  title: Schema.String,
  agentRuns: Schema.Boolean,
  completed: Schema.Boolean,
  /**
   * Its time came and a person has to say what happens. `card` is where the viewer answers; null
   * when it is someone else's to answer. Absent from hosts that called such an item completed.
   */
  decision: Schema.optional(
    Schema.Struct({
      card: Schema.NullOr(Schema.Struct({ chatId: AvalonChatId, messageId: AvalonMessageId })),
    }),
  ),
  /** Deleting it leaves a card in chat that offers the viewer Start again. Absent from older hosts. */
  startsAgain: Schema.optional(Schema.Literal(true)),
  agent: Schema.NullOr(Schema.Struct({ agentId: AvalonAgentId, name: Schema.String })),
  destination: Schema.NullOr(Schema.Struct({ chatId: AvalonChatId, name: Schema.String })),
  createdAt: Instant,
  schedule: AvalonTriggerSchedule,
  /**
   * New mail in its person's own mailbox starts it, on the days and hours they said; `schedule` is
   * only how often that is looked for. Sent to that person alone.
   */
  onMail: Schema.optional(Schema.Struct({ when: Schema.optional(AvalonWorkHours) })),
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
  lastRun: Schema.NullOr(AvalonScheduledRun),
  runState: Schema.optional(Schema.Literals(["starting", "running"])),
  can: Schema.Struct({
    pause: Schema.Boolean,
    resume: Schema.Boolean,
    delete: Schema.Boolean,
    runNow: Schema.Boolean,
    edit: Schema.Boolean,
  }),
});
export type AvalonScheduledRow = typeof AvalonScheduledRow.Type;

export const AvalonScheduledListInput = Schema.Struct({
  orgId: AvalonOrgId,
  scope: Schema.Literals(["mine", "everyone"]),
});
export type AvalonScheduledListInput = typeof AvalonScheduledListInput.Type;
export const AvalonScheduledList = Schema.Struct({
  items: Schema.Array(AvalonScheduledRow),
  canListEveryone: Schema.Boolean,
  allowance: Schema.Struct({
    usedToday: NonNegativeInt,
    cap: NonNegativeInt,
    resetsAt: Instant,
    // False when the host enforces no daily run ceiling; absent from a host that predates it.
    limited: Schema.optional(Schema.Boolean),
  }),
});
export type AvalonScheduledList = typeof AvalonScheduledList.Type;

export const AvalonScheduledKey = Schema.Struct({ orgId: AvalonOrgId, id: AvalonScheduledId });
export type AvalonScheduledKey = typeof AvalonScheduledKey.Type;
export const AvalonScheduledDetail = Schema.Struct({
  item: AvalonScheduledRow,
  words: Schema.String,
  runs: Schema.Array(AvalonScheduledRun).check(Schema.isMaxLength(5)),
});
export type AvalonScheduledDetail = typeof AvalonScheduledDetail.Type;
export const AvalonScheduledPause = AvalonScheduledKey.mapFields((fields) => ({
  ...fields,
  note: Schema.optional(Text.check(Schema.isMaxLength(240))),
}));
export type AvalonScheduledPause = typeof AvalonScheduledPause.Type;
export const AvalonScheduledEdit = AvalonScheduledKey.mapFields((fields) => ({
  ...fields,
  title: Text.check(Schema.isMaxLength(200)),
  words: Text.check(Schema.isMaxLength(8_000)),
  /** Left out for one that new mail starts (`onMail`): it keeps the days and hours it has. */
  every: Schema.optional(MemoryItemEvery),
  around: Schema.optional(Schema.Boolean),
}));
export type AvalonScheduledEdit = typeof AvalonScheduledEdit.Type;

const ScheduledError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonScheduledRpcs = [
  Rpc.make("avalon.scheduled.list", {
    payload: AvalonScheduledListInput,
    success: AvalonScheduledList,
    error: ScheduledError,
  }),
  Rpc.make("avalon.scheduled.get", {
    payload: AvalonScheduledKey,
    success: AvalonScheduledDetail,
    error: ScheduledError,
  }),
  Rpc.make("avalon.scheduled.pause", { payload: AvalonScheduledPause, error: ScheduledError }),
  Rpc.make("avalon.scheduled.resume", { payload: AvalonScheduledKey, error: ScheduledError }),
  Rpc.make("avalon.scheduled.delete", { payload: AvalonScheduledKey, error: ScheduledError }),
  Rpc.make("avalon.scheduled.runNow", { payload: AvalonScheduledKey, error: ScheduledError }),
  Rpc.make("avalon.scheduled.edit", { payload: AvalonScheduledEdit, error: ScheduledError }),
] as const;
