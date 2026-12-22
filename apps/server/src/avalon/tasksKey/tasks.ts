import { offsetOf } from "./paging.ts";
import {
  AvalonChatError,
  type AvalonRecordKey,
  type AvalonRecordState,
  type AvalonWorkPrincipal,
  type AvalonWorkHandBackInput,
  type AvalonWorkTickStepInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { keySentClientId } from "../chat/keySent.ts";
import {
  type CodingAgentConnection,
  connectionOf,
  connectionReaches,
  keyHidden,
} from "../work/codingAgent.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { AvalonRecords, requestHashOf as entryHashOf } from "../work/AvalonRecords.ts";
import { fieldList, parseFields } from "../work/lists.ts";
import * as Clients from "../work/ownerClients.ts";
import {
  connectionViewer,
  create,
  get,
  handBack,
  handOver,
  inList,
  missingWorkReference,
  nudge,
  tickStep,
  list,
  listSeen,
  update,
  updateAndGive,
  type Viewer,
} from "../work/ownerWork.ts";
import { personSeesRecord } from "../work/recordSight.ts";
import { notFound, type RecordRow, storedPrincipal, workFailure } from "../work/recordRows.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { MATERIAL, taskRows, taskSheet } from "../you/projection.ts";
import { whoNamed } from "./people.ts";
import type { LiveTasksKey, TasksKeyHolder } from "./TasksKeys.ts";
import * as Operations from "../operations/Operations.ts";

/** The states a coding agent may set: start, finish, or put a task back to open. */
export type TaskState = Extract<AvalonRecordState, "open" | "doing" | "done">;

const LIST_CAP = 100;

/** The key's person, as their own screens' Work methods take them, with the key's connection. */
export const asPerson = (holder: TasksKeyHolder, kind?: CodingAgentConnection["kind"]) => {
  const connection: CodingAgentConnection = connectionOf(holder, kind);
  const people: ReadonlyArray<PersonIdentity> = [
    { _tag: "person", orgId: holder.orgId, personId: holder.personId },
  ];
  return { connection, people };
};

/**
 * `run` as the key's person, as their own screen's method runs it, with the key's checks in the
 * same transaction: the key still theirs and live.
 */
export const keyed = Effect.fn("AvalonTasksKey.keyed")(function* <
  A,
  E extends { readonly _tag: string },
  R,
>(
  holder: TasksKeyHolder,
  run: (people: ReadonlyArray<PersonIdentity>, viewer: Viewer) => Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { connection, people } = asPerson(holder);
  return yield* connectionViewer(people, connection, holder.orgId).pipe(
    Effect.flatMap((viewer) => run(people, viewer)),
    sql.withTransaction,
    workFailure,
    Effect.provideService(CodingAgentCall, holder.sessionId),
  );
});

/** A key a key never carries (labelled, or under a labelled client or project) is unknown. */
export const reachKey = Effect.fn("AvalonTasksKey.reachKey")(function* (
  holder: TasksKeyHolder,
  key: AvalonRecordKey,
  missing: (key: string) => AvalonChatError = (key) =>
    new AvalonChatError({ reason: "not_found", message: `No ${key} here.` }),
): Effect.fn.Return<AvalonRecordKey, AvalonChatError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
    WHERE org_id = ${holder.orgId} AND key = ${key}`.pipe(workFailure);
  if (row !== undefined && (yield* keyHidden(holder.orgId, [row.id]).pipe(workFailure)).size > 0)
    return yield* missing(key);
  return key;
});
export const reachable = <K extends AvalonRecordKey | null | undefined>(
  holder: TasksKeyHolder,
  key: K,
) =>
  key === undefined || key === null
    ? Effect.succeed(key)
    : reachKey(holder, key).pipe(Effect.as(key));

/** The same request from the same key is the same request id, so a retry makes nothing new. */
export const requestIdOf = (holder: TasksKeyHolder, kind: string, request: object) =>
  keySentClientId(
    holder.sessionId,
    `${kind}:${entryHashOf({ clientRequestId: "", ...request }).slice(0, 40)}`,
  );

const due = (day: string | null | undefined) =>
  day === undefined ? {} : day === null ? { dueAt: null } : { dueAt: day, dueAllDay: true };

/** The person's open tasks, soonest due first. */
export const listMine = Effect.fn("AvalonTasksKey.list")(function* (
  holder: TasksKeyHolder,
  input: { readonly cursor?: string | undefined } = {},
) {
  const { connection, people } = asPerson(holder);
  return yield* taskPage(
    connection,
    list(
      people,
      {
        orgId: holder.orgId,
        limit: LIST_CAP,
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      },
      connection,
    ),
  );
});

/** One task the person's Work view shows, with its brief and newest comments. */
export const getMine = Effect.fn("AvalonTasksKey.get")(function* (
  holder: TasksKeyHolder,
  key: string,
  kind: "task" | "promise" = "task",
  cursor?: string,
) {
  const before = cursor === undefined ? undefined : yield* offsetOf(cursor);
  const sql = yield* SqlClient.SqlClient;
  const { connection, people } = asPerson(holder, kind);
  return yield* get(people, { orgId: holder.orgId, key }, connection).pipe(
    Effect.flatMap((sheet) => taskSheet(connection, sheet, before)),
    sql.withTransaction,
    workFailure,
  );
});

export const commentRemoved = (key: string) =>
  Effect.fail(
    new AvalonChatError({
      reason: "invalid_state",
      message: `Task comments are gone. Use send_message with task: "${key}" (and optional files) instead.`,
    }),
  );

/** Starts, finishes or reopens a task the person holds, as them, through this key. */
export const setStateMine = Effect.fn("AvalonTasksKey.setState")(function* (
  holder: LiveTasksKey,
  input: { readonly key: string; readonly state: TaskState },
) {
  const sql = yield* SqlClient.SqlClient;
  const { connection } = asPerson(holder);
  return yield* taskWrite(holder, input.key, (people) =>
    Effect.gen(function* () {
      const ops = yield* Operations.resolve();
      const outcome = yield* ops.run(
        "work.update",
        {
          orgId: holder.orgId,
          actor: { kind: "person", personId: holder.personId },
          via: `key:${holder.sessionId}`,
        },
        {
          target: input.key,
          args: Operations.summarizeWorkUpdateArgs(input.key, input),
          execute: () =>
            update(
              people,
              { orgId: holder.orgId, key: input.key, state: input.state },
              connection,
            ).pipe(Effect.flatMap((sheet) => taskSheet(connection, sheet))),
        },
      );
      return outcome.value;
    }).pipe(sql.withTransaction, workFailure),
  );
});

const sheetOf = Effect.fn("AvalonTasksKey.sheetOf")(function* (
  holder: TasksKeyHolder,
  key: string,
) {
  return yield* getMine(holder, key);
});

/**
 * What the person's Tasks list shows them, by holder (a name `list_people` gives), project or
 * state, soonest due first; open, doing and waiting unless a state is asked for.
 */
export const listSeenBy = Effect.fn("AvalonTasksKey.listSeen")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly holder?: string | undefined;
    readonly project?: AvalonRecordKey | undefined;
    readonly state?: Exclude<AvalonRecordState, "dropped"> | undefined;
    readonly cursor?: string | undefined;
  },
) {
  const { connection, people } = asPerson(holder);
  const owner = input.holder === undefined ? undefined : yield* whoNamed(holder, input.holder);
  return yield* taskPage(
    connection,
    listSeen(
      people,
      {
        orgId: holder.orgId,
        limit: LIST_CAP,
        ...(owner === undefined ? {} : { owner }),
        ...(input.project === undefined ? {} : { project: input.project }),
        ...(input.state === undefined ? { open: true } : { states: [input.state] }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      },
      connection,
    ),
  );
});

const taskPage = Effect.fn("AvalonTasksKey.taskPage")(function* (
  connection: CodingAgentConnection,
  read: ReturnType<typeof list>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* read.pipe(
    Effect.flatMap((page) =>
      "records" in page
        ? taskRows(connection, page.records, page.nextCursor)
        : Effect.die("Work answered a key's list in compact rows"),
    ),
    sql.withTransaction,
    workFailure,
  );
});

const agentTaskRefused = () =>
  new AvalonChatError({
    reason: "not_allowed",
    message:
      "A tasks key can't give work to an agent. Use a key for everything, or do this in Avalon Flow.",
  });

const checkTaskParticipant = (
  holder: LiveTasksKey,
  participant: AvalonWorkPrincipal | RecordRow,
) => {
  if (holder.reach !== "tasks") return Effect.void;
  const agent =
    "_tag" in participant
      ? participant._tag === "agent"
      : participant.ownerKind === "agent" ||
        participant.waitingOnKind === "agent" ||
        fieldList(parseFields(participant.fieldsJson), "alsoOn").some(
          (text) => storedPrincipal(text)?._tag === "agent",
        );
  return agent ? Effect.fail(agentTaskRefused()) : Effect.void;
};

export const withTask = <A, R>(
  holder: LiveTasksKey,
  key: string,
  run: (
    people: ReadonlyArray<PersonIdentity>,
    viewer: Viewer,
    row: RecordRow,
  ) => Effect.Effect<A, AvalonChatError, R>,
) =>
  keyed(holder, (people, viewer) =>
    Effect.gen(function* () {
      const row = yield* (yield* AvalonRecords).get(holder.orgId, key);
      if (
        row === undefined ||
        !(yield* connectionReaches(connectionOf(holder), row.recordId).pipe(workFailure)) ||
        !(yield* personSeesRecord(holder.orgId, holder.personId, row.recordId).pipe(workFailure))
      )
        return yield* notFound(key);
      yield* checkTaskParticipant(holder, row);
      return yield* run(people, viewer, row);
    }),
  );

const taskWrite = <A, R>(
  holder: LiveTasksKey,
  key: string,
  run: (people: ReadonlyArray<PersonIdentity>) => Effect.Effect<A, AvalonChatError, R>,
) => (holder.reach === "tasks" ? withTask(holder, key, run) : run(asPerson(holder).people));

export const tickTaskStep = Effect.fn("AvalonTasksKey.tickTaskStep")(function* (
  holder: LiveTasksKey,
  input: Omit<AvalonWorkTickStepInput, "orgId">,
) {
  const task = yield* withTask(holder, input.key, (people) =>
    tickStep(people, { orgId: holder.orgId, ...input }),
  );
  return { key: task.key, checklist: task.checklist ?? [], material: MATERIAL };
});

export const handTaskBack = Effect.fn("AvalonTasksKey.handTaskBack")(function* (
  holder: LiveTasksKey,
  input: Omit<AvalonWorkHandBackInput, "orgId">,
) {
  return yield* withTask(holder, input.key, (people, _viewer, row) => {
    if (holder.reach === "tasks" && row.assignedByAgent !== null)
      return Effect.fail(agentTaskRefused());
    return handBack(people, { orgId: holder.orgId, ...input });
  });
});

export const nudgeTask = Effect.fn("AvalonTasksKey.nudgeTask")(function* (
  holder: LiveTasksKey,
  key: AvalonRecordKey,
) {
  return yield* withTask(holder, key, (people) => nudge(people, { orgId: holder.orgId, key }));
});

const assignmentName = (holder: LiveTasksKey, name: string) =>
  whoNamed(holder, name).pipe(Effect.tap((who) => checkTaskParticipant(holder, who)));

export const handOverTasks = Effect.fn("AvalonTasksKey.handOverTasks")(function* (
  holder: LiveTasksKey,
  input: { readonly from: string; readonly to: string },
) {
  return yield* keyed(holder, (people) =>
    Effect.gen(function* () {
      const from = yield* assignmentName(holder, input.from);
      const to = yield* assignmentName(holder, input.to);
      const request = { orgId: holder.orgId, from, to };
      if (holder.reach === "tasks") {
        const { keys } = yield* handOver(people, { ...request, dryRun: true });
        const records = yield* AvalonRecords;
        for (const key of keys) {
          const row = yield* records.get(holder.orgId, key);
          if (row === undefined) return yield* notFound(key);
          yield* checkTaskParticipant(holder, row);
        }
      }
      return yield* handOver(people, request);
    }),
  );
});

export type TaskFields = {
  readonly title?: string | undefined;
  readonly brief?: string | undefined;
  readonly project?: AvalonRecordKey | null | undefined;
  readonly client?: AvalonRecordKey | null | undefined;
  readonly due?: string | null | undefined;
  readonly alsoOn?: ReadonlyArray<string> | undefined;
};
const principals = (holder: LiveTasksKey, names: ReadonlyArray<string> | undefined) =>
  names === undefined
    ? Effect.undefined
    : Effect.forEach(names, (name) => assignmentName(holder, name));

const checkTaskProject = Effect.fn("AvalonTasksKey.checkTaskProject")(function* (
  viewer: Viewer,
  key: AvalonRecordKey | null | undefined,
) {
  if (key == null || !viewer.teammate) return;
  const { orgId, personId } = viewer.person;
  const row = yield* inList(orgId, key, "projects");
  yield* Clients.projectOpens(viewer, viewerOfPeople([personId]), row, { key }).pipe(
    Effect.mapError((error) =>
      error.reason === "not_found" || error.reason === "not_allowed"
        ? missingWorkReference(key, "projects")
        : error,
    ),
  );
});

const checkTaskClient = Effect.fn("AvalonTasksKey.checkTaskClient")(function* (
  holder: LiveTasksKey,
  key: AvalonRecordKey | null | undefined,
) {
  if (key == null) return;
  if (holder.reach === "tasks") return yield* missingWorkReference(key, "clients");
  yield* reachKey(holder, key, (missing) => missingWorkReference(missing, "clients"));
});

/**
 * A new task, as the person makes one in the app: given to a holder by name (the person when
 * none), who is told as from the app. The same request again from this key is the same task.
 */
export const createTask = Effect.fn("AvalonTasksKey.createTask")(function* (
  holder: LiveTasksKey,
  input: TaskFields & { readonly title: string; readonly holder?: string | undefined },
) {
  const { connection } = asPerson(holder);
  const owner: AvalonWorkPrincipal | undefined =
    input.holder === undefined ? undefined : yield* assignmentName(holder, input.holder);
  const alsoOn = yield* principals(holder, input.alsoOn);
  const project = input.project;
  const party = input.client;
  const request = {
    title: input.title,
    ...(input.brief === undefined ? {} : { notes: input.brief }),
    ...(owner === undefined ? {} : { owner }),
    ...(project === undefined || project === null ? {} : { project }),
    ...(party === undefined || party === null ? {} : { party }),
    ...(input.due === undefined || input.due === null ? {} : { dueAt: input.due, dueAllDay: true }),
    ...(alsoOn === undefined ? {} : { alsoOn }),
  };
  const made = yield* keyed(holder, (people, viewer) =>
    checkTaskClient(holder, party).pipe(
      Effect.andThen(checkTaskProject(viewer, project)),
      Effect.andThen(
        create(
          people,
          {
            orgId: holder.orgId,
            clientRequestId: requestIdOf(holder, "task", request),
            ...request,
          },
          connection,
        ),
      ),
    ),
  );
  return yield* sheetOf(holder, made.key);
});

/**
 * Changes a task as the person's screen may, and gives it to someone else by name; who it was
 * given to is told as from the app. A field left out stays as it is.
 */
export const updateTask = Effect.fn("AvalonTasksKey.updateTask")(function* (
  holder: LiveTasksKey,
  input: TaskFields & { readonly key: AvalonRecordKey; readonly holder?: string | undefined },
) {
  const { connection } = asPerson(holder);
  const to = input.holder === undefined ? undefined : yield* assignmentName(holder, input.holder);
  const alsoOn = yield* principals(holder, input.alsoOn);
  const project = input.project;
  const party = input.client;
  const patch = {
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.brief === undefined ? {} : { notes: input.brief }),
    ...(project === undefined ? {} : { project }),
    ...(party === undefined ? {} : { party }),
    ...due(input.due),
    ...(alsoOn === undefined ? {} : { alsoOn }),
  };
  if (Object.keys(patch).length === 0 && to === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Nothing to change: give a field to change or someone to give it to.",
    });
  yield* withTask(holder, input.key, (people, viewer) =>
    checkTaskClient(holder, party).pipe(
      Effect.andThen(checkTaskProject(viewer, project)),
      Effect.andThen(
        Effect.gen(function* () {
          const ops = yield* Operations.resolve();
          yield* ops
            .run(
              "work.update",
              {
                orgId: holder.orgId,
                actor: { kind: "person", personId: holder.personId },
                via: `key:${holder.sessionId}`,
              },
              {
                target: input.key,
                args: Operations.summarizeWorkUpdateArgs(input.key, input),
                execute: () =>
                  updateAndGive(
                    people,
                    { orgId: holder.orgId, key: input.key, ...patch },
                    to,
                    connection,
                  ),
              },
            )
            .pipe(workFailure);
        }),
      ),
    ),
  );
  return yield* sheetOf(holder, input.key);
});

export type ProjectFields = {
  readonly title?: string | undefined;
  readonly client?: AvalonRecordKey | null | undefined;
  readonly lead?: string | undefined;
  readonly target?: string | null | undefined;
  readonly notes?: string | undefined;
};
const projectPatch = Effect.fn("AvalonTasksKey.projectPatch")(function* (
  holder: TasksKeyHolder,
  input: ProjectFields,
) {
  const party = yield* reachable(holder, input.client);
  const owner = input.lead === undefined ? undefined : yield* whoNamed(holder, input.lead);
  return {
    ...(input.title === undefined ? {} : { name: input.title }),
    ...(party === undefined ? {} : { party }),
    ...(owner === undefined ? {} : { owner }),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
  };
});
const target = (day: string | null | undefined) =>
  day === undefined
    ? {}
    : day === null
      ? { targetAt: null }
      : { targetAt: day, targetAllDay: true };

/** A new project, as the person's Projects screen makes one; the same request again is the same. */
export const createProject = Effect.fn("AvalonTasksKey.createProject")(function* (
  holder: TasksKeyHolder,
  input: ProjectFields & { readonly title: string },
) {
  const { party, ...patch } = yield* projectPatch(holder, input);
  const request = {
    ...patch,
    name: input.title,
    ...(party === undefined || party === null ? {} : { party }),
    ...(input.target === undefined || input.target === null
      ? {}
      : { targetAt: input.target, targetAllDay: true }),
  };
  return yield* keyed(holder, (people) =>
    Clients.createProject(people, {
      orgId: holder.orgId,
      clientRequestId: requestIdOf(holder, "project", request),
      ...request,
    }),
  );
});

/** Changes a project as the person's project page may, at its revision now. */
export const updateProject = Effect.fn("AvalonTasksKey.updateProject")(function* (
  holder: TasksKeyHolder,
  input: ProjectFields & {
    readonly key: AvalonRecordKey;
    readonly state?: "open" | "done" | undefined;
  },
) {
  yield* reachKey(holder, input.key);
  const patch = yield* projectPatch(holder, input);
  return yield* keyed(holder, (people) =>
    Effect.gen(function* () {
      const page = yield* Clients.project(people, { orgId: holder.orgId, key: input.key });
      return yield* Clients.updateProject(people, {
        orgId: holder.orgId,
        key: input.key,
        rev: page.project.rev,
        ...patch,
        ...target(input.target),
        ...(input.state === undefined ? {} : { state: input.state }),
      });
    }),
  );
});
