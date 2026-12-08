import type { KinBlockDetail, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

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

/** Whether a call lists threads, names one, or moves work. */
export const actsOutsideWork = (tool: string, args: unknown) =>
  LISTS_THREADS.has(tool) || MOVES_WORK.has(tool) || namedThreads(args).length > 0;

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
 * its tasks, or moves a thread or checkout out of the company's work.
 */
export const outsideWorkRefusal = Effect.fn("KinOutsideWork.refusal")(
  function* (caller: ThreadId | undefined, tool: string, args: unknown) {
    if (MOVES_WORK.has(tool)) return outsideWork("move");
    if (LISTS_THREADS.has(tool)) return outsideWork("thread");
    const named = namedThreads(args);
    if (named.length > 0 && caller === undefined) return outsideWork("thread");
    for (const target of named)
      if (typeof target !== "string" || !(yield* inOwnWork(caller!, target)))
        return outsideWork("thread");
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin outside-work check failed; refusing", { cause }).pipe(
      Effect.as(outsideWork("thread")),
    ),
  ),
);
