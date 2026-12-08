import {
  INCOGNITO_BROWSER_PROFILE_ID,
  type KinBlockDetail,
  kinIsLocalOnlyHost,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { companyWorkWithTask, taskOutsideTurn } from "./AgentSession.ts";
import { markOutside, outsideStamp } from "./OutsideContent.ts";

/** What a company turn reads when a T3 tool would act outside its own work. */
export const OUTSIDE_WORK_REFUSAL = {
  thread:
    "That thread isn't part of this work, so nothing was sent or read. Use your own thread and the tasks you started; for anything else, ask the person in chat.",
  move: "Company work stays in its own thread and checkout, so nothing was moved or handed off. Keep working here; if it belongs somewhere else, ask the person in chat.",
  config:
    "Company work can't change projects, environments, tool servers or scheduled tasks, so nothing was changed. Say what you'd change and ask the person in chat to do it.",
  browser_profile:
    "Company work browses only in a clean browser, so nothing opened. Call preview_open again with profileId set to incognito.",
  ended_thread:
    "This was an Avalon Flow agent's thread and it has ended, so its tools no longer run. It can be read but not continued.",
} as const satisfies Record<string, string>;

export type OutsideWorkDetail = keyof typeof OUTSIDE_WORK_REFUSAL;

export const outsideWork = (detail: OutsideWorkDetail) =>
  ({ message: OUTSIDE_WORK_REFUSAL[detail], detail }) satisfies {
    message: string;
    detail: KinBlockDetail;
  };

/** Their every answer shows threads outside the caller's work. */
const LISTS_THREADS: ReadonlySet<string> = new Set(["t3_thread_list", "t3_thread_search"]);
const THREAD_FIELDS: ReadonlySet<string> = new Set([
  "threadId",
  "threadIds",
  "targetThreadId",
  "sourceThreadId",
  "parentThreadId",
  "childThreadId",
]);

/** Each takes a thread or checkout somewhere Kin's session plan and gate don't follow. */
export const MOVES_WORK: ReadonlySet<string> = new Set([
  "t3_worktree_handoff",
  "t3_thread_handoff",
  "t3_thread_transfer",
  "t3_thread_launch",
  "create_threads",
  "t3_thread_import",
  "t3_workflow",
]);

/** Each changes what runs later, outside any company turn: scripts, servers, schedules, links. */
export const CHANGES_CONFIG: ReadonlySet<string> = new Set([
  "t3_project_update",
  "t3_project_delete",
  "t3_mcp_server_update",
  "t3_environment_preferences_update",
  "t3_environment_link",
  "t3_environment_unlink",
  "t3_thread_configure",
  "t3_thread_update",
  "t3_thread_organize",
  "t3_theme_set",
  "schedule_task",
  "delete_scheduled_task",
  "run_scheduled_task_now",
]);

/** Every value a call gives for a thread, at any depth of its arguments. */
const namedThreads = (args: unknown) => {
  const named: Array<unknown> = [];
  const pending = [args];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) pending.push(...value);
    else if (Predicate.isReadonlyObject(value))
      for (const [key, child] of Object.entries(value)) {
        if (!THREAD_FIELDS.has(key)) pending.push(child);
        else if (Array.isArray(child)) named.push(...child);
        else if (child !== undefined && child !== null) named.push(child);
      }
  }
  return named;
};

const field = (args: unknown, key: string) =>
  Predicate.isReadonlyObject(args) ? (args as Record<string, unknown>)[key] : undefined;

/** A project made with setup scripts runs them later, in threads outside company work. */
const plantsScripts = (tool: string, args: unknown) =>
  tool === "t3_project_create" && field(args, "scripts") !== undefined;

/** A saved profile carries the person's logins; only the incognito one is clean. */
const usesProfile = (tool: string, args: unknown) => {
  if (tool !== "preview_open") return false;
  const profile = field(args, "profileId");
  return (
    typeof profile !== "string" || profile.trim().toLowerCase() !== INCOGNITO_BROWSER_PROFILE_ID
  );
};

/** The host of a page a call opens (its `url`, or a `target` of kind url), unless it is this machine's. */
const outsidePage = (tool: string, args: unknown) => {
  if (tool !== "preview_open" && tool !== "preview_navigate") return undefined;
  const target = field(args, "target");
  const url =
    field(args, "url") ?? (field(target, "kind") === "url" ? field(target, "url") : undefined);
  if (typeof url !== "string") return undefined;
  const host = (() => {
    try {
      return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname;
    } catch {
      return url;
    }
  })().toLowerCase();
  return kinIsLocalOnlyHost(host) ? undefined : host.slice(0, 120);
};

