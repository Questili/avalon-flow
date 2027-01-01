import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonChatError,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonLead,
  type AvalonMemoryItemId,
  type MemoryItemEvery,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { directChatWith } from "./deferralOrigin.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { Memory } from "../memory/Memory.ts";
import { ensureLeadProject, leadProjectId } from "../lead/leadProject.ts";
import { LOOSE_BEFORE_MINUTES, type OwnClock, windowStart } from "./ownClock.ts";
import { type NativeTask, readNativeTask, scheduleState } from "./scheduleLive.ts";
import { HOUR_MS } from "../durations.ts";
import { encodeWish, type OnMail, tendWishes, wishOf } from "./mailWish.ts";
import { isStrayAvalonTask, AVALON_COMMAND_PREFIX, AVALON_TASK_PREFIX } from "./taskIds.ts";
import { scheduledMoved } from "../scheduled/wait.ts";
import { teammateScheduleSql } from "../scheduled/personal.ts";
import { PRIVATE_SCHEDULE_TITLE } from "../scheduled/rows.ts";
import { validZone } from "../runtime/NotificationPolicy.ts";
import { ownerZone } from "../work/recordRows.ts";

export { type NativeTask, readNativeTask, runnable } from "./scheduleLive.ts";

const commandIdOf = (orgId: AvalonOrgId, scheduleId: string) =>
  CommandId.make(`${AVALON_COMMAND_PREFIX}schedule:${orgId}:${scheduleId}`);
// Upstream names a task created by commandId `scheduled-task:${commandId}`.
export const scheduleTaskId = (orgId: AvalonOrgId, scheduleId: string) =>
  ScheduledTaskId.make(`scheduled-task:${commandIdOf(orgId, scheduleId)}`);

export { LOOSE_BEFORE_MINUTES };
export const LOOSE_AFTER_MINUTES = 20;

/** The instant a time of day ("09:55") falls on, on the day `ms` is in `zone`. */
export const timeOnDayOf = (ms: number, zone: string, time: string) => {
  const [hour, minute] = time.split(":").map(Number);
  return DateTime.toEpochMillis(
    DateTime.setParts(DateTime.makeZonedUnsafe(ms, { timeZone: zone }), {
      hour: hour!,
      minute: minute!,
      second: 0,
      millisecond: 0,
    }),
  );
};
/** When a loose slot's window opens on the day `ms` falls on in `zone`. */
export const looseWindowStartAt = (ms: number, zone: string, looseAt: string) =>
  timeOnDayOf(ms, zone, windowStart(looseAt));

/** Minutes from a loose window's start to its end: fewer when midnight cuts off its start. */
export const looseSpanMinutes = (at: string) => {
  const [hours, minutes] = at.split(":").map(Number);
  return Math.min(LOOSE_BEFORE_MINUTES, hours! * 60 + minutes!) + LOOSE_AFTER_MINUTES;
};

/** The zone native `fixed_time` schedules are read in: the host's, not the owner's. */
export const hostTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const promptSha256 = (prompt: string) =>
  Digest.Digest.pipe(
    Effect.flatMap((digest) => digest.digest(Digest.sha256, new TextEncoder().encode(prompt))),
    Effect.map(Hex.encode),
    Effect.provide(NodeCrypto.layer),
  );

const Every = Schema.Struct({ at: Schema.String, days: Schema.Array(Schema.Number) });
/**
 * The time as it was said, the zone it was said in (absent on rows saved before it was kept:
 * `anchorZone`'s then), whether that zone is the schedule's own whoever's zone changes
 * (`scheduleZone`), and the host time Avalon last wrote for it.
 */
const OwnerTime = Schema.fromJsonString(
  Schema.Struct({
    ...Every.fields,
    zone: Schema.optional(Schema.String),
    named: Schema.optional(Schema.Boolean),
    host: Every,
  }),
);
export const decodeOwnerTime = Schema.decodeUnknownOption(OwnerTime);
const encodeOwnerTime = Schema.encodeEffect(OwnerTime);
const encodeWords = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ title: Schema.String, prompt: Schema.String })),
);
/** The zone a schedule was set in by name ("15:00 Berlin"), which it keeps wherever its person is. */
export const namedZone = (ownerTime: string | null) => {
  const own = ownerTime === null ? undefined : Option.getOrUndefined(decodeOwnerTime(ownerTime));
  return own?.named === true ? validZone(own.zone) : undefined;
};

