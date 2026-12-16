import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { KinRefreshObserver } from "../../chat/KinRefreshHub.ts";
import { iso } from "../../dayText.ts";
import { shortHash } from "../../shortHash.ts";
import { checkProcessSpace } from "../KinSpaces.ts";
import { evaluate } from "./values.ts";
import { decide, type Checkpoint } from "./decide.ts";
import { sendPrivate } from "./message.ts";
import { escape } from "./describe.ts";
import { eventSource } from "./validate.ts";
import { enqueueDates } from "./dates.ts";
import { eventInputs, validateInputs } from "./source.ts";
import { authorize, decode, encode, invalid, readJson, schedule, type Saved } from "./store.ts";
import { runStep } from "./work.ts";
import type { Values } from "./model.ts";

interface Job extends Saved {
  run_id: string;
  event_seq: number | null;
  review_rev: number | null;
  checkpoint: string | null;
  step: number;
}

const enqueue = Effect.fn("SpaceProcesses.timers")(function* (orgId: KinOrgId, now: number) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<Saved>`SELECT p.*,v.body FROM kin_space_processes p
 JOIN kin_process_versions v USING(org_id,process_id,version)
 WHERE p.org_id=${orgId} AND p.status='active' AND p.event='every' AND p.next_at<=${now}
 ORDER BY p.next_at LIMIT 16`;
  for (const row of due) {
    const def = yield* decode(row.body);
    // A missed interval collapses to one run on return, not a burst of stale work.
    yield* sql`UPDATE kin_space_processes SET next_at=${schedule(def, now)}
     WHERE org_id=${orgId} AND process_id=${row.process_id}`;
    yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,status,due_at,created_at,updated_at)
     VALUES(${orgId},${row.process_id},${row.version},${"timer:" + row.version + ":" + row.next_at},'queued',${now},${now},${now})
     ON CONFLICT DO NOTHING`;
  }
});

interface Result {
  status: "queued" | "waiting" | "done" | "failed" | "review" | "skipped" | "stopped" | "held";
  outcome: string;
  next?: number;
  checkpoint?: Checkpoint;
  question?: string;
  reviewRev?: number | null;
  figures?: readonly { label: string; value: string }[];
}
// A step's note rides beside the interpreter's checkpoint, not among the workflow's variables.
const noteOf = (checkpoint: unknown) =>
  typeof checkpoint === "object" &&
  checkpoint !== null &&
  "note" in checkpoint &&
  typeof checkpoint.note === "string"
    ? checkpoint.note
    : undefined;
const act = Effect.fn("SpaceProcesses.step")(function* (orgId: KinOrgId, job: Job, now: number) {
  const actor = { orgId, personId: job.person_id, space: job.space_id, agentId: job.agent_id };
  yield* authorize(actor);
  yield* checkProcessSpace(actor);
  const process = yield* decode(job.body);
  // Read in this step's transaction, as the entry is, so a list shared or closed meanwhile agrees.
  // A source that no longer resolves is refused by eventInputs below, as before.
  const { owners, sharedSince } = yield* validateInputs(orgId, process).pipe(
    Effect.catchTags({
      KinChatError: () => Effect.succeed({ owners: false, sharedSince: undefined }),
    }),
  );
  // Shared since it was turned on, its list would show what it makes to more people than approved.
  if (sharedSince !== undefined && sharedSince > job.changed_at)
    return { status: "held", outcome: "Waiting for its maker to turn it on again" } as const;
  const won = eventSource(process.start) === "deals";
  const fields: Values | string | null =
    job.event_seq === null
      ? "list" in process.start
        ? null
        : {}
      : yield* eventInputs(
          orgId,
          actor.personId,
          process,
          job.event_seq,
          job.checkpoint !== null,
        ).pipe(
          Effect.catchIf(
            (error) => error.reason === "not_allowed" || error.reason === "not_found",
            (error) => Effect.succeed(won ? error.message : null),
          ),
        );
  if (typeof fields === "string") return { status: "stopped", outcome: fields } as const;
  if (!fields && job.checkpoint !== null)
    return { status: "stopped", outcome: "The entry is no longer available." } as const;
  if (!fields) return { status: "skipped", outcome: "The change did not match." } as const;
  // An approved question refers to the version shown, not an edit made while it was open.
  if (job.review_rev !== null && job.review_rev !== fields.rev)
    return {
      status: "stopped",
      outcome: "The record changed during review. Nothing else ran.",
    } as const;
  const checkpoint =
    job.checkpoint === null ? undefined : ((yield* readJson(job.checkpoint)) as Checkpoint);
  const carried = noteOf(checkpoint);
  const carry = (saved: Checkpoint, note = carried) =>
    note === undefined ? saved : { ...saved, note };
  const decision = yield* Effect.try({
    try: () => decide(process, fields, now, checkpoint),
    catch: () => invalid("Check the step and its inputs."),
  });
  if (decision.kind === "skipped")
    return { status: "skipped", outcome: "The change did not match." } as const;
  if (decision.kind === "expired")
    return { status: "stopped", outcome: "The wait ended before the condition was met." } as const;
  if (decision.kind === "done") {
    const figures = yield* Effect.try({
      try: () =>
        Object.entries(process.figures ?? {}).map(([label, term]) => ({
          label,
          value: String(evaluate(term, fields, decision.variables) ?? "").slice(0, 256),
        })),
      catch: () => invalid("Check the figures."),
    });
    return {
      status: "done",
      outcome: carried === undefined ? "Completed" : "Completed. " + carried,
      figures,
    } as const;
  }
  if (decision.kind === "wait")
    return {
      status: "waiting",
      next: decision.at,
      checkpoint: carry(decision.checkpoint),
      outcome: "Waiting until " + iso(decision.at),
    } as const;
  const { effect } = decision;
  const token = shortHash([orgId, job.process_id, job.version, job.run_id, job.step].join(":"), 40);
  const next = (value: string | number | boolean | null) =>
    carry(
      effect.saveAs
        ? {
            ...decision.checkpoint,
            variables: { ...decision.checkpoint.variables, [effect.saveAs]: value },
          }
        : decision.checkpoint,
    );
  if (effect.action === "requestApproval") {
    const question = effect.values.question;
    if (typeof question !== "string" || !question.trim() || question.length > 1000)
      return yield* invalid("Use a short review question.");
    return {
      status: "review",
      checkpoint: next(true),
      question,
      reviewRev: typeof fields.rev === "number" ? fields.rev : null,
      outcome: "Waiting for your review",
    } as const;
  }
  if (effect.action === "sendMessage") {
    const text = effect.values.text;
    if (typeof text !== "string" || !text.trim()) return yield* invalid("Add the message text.");
    const id = yield* sendPrivate({ ...actor, token, text });
    return {
      status: "queued",
      next: now,
      checkpoint: next(id),
      outcome: "Sent a private message",
    } as const;
  }
  const { value: key, note } = yield* runStep({
    ...actor,
    processId: job.process_id,
    token,
    effect,
    ...(owners ? { owners } : {}),
  });
  const saved = "Saved " + key + (note ? ". " + note : "");
  // A Won rule ends with its sole write. A later reopen cannot cancel a completed task.
  if (won) return { status: "done", outcome: saved } as const;
  return {
    status: "queued",
    next: now,
    checkpoint: note === undefined ? next(key) : carry(next(key), note),
    outcome: saved,
  } as const;
});

const advance = Effect.fn("SpaceProcesses.advance")(function* (orgId: KinOrgId, now: number) {
  const sql = yield* SqlClient.SqlClient;
  const [job] =
    yield* sql<Job>`SELECT p.*,v.body,r.run_id,r.event_seq,r.review_rev,r.checkpoint,r.step FROM kin_process_runs r
 JOIN kin_space_processes p USING(org_id,process_id,version)
 JOIN kin_process_versions v USING(org_id,process_id,version)
 WHERE r.org_id=${orgId} AND p.status='active' AND r.status IN ('queued','waiting') AND r.due_at<=${now}
 ORDER BY r.due_at,r.rowid LIMIT 1`;
  if (!job) return false;
  const where = sql`org_id=${orgId} AND process_id=${job.process_id} AND run_id=${job.run_id}`;
  yield* sql`UPDATE kin_process_runs SET status='executing' WHERE ${where}`;
  // Roll a refused step back to its savepoint before keeping the refusal. A host
  // interruption rolls back the outer claim, step and checkpoint together.
  const result: Result = yield* sql.withTransaction(act(orgId, job, now)).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterrupts(cause)) return Effect.failCause(cause);
      const problem = Option.getOrUndefined(Cause.findErrorOption(cause));
      const detail =
        problem &&
        "_tag" in problem &&
        (problem._tag === "KinChatError" || problem._tag === "ProcessWorkRefused")
          ? problem.message
          : "The step couldn’t finish. Try again.";
      return Effect.succeed({
        status: "failed" as const,
        outcome: "Step " + (job.step + 1) + ": " + detail.slice(0, 300),
      });
    }),
  );
  if (result.status === "held") {
    // The run waits, unstarted, for the maker to read the wider audience and resume.
    yield* sql`UPDATE kin_process_runs SET status='queued',outcome=${result.outcome},updated_at=${now} WHERE ${where}`;
    yield* sql`UPDATE kin_space_processes SET status='paused',rev=rev+1,next_at=NULL,changed_at=${now}
      WHERE org_id=${orgId} AND process_id=${job.process_id} AND status='active'`;
    yield* sendPrivate({
      orgId,
      personId: job.person_id,
      agentId: job.agent_id,
      token: `shared:${job.process_id}:${job.rev}`,
      text: `“${escape((yield* decode(job.body)).name, "”")}” is paused: its list is now shared with the team, so its tasks would be team tasks, not Only me. Resume it in its Space if that’s right.`,
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Kin couldn't tell a maker their workflow paused", { cause }),
      ),
    );
    yield* (yield* KinRefreshObserver).touch(orgId, "shell");
    return true;
  }
  const checkpoint =
    result.status === "failed"
      ? job.checkpoint
      : result.checkpoint
        ? yield* encode(result.checkpoint)
        : null;
  const figures = result.figures?.length ? yield* encode(result.figures) : null;
  yield* sql`UPDATE kin_process_runs SET status=${result.status},outcome=${result.outcome},step=step+${result.status === "failed" ? 0 : 1},
   review_rev=${result.status === "failed" ? job.review_rev : (result.reviewRev ?? null)},checkpoint=${checkpoint},figures=${figures},due_at=${result.next ?? null},question=${result.question ?? null},updated_at=${now}
   WHERE ${where}`;
  // Keep at most 100 settled receipts; never evict a pending review or a wait.
  if (
    result.status === "done" ||
    result.status === "failed" ||
    result.status === "skipped" ||
    result.status === "stopped"
  ) {
    yield* sql`DELETE FROM kin_process_runs WHERE rowid IN (
      SELECT rowid FROM kin_process_runs WHERE org_id=${orgId} AND process_id=${job.process_id}
        AND status IN ('done','stopped','failed','skipped')
        ORDER BY updated_at DESC,rowid DESC LIMIT 16 OFFSET 100)`;
  }
  if (result.status !== "skipped") yield* (yield* KinRefreshObserver).touch(orgId, "shell");
  return true;
});

export const tick = Effect.fn("SpaceProcesses.tick")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [ready] =
    yield* sql`SELECT 1 FROM kin_space_processes WHERE org_id=${orgId} AND status='active' LIMIT 1`;
  if (!ready) return;
  yield* sql.withTransaction(enqueue(orgId, now));
  yield* sql.withTransaction(enqueueDates(orgId, now));
  for (let i = 0; i < 16; i++) {
    if (!(yield* sql.withTransaction(advance(orgId, now)))) break;
  }
});