const READS_CHILD_THREAD: ReadonlySet<string> = new Set(["t3_thread_read", "t3_thread_wait"]);

/** Whether a call lists threads, names one, reads a child task, moves work, changes configuration or browses. */
export const actsOutsideWork = (tool: string, args: unknown) =>
  tool === "task_status" ||
  LISTS_THREADS.has(tool) ||
  MOVES_WORK.has(tool) ||
  CHANGES_CONFIG.has(tool) ||
  plantsScripts(tool, args) ||
  tool === "preview_open" ||
  tool === "preview_navigate" ||
  namedThreads(args).length > 0;

/** The caller's own thread, or a task it delegated at any depth (`app_owned` links). */
const inOwnWork = Effect.fnUntraced(function* (caller: ThreadId, target: string) {
  const sql = yield* SqlClient.SqlClient;
  const seen = new Set<string>();
  let current = target;
  while (!seen.has(current)) {
    if (current === caller) return true;
    seen.add(current);
    const [link] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
      FROM orchestration_v2_projection_subagents
      WHERE child_thread_id = ${current} AND origin = 'app_owned' ORDER BY subagent_id LIMIT 1`;
    if (link === undefined) return false;
    current = link.threadId;
  }
  return false;
});

/**
 * Why a company turn's T3 tool call may not run: it reaches a thread that is not its own or one of
 * its tasks, moves work out of the company, changes configuration that runs later, or uses a
 * person's browser profile. A page it may open from elsewhere marks its turn as outside text.
 */
export const outsideWorkRefusal = Effect.fn("KinOutsideWork.refusal")(
  function* (caller: ThreadId | undefined, tool: string, args: unknown) {
    if (MOVES_WORK.has(tool)) return outsideWork("move");
    if (CHANGES_CONFIG.has(tool) || plantsScripts(tool, args)) return outsideWork("config");
    if (usesProfile(tool, args)) return outsideWork("browser_profile");
    if (LISTS_THREADS.has(tool)) return outsideWork("thread");
    const named = namedThreads(args);
    if (named.length > 0 && caller === undefined) return outsideWork("thread");
    for (const target of named)
      if (typeof target !== "string" || !(yield* inOwnWork(caller!, target)))
        return outsideWork("thread");
    const callerWork = caller === undefined ? undefined : yield* companyWorkWithTask(caller);
    const callerTarget =
      callerWork?.turn === undefined
        ? undefined
        : callerWork.taskRoot === undefined
          ? callerWork.turn
          : taskOutsideTurn(callerWork.turn, callerWork.taskRoot);
    const host = outsidePage(tool, args);
    if (host !== undefined && callerTarget !== undefined)
      yield* markOutside(callerTarget, `web:${host}`);
    if (caller !== undefined && callerTarget !== undefined && callerWork?.turn !== undefined) {
      if (tool === "task_status") {
        const taskId = field(args, "taskId");
        if (typeof taskId === "string") {
          const sql = yield* SqlClient.SqlClient;
          const [link] = yield* sql<{
            childThreadId: string | null;
            status: string | null;
          }>`SELECT child_thread_id AS "childThreadId", status
            FROM orchestration_v2_projection_subagents
            WHERE thread_id = ${caller} AND subagent_id = ${taskId}
              AND origin = 'app_owned' LIMIT 1`;
          const childRoot =
            link?.childThreadId != null
              ? ((yield* companyWorkWithTask(ThreadId.make(link.childThreadId))).taskRoot ??
                ThreadId.make(link.childThreadId))
              : undefined;
          const childStamp =
            childRoot === undefined
              ? undefined
              : yield* outsideStamp(taskOutsideTurn(callerWork.turn, childRoot));
          if (childStamp !== undefined || (link !== undefined && link.status !== "running"))
            yield* markOutside(callerTarget, childStamp ?? "delegated-task");
        }
      } else if (READS_CHILD_THREAD.has(tool)) {
        const childTargets = named.filter(
          (target): target is string => typeof target === "string" && target !== caller,
        );
        if (childTargets.length > 0) {
          let stamped = false;
          for (const target of childTargets) {
            const childRoot =
              (yield* companyWorkWithTask(ThreadId.make(target))).taskRoot ?? ThreadId.make(target);
            const childStamp = yield* outsideStamp(taskOutsideTurn(callerWork.turn, childRoot));
            if (childStamp !== undefined) {
              yield* markOutside(callerTarget, childStamp);
              stamped = true;
            }
          }
          if (!stamped) yield* markOutside(callerTarget, "delegated-task");
        }
      }
    }
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin outside-work check failed; refusing", { cause }).pipe(
      Effect.as(outsideWork("thread")),
    ),
  ),
);
