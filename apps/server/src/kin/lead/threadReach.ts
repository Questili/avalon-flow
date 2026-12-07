import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

/** What a company turn reads when a T3 tool names a thread outside its own work. */
export const THREAD_REACH_REFUSAL =
  "That thread isn't part of this work, so nothing was sent or read. Use your own thread and the tasks you started; for anything else, ask the person in chat.";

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

/** Whether a call lists threads or names one, so `threadReachRefusal` must look. */
export const reachesThreads = (tool: string, args: unknown) =>
  LISTS_THREADS.has(tool) || namedThreads(args).length > 0;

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
 * Why a company turn's T3 tool call may not run: it lists threads, or names one that is not the
 * caller's own thread or one of its tasks. A person's coding thread, another lead's thread or an
 * old lead thread acts or reads outside Kin's gate. A call that names no thread uses its own.
 */
export const threadReachRefusal = Effect.fn("KinThreadReach.refusal")(
  function* (caller: ThreadId | undefined, tool: string, args: unknown) {
    if (LISTS_THREADS.has(tool)) return THREAD_REACH_REFUSAL;
    const named = namedThreads(args);
    if (named.length === 0) return undefined;
    if (caller === undefined) return THREAD_REACH_REFUSAL;
    for (const target of named)
      if (typeof target !== "string" || !(yield* inOwnWork(caller, target)))
        return THREAD_REACH_REFUSAL;
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin thread reach check failed; refusing", { cause }).pipe(
      Effect.as<string | undefined>(THREAD_REACH_REFUSAL),
    ),
  ),
);