export interface AvalonSchedule {
  readonly taskId: ScheduledTaskId;
  readonly orgId: AvalonOrgId;
  readonly scheduleId: AvalonMemoryItemId;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
  readonly sourceEvent: string;
  readonly saidBy: string;
  readonly audience: "owner_only" | "shared";
  readonly contentSha256: string;
  readonly inboxThreadId: ThreadId;
  readonly askedSha256: string | null;
  readonly pendingEnabled: number | null;
  readonly runNowAt: number | null;
  readonly deletedAt: number | null;
  /** The time the owner said for a loose schedule ("around 15:30"); the native task runs earlier. */
  readonly looseAt: string | null;
  /** Its runs are pulse check-ins, not its prompt run as a task. */
  readonly checkIn: number;
  /** Set in Settings: `OwnerTime` as JSON. */
  readonly ownerTime: string | null;
  /** Set in a turn private to this person: anyone else reads only that it exists. */
  readonly privateTo: string | null;
  /** New mail in their own mailbox starts it, not a time: `MailWish` as JSON. */
  readonly ownMail: string | null;
  readonly createdAt: number;
}

const COLUMNS = `task_id AS "taskId", org_id AS "orgId", schedule_id AS "scheduleId",
  agent_id AS "agentId", chat_id AS "chatId", source_event AS "sourceEvent", said_by AS "saidBy",
  audience, content_sha256 AS "contentSha256", inbox_thread_id AS "inboxThreadId",
  asked_sha256 AS "askedSha256", pending_enabled AS "pendingEnabled", run_now_at AS "runNowAt",
  deleted_at AS "deletedAt", loose_at AS "looseAt", check_in AS "checkIn",
  owner_time_json AS "ownerTime", private_to AS "privateTo",
  own_mail_json AS "ownMail", created_at AS "createdAt"`;

const directSource = (orgId: AvalonOrgId, itemId: string) =>
  `${STORED_ID.settings}scheduled:${orgId}:${itemId}`;

/**
 * The zone a schedule's times are said and kept in: its person's own. A teammate's own schedule
 * reaches them (`personId` before it is saved); any other, its agent's owner. Unset or invalid,
 * the company's.
 */
export const anchorZone = Effect.fn("AvalonSchedules.anchorZone")(function* (
  orgId: AvalonOrgId,
  row: {
    readonly agentId?: string | undefined;
    readonly scheduleId?: string | undefined;
    readonly personId?: string | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ zone: string | null }>`SELECT p.time_zone AS zone
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = COALESCE(${row.personId ?? null},
      (SELECT s.said_by FROM avalon_schedules s WHERE s.org_id = ${orgId}
        AND s.schedule_id = ${row.scheduleId ?? null} AND ${teammateScheduleSql(sql)}),
      (SELECT a.owner_person_id FROM avalon_agents a WHERE a.org_id = ${orgId}
        AND a.agent_id = ${row.agentId ?? null}))`;
  return validZone(found?.zone) ?? (yield* ownerZone(orgId));
});

/** The zone a saved schedule keeps its time in: the one it was set in by name, else `anchorZone`. */
export const scheduleZone = (
  orgId: AvalonOrgId,
  row: Pick<AvalonSchedule, "agentId" | "scheduleId" | "ownerTime">,
) => {
  const named = namedZone(row.ownerTime);
  return named === undefined ? anchorZone(orgId, row) : Effect.succeed(named);
};

export const directScheduledWords = Effect.fn("AvalonSchedules.directWords")(function* (
  sql: SqlClient.SqlClient,
  row: Pick<
    AvalonSchedule,
    "orgId" | "scheduleId" | "sourceEvent" | "saidBy" | "agentId" | "chatId" | "audience"
  >,
) {
  if (row.audience !== "owner_only" || row.sourceEvent !== directSource(row.orgId, row.scheduleId))
    return false;
  const direct = yield* directChatWith(sql, row.orgId, row.saidBy, row.agentId);
  if (direct !== row.chatId) return false;
  const [other] = yield* sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${row.orgId}
    AND chat_id = ${direct} AND principal_kind = 'person' AND left_at IS NULL
    AND person_id <> ${row.saidBy} ORDER BY member_id LIMIT 1`;
  return other === undefined;
});

export const readSchedule = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, scheduleId: string) =>
  sql<AvalonSchedule>`SELECT ${sql.literal(COLUMNS)} FROM avalon_schedules
    WHERE org_id = ${orgId} AND schedule_id = ${scheduleId}`.pipe(Effect.map((rows) => rows[0]));
export const readScheduleByTask = (sql: SqlClient.SqlClient, taskId: string) =>
  sql<AvalonSchedule>`SELECT ${sql.literal(COLUMNS)} FROM avalon_schedules
    WHERE task_id = ${taskId}`.pipe(Effect.map((rows) => rows[0]));
export const listSchedules = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql<AvalonSchedule>`SELECT ${sql.literal(COLUMNS)} FROM avalon_schedules
    WHERE org_id = ${orgId} ORDER BY task_id`;

export const listScheduleStates = Effect.fn("AvalonScheduleLive.list")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  scheduleId?: string,
) {
  const rows = yield* sql<
    AvalonSchedule &
      ({ hasNativeTask: 0 } | (NativeTask & { hasNativeTask: 1 })) & {
        configuredOn: number;
        setupMissing: number;
        live: number;
        ownerPersonId: string | null;
        nextRunAt: string | null;
      }
  >`SELECT ${sql.literal(COLUMNS)}, has_native_task AS "hasNativeTask",
      configured_on AS "configuredOn", setup_missing AS "setupMissing", live, owner_person_id AS "ownerPersonId",
      title, prompt, native_enabled AS enabled, project_id AS "projectId", thread_id AS "threadId",
      thread_mode AS "threadMode", schedule_type AS "scheduleType", time_of_day AS "timeOfDay",
      weekdays, next_run_at AS "nextRunAt"
      FROM (${scheduleState(sql)}) WHERE org_id = ${orgId}
      ${scheduleId === undefined ? sql`` : sql`AND schedule_id = ${scheduleId}`}
      ORDER BY task_id`;
  return rows.map((row) => ({
    row,
    task: row.hasNativeTask === 1 ? row : undefined,
    on: row.configuredOn === 1,
    live: row.live === 1,
    setupMissing: row.setupMissing === 1,
    nextRunAt: row.nextRunAt,
    ownerPersonId: row.ownerPersonId,
  }));
});

/** Still loose: changed on T3's screen since, it is exact again at the time shown there. */
export const isAround = (task: Pick<NativeTask, "timeOfDay">, looseAt: string | null) =>
  looseAt !== null && windowStart(looseAt) === task.timeOfDay;

/** The native schedule as the card shows it; undefined for a shape Avalon never saves. */
export const everyOf = (
  task: Pick<NativeTask, "scheduleType" | "timeOfDay" | "weekdays">,
  looseAt: string | null = null,
): MemoryItemEvery | undefined => {
  if (task.scheduleType !== "fixed_time" || task.timeOfDay === null) return undefined;
  const days: unknown = task.weekdays === null ? null : JSON.parse(task.weekdays);
  return {
    at: looseAt !== null && isAround(task, looseAt) ? looseAt : task.timeOfDay,
    days: Array.isArray(days) && days.length > 0 ? days.map(Number) : [0, 1, 2, 3, 4, 5, 6],
  };
};

/**
 * A schedule's own time and zone, while its task still runs where Avalon put it. Undefined for one
 * kept only on the host's clock, or moved on T3's screen since.
 */
export const ownClockOf = (
  row: Pick<AvalonSchedule, "ownerTime" | "looseAt">,
  task: Pick<NativeTask, "scheduleType" | "timeOfDay" | "weekdays">,
): OwnClock | undefined => {
  const own =
    row.ownerTime === null ? undefined : Option.getOrUndefined(decodeOwnerTime(row.ownerTime));
  const host = everyOf(task, row.looseAt);
  return own?.zone === undefined ||
    host === undefined ||
    own.host.at !== host.at ||
    own.host.days.join() !== host.days.join()
    ? undefined
    : {
        own: { at: own.at, days: own.days },
        zone: own.zone,
        host,
        around: isAround(task, row.looseAt),
      };
};

/** Disables each enabled stray in `tasks` through T3's service; returns the ids it disabled. */
export const disableStrayTasks = Effect.fn("AvalonSchedules.disableStrayTasks")(function* (
  tasks: ReadonlyArray<{ readonly id: ScheduledTaskId; readonly enabled: boolean }>,
) {
  const sql = yield* SqlClient.SqlClient;
  const service = yield* ScheduledTaskService.ScheduledTaskService;
  const disabled: ScheduledTaskId[] = [];
  for (const task of tasks) {
    if (!task.enabled || !task.id.startsWith(AVALON_TASK_PREFIX)) continue;
    yield* readScheduleByTask(sql, task.id).pipe(
      Effect.flatMap((source) =>
        isStrayAvalonTask(task.id, source !== undefined)
          ? service
              .setEnabled({ id: task.id, enabled: false })
              .pipe(
                Effect.andThen(Effect.logWarning("Avalon stray scheduled task disabled")),
                Effect.andThen(Effect.sync(() => disabled.push(task.id))),
              )
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon stray scheduled task not disabled", Cause.pretty(cause)),
      ),
      Effect.annotateLogs({ scheduledTaskId: task.id }),
    );
  }
  return disabled;
});

/** Its first pass cleans strays at start-up; each later change catches one whose run was refused. */
export const watchStrayTasks = Effect.fn("AvalonSchedules.watchStrayTasks")(function* () {
  const service = yield* ScheduledTaskService.ScheduledTaskService;
  yield* service.subscribeList().pipe(
    Stream.runForEach((list) => disableStrayTasks(list.tasks)),
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon stray scheduled task watch stopped", Cause.pretty(cause)),
    ),
  );
});

const decodeModel = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonLead.fields.model));
const decodeUpsert = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export interface SaveInput {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly scheduleId: AvalonMemoryItemId;
  /** True changes an existing schedule in place: same native task, same card. */
  readonly existing: boolean;
  readonly startPaused?: boolean | undefined;
  readonly chatId: AvalonChatId;
  /** 'shared': set for the chat it was asked in, so it runs there (`sharedChatOf`). */
  readonly audience?: "shared" | undefined;
  readonly sourceEvent: string;
  readonly saidBy: string;
  readonly title: string;
  readonly prompt: string;
  /** When it runs, or that new mail in its person's own mailbox starts it (`mailWish.ts`). */
  readonly every: MemoryItemEvery | OnMail;
  /** Fires once somewhere around `every.at`, a different minute each day. */
  readonly around?: boolean | undefined;
  readonly checkIn?: boolean | undefined;
  /**
   * A change of time or days only: the wording the owner approved and any edit waiting for his
   * confirm stay as they are, so this save approves no wording.
   */
  readonly keepWording?: true | undefined;
  /**
   * Its person's own time it was set at, and the zone that was in, kept so a clock change moves
   * `every` and not that.
   */
  readonly ownerTime?:
    | (MemoryItemEvery & {
        readonly zone?: string | undefined;
        /** That zone was named with the time, or isn't its person's: it stays (`scheduleZone`). */
        readonly named?: boolean | undefined;
      })
    | undefined;
  /** The person who confirmed it just asked for it to run: a pause, from any screen, ends. */
  readonly resume?: true | undefined;
  /** Set in a turn private to this person: anyone else sees only that it exists (`private_to`). */
  readonly privateTo?: string | undefined;
  readonly now: number;
}

export class AvalonSchedules extends Context.Service<
  AvalonSchedules,
  {
    /** Saves the native task, then the row that authorises its runs. */
    readonly save: (input: SaveInput) => Effect.Effect<void, AvalonChatError>;
    /** Deletes the native task, then marks its row deleted; a row left alone fires nothing. */
    readonly cancel: (
      orgId: AvalonOrgId,
      scheduleId: string,
    ) => Effect.Effect<void, AvalonChatError>;
    /** Applies this org's pause, resume and delete taps to the native tasks. */
    readonly applyTaps: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonChatError>;
  }
>()("t3/avalon/triggers/avalonSchedules") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const launcher = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const runtime = Option.all({
    memory: yield* Effect.serviceOption(Memory),
    projects: yield* Effect.serviceOption(ProjectService),
  });
  const sqlError = toPersistenceSqlError("AvalonSchedules");
  const failed = (message: string) => (cause: unknown) =>
    Effect.logWarning(`Avalon schedule: ${message}`, { cause }).pipe(
      Effect.andThen(Effect.fail(invalid(`${message} Try again in a moment.`))),
    );

  /** The archived thread a run records against, so no thread shows in the sidebar. */
  const inboxThread = Effect.fn("AvalonSchedules.inboxThread")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    projectId: ProjectId,
    modelSelection: ScheduledTaskUpsertInput["modelSelection"],
  ) {
    const launched = yield* launcher.launch({
      commandId: CommandId.make(`${AVALON_COMMAND_PREFIX}schedule-inbox:${orgId}:${agentId}`),
      projectId,
      title: "Avalon Flow · Scheduled runs",
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "plan",
      workspaceStrategy: { type: "root" },
      createdBy: "system",
      creationSource: "server",
    });
    if (launched.projection.thread.archivedAt === null)
      yield* threads.dispatch({
        type: "thread.archive",
        commandId: CommandId.make(
          `${AVALON_COMMAND_PREFIX}schedule-inbox-archive:${orgId}:${agentId}`,
        ),
        threadId: launched.threadId,
      });
    return launched.threadId;
  });

  const save = Effect.fn("AvalonSchedules.save")(function* (input: SaveInput) {
    const taskId = scheduleTaskId(input.orgId, input.scheduleId);
    const [lead] = yield* sql<{ model: string; name: string; orgName: string }>`SELECT
        l.models_json AS model, l.name, o.name AS "orgName" FROM avalon_leads l
      JOIN avalon_orgs o ON o.org_id = l.org_id
      WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}`.pipe(
      Effect.mapError(sqlError),
    );
    if (lead === undefined) return yield* invalid("There is no agent to run it.");
    const model = yield* decodeModel(lead.model).pipe(
      Effect.catch(failed("The schedule could not be saved.")),
    );
    // Settings can save a check-in before the minutely scan sees a new lead.
    if (input.checkIn && !input.existing && Option.isSome(runtime))
      yield* ensureLeadProject(runtime.value.projects, runtime.value.memory, {
        orgId: input.orgId,
        agentId: input.agentId,
        orgName: lead.orgName,
        name: lead.name,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catch(failed("The schedule could not be saved.")),
      );
    const projectId = leadProjectId(input.orgId, input.agentId);
    const inbox = yield* inboxThread(input.orgId, input.agentId, projectId, model).pipe(
      Effect.catch(failed("The schedule could not be saved.")),
    );
    // Before the task: a tick may apply a waiting pause between the two reads.
    const before = input.existing ? yield* readScheduleByTask(sql, taskId) : undefined;
    const waiting = before?.pendingEnabled;
    const every = "onMail" in input.every ? undefined : input.every;
    const heard = before === undefined ? undefined : wishOf(before);
    const wish =
      "onMail" in input.every
        ? yield* encodeWish({
            ...(input.every.when === undefined ? {} : { when: input.every.when }),
            read: heard?.read ?? {},
            ...(heard?.failing === undefined ? {} : { failing: heard.failing }),
          })
        : null;
    // Private words stay out of the native task, which T3's own screens list (`scheduleWords`).
    const secret = (before?.privateTo ?? input.privateTo ?? null) !== null;
    const existing = input.existing ? yield* readNativeTask(sql, taskId) : undefined;
    // Unbound, plan mode and approval-required: if the sink were ever bypassed, a run is harmless.
    const upsert = yield* decodeUpsert({
      ...(existing === undefined
        ? { commandId: commandIdOf(input.orgId, input.scheduleId) }
        : { id: taskId, requireExisting: true }),
      title: secret ? PRIVATE_SCHEDULE_TITLE : input.title,
      prompt: secret ? PRIVATE_SCHEDULE_TITLE : input.prompt,
      // A change keeps a pause, set here or in the Scheduled tasks screen.
      enabled:
        existing === undefined
          ? !input.startPaused
          : input.resume === true || (waiting ?? existing.enabled) === 1,
      schedule:
        every === undefined
          ? { type: "interval", everyMs: HOUR_MS }
          : {
              type: "fixed_time",
              timeOfDay: input.around === true ? windowStart(every.at) : every.at,
              weekdays: every.days,
            },
      projectId,
      threadId: null,
      threadMode: "new_thread",
      workspaceStrategy: { type: "root" },
      modelSelection: model,
      runtimeMode: "approval-required",
      interactionMode: "plan",
      createdBy: "system",
      creationSource: "server",
    }).pipe(Effect.catch(failed("The schedule could not be saved.")));
    const hash = yield* promptSha256(input.prompt);
    const keep = input.keepWording === true && existing !== undefined ? 1 : 0;
    yield* tasks.upsert(upsert).pipe(Effect.catch(failed("The schedule could not be saved.")));
    // After the task: a crash between leaves a task with no row, which the sink refuses.
    yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
        source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at,
        loose_at, check_in, owner_time_json, scheduled_zone, private_to,
        private_words_json, own_mail_json, run_now_at)
      VALUES (${taskId}, ${input.orgId}, ${input.scheduleId}, ${input.agentId}, ${input.chatId},
        ${input.sourceEvent}, ${input.saidBy}, ${input.audience ?? "owner_only"}, ${hash}, ${inbox}, ${input.now},
        ${input.now}, ${input.around === true && every !== undefined ? every.at : null},
        ${input.checkIn === true ? 1 : 0},
        ${input.ownerTime === undefined || every === undefined ? null : yield* encodeOwnerTime({ ...input.ownerTime, host: every })}, ${hostTimeZone()},
        ${input.privateTo ?? null},
        ${secret ? yield* encodeWords(input) : null}, ${wish},
        -- Its first check, at once, takes its place in the mailbox: it hears of mail from now on.
        ${wish !== null && heard === undefined ? input.now : null})
      ON CONFLICT (task_id) DO UPDATE SET agent_id = excluded.agent_id, chat_id = excluded.chat_id,
        pending_enabled = CASE WHEN ${input.resume === true ? 1 : 0} THEN NULL
          ELSE pending_enabled END,
        loose_at = excluded.loose_at, check_in = excluded.check_in,
        owner_time_json = excluded.owner_time_json, scheduled_zone = excluded.scheduled_zone,
        source_event = excluded.source_event, said_by = excluded.said_by,
        audience = CASE WHEN ${input.existing && input.audience === undefined ? 1 : 0}
          THEN avalon_schedules.audience ELSE excluded.audience END,
        content_sha256 = CASE WHEN ${keep} THEN content_sha256 ELSE excluded.content_sha256 END,
        inbox_thread_id = excluded.inbox_thread_id,
        private_to = COALESCE(avalon_schedules.private_to, excluded.private_to),
        private_words_json = excluded.private_words_json,
        own_mail_json = excluded.own_mail_json,
        run_now_at = COALESCE(excluded.run_now_at, run_now_at),
        asked_sha256 = CASE WHEN ${keep} THEN asked_sha256 ELSE NULL END,
        updated_at = excluded.updated_at`.pipe(
      Effect.catch((cause) =>
        existing !== undefined
          ? failed("The schedule could not be saved.")(cause)
          : tasks
              .delete({ id: taskId })
              .pipe(
                Effect.ignore,
                Effect.andThen(failed("The schedule could not be saved.")(cause)),
              ),
      ),
    );
    yield* scheduledMoved(input.orgId);
  }, Effect.mapError(asChatError));

  const cancel = Effect.fn("AvalonSchedules.cancel")(function* (
    orgId: AvalonOrgId,
    scheduleId: string,
  ) {
    const taskId = scheduleTaskId(orgId, scheduleId);
    yield* tasks.delete({ id: taskId }).pipe(Effect.catch(failed("It could not be cancelled.")));
    const now = yield* Clock.currentTimeMillis;
    // A tombstone until the next tick closes the card and removes it.
    yield* sql`UPDATE avalon_schedules SET deleted_at = COALESCE(deleted_at, ${now}),
      updated_at = ${now} WHERE task_id = ${taskId}`.pipe(Effect.mapError(sqlError));
    yield* scheduledMoved(orgId);
  }, Effect.mapError(asChatError));

  const applyTaps = Effect.fn("AvalonSchedules.applyTaps")(function* (orgId: AvalonOrgId) {
    yield* tendWishes(orgId, yield* Clock.currentTimeMillis).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError),
    );
    const rows = yield* listSchedules(sql, orgId).pipe(Effect.mapError(sqlError));
    for (const row of rows) {
      const logged = (what: string) =>
        Effect.catchCause((cause: Cause.Cause<unknown>) =>
          Effect.logWarning(`Avalon schedule tap failed: ${what}`, Cause.pretty(cause)).pipe(
            Effect.annotateLogs({ taskId: row.taskId }),
          ),
        );
      if (row.deletedAt !== null) {
        yield* tasks.delete({ id: row.taskId }).pipe(logged("delete"));
        continue;
      }
      if (row.pendingEnabled !== null) {
        yield* tasks
          .setEnabled({ id: row.taskId, enabled: row.pendingEnabled === 1 })
          .pipe(logged("pause or resume"));
        yield* sql`UPDATE avalon_schedules SET pending_enabled = NULL
          WHERE task_id = ${row.taskId} AND pending_enabled = ${row.pendingEnabled}`.pipe(
          Effect.mapError(sqlError),
        );
      }
    }
  }, Effect.mapError(asChatError));

  return AvalonSchedules.of({ save, cancel, applyTaps });
});

const isChatError = Schema.is(AvalonChatError);
function asChatError(cause: unknown) {
  return isChatError(cause)
    ? cause
    : new AvalonChatError({
        reason: "invalid_state",
        message: "The schedule could not be changed.",
      });
}

export const layer = Layer.effect(AvalonSchedules, make);
