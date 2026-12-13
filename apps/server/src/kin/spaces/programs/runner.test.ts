import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { run, person, actor, at, chief, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
import type { KinPersonId } from "@t3tools/contracts";
import * as TestClock from "effect/testing/TestClock";
import { KinRecords, type Writer } from "../../work/KinRecords.ts";
import { control, propose } from "./lifecycle.ts";
import type { Process } from "./model.ts";
import { tick } from "./runner.ts";
import { cards } from "./store.ts";
/** Saves a draft through the Chief's own authoring path and turns it on as the owner would. */
const activated = Effect.fn("test.activated")(function* (ctx: Ctx, def: Process) {
  const draft = yield* propose(actor(ctx), "wake-1", { draft: def });
  const id = draft.workflow.id!;
  yield* control(person(ctx), { id, rev: draft.rev, action: "activate", requestId: "on-" + id });
  return { id, rev: draft.rev + 1 };
});

const runs = (ctx: Ctx, id: string) =>
  ctx.sql<{
    runId: string;
    status: string;
    step: number;
    checkpoint: string | null;
    dueAt: number | null;
  }>`
    SELECT run_id AS "runId", status, step, checkpoint, due_at AS "dueAt" FROM kin_process_runs
    WHERE org_id = ${ctx.orgId} AND process_id = ${id} ORDER BY created_at, rowid`;

const messages = (ctx: Ctx) =>
  ctx.sql<{ body: string }>`SELECT body FROM kin_messages
    WHERE org_id = ${ctx.orgId} AND chat_id = ${ctx.chat} AND kind = 'text' ORDER BY seq`.pipe(
    Effect.map((rows) => rows.map((row) => row.body)),
  );

const tasks = (ctx: Ctx, title: string) =>
  ctx.sql<{ key: string; createdBy: string }>`SELECT key, created_by_id AS "createdBy"
    FROM kin_records WHERE org_id = ${ctx.orgId} AND register_id = 'work' AND title = ${title}`;

const workCount = (ctx: Ctx) =>
  ctx.sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_records
    WHERE org_id = ${ctx.orgId} AND register_id = 'work'`.pipe(Effect.map(([row]) => row!.n));

const reviewOf = Effect.fn("test.reviewOf")(function* (ctx: Ctx, id: string) {
  const card = (yield* cards(person(ctx))).find((c) => c.id === id);
  const run = card?.review?.run;
  assert.isDefined(run);
  return run!;
});
const ownerWriter = (personId: KinPersonId): Writer => ({
  actor: { _tag: "person", personId },
  via: "owner",
  teamShared: true,
});

const weekly: Process = {
  name: "Invented weekly follow-up",
  start: { when: "button" },
  steps: [
    { action: "sendMessage", with: { text: "Invented: starting the weekly check." } },
    { action: "requestApproval", with: { question: "Create the weekly follow-up task?" } },
    { action: "createTask", with: { title: "Invented: weekly follow-up" } },
    { waitMinutes: 30 },
    { action: "sendMessage", with: { text: "Invented: follow-up filed." } },
  ],
};

it.effect("runs a button workflow only once on, through decline, approval and a wait", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const draft = yield* propose(actor(ctx), "wake-1", { draft: weekly });
      const id = draft.workflow.id!;
      const [stored] = yield* ctx.sql<{ status: string; rev: number }>`SELECT status, rev
        FROM kin_space_processes WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      assert.deepStrictEqual(stored, { status: "draft", rev: 1 });
      const notOn = yield* Effect.flip(
        control(person(ctx), { id, rev: 1, action: "run", requestId: "early" }),
      );
      assert.strictEqual(reasonOf(notOn), "invalid_state");
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 0);
      assert.lengthOf(yield* messages(ctx), 0);

      yield* control(person(ctx), { id, rev: 1, action: "activate", requestId: "on" });
      const stale = yield* Effect.flip(
        control(person(ctx), { id, rev: 1, action: "run", requestId: "first" }),
      );
      assert.strictEqual(reasonOf(stale), "invalid_state");

      // A doubled button press is one run.
      yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "first" });
      yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "first" });
      assert.lengthOf(yield* runs(ctx, id), 1);

      yield* drain(ctx.orgId);
      const [waiting] = yield* runs(ctx, id);
      assert.strictEqual(waiting!.status, "review");
      assert.isNotNull(waiting!.checkpoint);
      assert.deepStrictEqual(yield* messages(ctx), ["Invented: starting the weekly check."]);
      const first = yield* reviewOf(ctx, id);
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* messages(ctx), 1);

      yield* control(person(ctx), { id, rev: 2, action: "decline", run: first, requestId: "no" });
      const again = yield* Effect.flip(
        control(person(ctx), { id, rev: 2, action: "approve", run: first, requestId: "yes" }),
      );
      assert.strictEqual(reasonOf(again), "invalid_state");
      yield* drain(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]!.status, "stopped");
      assert.lengthOf(yield* tasks(ctx, "Invented: weekly follow-up"), 0);

      yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "second" });
      yield* drain(ctx.orgId);
      const second = yield* reviewOf(ctx, id);
      assert.notStrictEqual(second, first);
      yield* control(person(ctx), { id, rev: 2, action: "approve", run: second, requestId: "ok" });
      const doubled = yield* Effect.flip(
        control(person(ctx), { id, rev: 2, action: "approve", run: second, requestId: "ok" }),
      );
      assert.strictEqual(reasonOf(doubled), "invalid_state");

      // The checkpoint resumes after the approval: the opening message isn't sent again.
      yield* drain(ctx.orgId);
      const made = yield* tasks(ctx, "Invented: weekly follow-up");
      assert.lengthOf(made, 1);
      assert.strictEqual(made[0]!.createdBy, chief);
      const paused = (yield* runs(ctx, id))[1]!;
      assert.strictEqual(paused.status, "waiting");
      assert.strictEqual(paused.dueAt, 30 * 60_000);
      assert.isNotNull(paused.checkpoint);
      assert.deepStrictEqual(yield* messages(ctx), [
        "Invented: starting the weekly check.",
        "Invented: starting the weekly check.",
      ]);

      yield* TestClock.adjust("29 minutes");
      yield* drain(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[1]!.status, "waiting");
      yield* TestClock.adjust("1 minute");
      yield* drain(ctx.orgId);
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["stopped", "done"],
      );
      assert.lengthOf(yield* tasks(ctx, "Invented: weekly follow-up"), 1);
      assert.deepStrictEqual((yield* messages(ctx)).slice(2), ["Invented: follow-up filed."]);
    }),
  ),
);

it.effect("does no approved work once the Chief is revoked, and keeps the run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Invented approval then task",
        start: { when: "button" },
        steps: [
          { action: "requestApproval", with: { question: "File the venue task?" } },
          { action: "createTask", with: { title: "Invented: venue task" } },
        ],
      });
      yield* control(person(ctx), { id, rev, action: "run", requestId: "go" });
      yield* drain(ctx.orgId);
      const review = yield* reviewOf(ctx, id);
      yield* control(person(ctx), { id, rev, action: "approve", run: review, requestId: "yes" });
      assert.strictEqual((yield* runs(ctx, id))[0]!.status, "queued");

      yield* ctx.sql`UPDATE kin_agents SET retired_at = ${at}
        WHERE org_id = ${ctx.orgId} AND agent_id = ${chief}`;
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented: venue task"), 0);
      const [stored] = yield* ctx.sql<{ status: string }>`SELECT status FROM kin_space_processes
        WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      assert.strictEqual(stored!.status, "paused");
      assert.notInclude(["done", "executing"], (yield* runs(ctx, id))[0]!.status);
    }),
  ),
);

it.effect("still does nothing when the owner loses owner access after approving", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Invented approval then message",
        start: { when: "button" },
        steps: [
          { action: "requestApproval", with: { question: "Tell me when done?" } },
          { action: "createTask", with: { title: "Invented: after access change" } },
          { action: "sendMessage", with: { text: "Invented: done." } },
        ],
      });
      yield* control(person(ctx), { id, rev, action: "run", requestId: "go" });
      yield* drain(ctx.orgId);
      const review = yield* reviewOf(ctx, id);
      yield* control(person(ctx), { id, rev, action: "approve", run: review, requestId: "yes" });
      yield* ctx.sql`UPDATE kin_people SET access = 'member'
        WHERE org_id = ${ctx.orgId} AND person_id = ${ctx.personId}`;
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented: after access change"), 0);
      assert.lengthOf(yield* messages(ctx), 0);
    }),
  ),
);

it.effect("answers each change of A→B→A inside one interval, making one Work task", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const writer = ownerWriter(ctx.personId);
      const { row } = yield* records.create(ctx.orgId, writer, {
        originKey: "invented-venue",
        list: "work",
        title: "Invented: venue booking",
        owner: { _tag: "person", personId: ctx.personId },
      });
      const { id } = yield* activated(ctx, {
        name: "Invented review when started",
        start: { when: "changed", list: "work", field: "state", becomes: "doing" },
        steps: [
          {
            action: "createTask",
            with: {
              title: { calculation: "join", values: ["Invented review: ", { field: "title" }] },
            },
          },
        ],
      });
      const doing = yield* records.update(ctx.orgId, writer, row.key, { state: "doing" }, row.rev);
      yield* records.update(ctx.orgId, writer, row.key, { state: row.state }, doing.rev);
      assert.lengthOf(yield* runs(ctx, id), 2);
      const before = yield* workCount(ctx);

      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented review: Invented: venue booking"), 1);
      assert.strictEqual(yield* workCount(ctx), before + 1);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["done", "skipped"],
      );
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 2);
      assert.strictEqual(yield* workCount(ctx), before + 1);
    }),
  ),
);

it.effect("never fires a workflow from its own Work task", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const { id } = yield* activated(ctx, {
        name: "Invented follow-up for every task",
        start: { when: "created", list: "work" },
        steps: [
          {
            action: "createTask",
            with: {
              title: { calculation: "join", values: ["Invented follow-up: ", { field: "title" }] },
            },
          },
        ],
      });
      const before = yield* workCount(ctx);
      yield* records.create(ctx.orgId, ownerWriter(ctx.personId), {
        originKey: "invented-supplier",
        list: "work",
        title: "Invented: call the supplier",
        owner: { _tag: "person", personId: ctx.personId },
      });
      assert.lengthOf(yield* runs(ctx, id), 1);
      yield* drain(ctx.orgId);
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented follow-up: Invented: call the supplier"), 1);
      assert.strictEqual(yield* workCount(ctx), before + 2);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["done"],
      );
    }),
  ),
);

it.effect("an interval fires once after downtime, and a pause suppresses the next run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Stock cycle",
        start: { when: "every", minutes: 5 },
        steps: [{ remember: "price", value: 20 }],
        figures: { Total: { calculation: "multiply", values: [{ variable: "price" }, 3] } },
      });
      yield* TestClock.adjust("24 minutes");
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 1);
      const [card] = yield* cards(person(ctx));
      assert.deepStrictEqual(card?.figures, [{ label: "Total", value: "60" }]);
      yield* control(person(ctx), { id, rev, action: "pause", requestId: "pause" });
      yield* TestClock.adjust("5 minutes");
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 1);
    }),
  ),
);

it.effect("an approval cannot silently apply to a different record revision", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Check the quote",
        start: { when: "created", list: "work" },
        steps: [
          { action: "requestApproval", with: { question: { field: "title" } } },
          { action: "createTask", with: { title: "Order print" } },
        ],
      });
      const records = yield* KinRecords;
      const writer = ownerWriter(ctx.personId);
      const { row } = yield* records.create(ctx.orgId, writer, {
        originKey: "quote",
        list: "work",
        title: "Order 20 copies?",
        owner: { _tag: "person", personId: ctx.personId },
      });
      yield* tick(ctx.orgId);
      const review = yield* reviewOf(ctx, id);
      yield* records.update(ctx.orgId, writer, row.key, { title: "Order 90 copies?" }, row.rev);
      yield* control(person(ctx), {
        id,
        rev,
        action: "approve",
        requestId: "old-quote",
        run: review,
      });
      yield* tick(ctx.orgId);
      assert.isEmpty(yield* tasks(ctx, "Order print"));
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
    }),
  ),
);

it.effect("rejects a bad source before saving, and timeouts end rather than retry forever", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const flow = {
        name: "Review",
        start: { when: "changed", list: "work", field: "ammount" },
        steps: [{ stop: true }],
      } as const;
      const rejected = yield* Effect.flip(propose(actor(ctx), "bad", { draft: flow }));
      assert.strictEqual(reasonOf(rejected), "not_allowed");
      assert.isEmpty(yield* cards(person(ctx)));
      const { id, rev } = yield* activated(ctx, {
        name: "Review period",
        start: { when: "button" },
        steps: [
          { waitUntil: false, timeoutMinutes: 2 },
          { action: "createTask", with: { title: "Should never appear" } },
        ],
      });
      yield* control(person(ctx), { id, rev, action: "run", requestId: "timer" });
      yield* tick(ctx.orgId);
      yield* TestClock.adjust("3 minutes");
      yield* tick(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
      assert.isUndefined((yield* cards(person(ctx)))[0]?.retry);
      assert.isEmpty(yield* tasks(ctx, "Should never appear"));
    }),
  ),
);

it.effect("retries a failed write from its saved step without repeating earlier work", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Two checks",
        start: { when: "button" },
        steps: [
          { action: "createTask", with: { title: "First check" } },
          { action: "createTask", with: { title: "Second check" } },
        ],
      });
      yield* ctx.sql`CREATE TRIGGER fail_second BEFORE INSERT ON kin_records WHEN NEW.title='Second check'
      BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      yield* control(person(ctx), { id, rev, action: "run", requestId: "two" });
      yield* tick(ctx.orgId);
      const failed = (yield* runs(ctx, id))[0]!;
      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(failed.step, 1);
      assert.isNotNull(failed.checkpoint);
      assert.lengthOf(yield* tasks(ctx, "First check"), 1);
      assert.isEmpty(yield* tasks(ctx, "Second check"));
      const retry = (yield* cards(person(ctx)))[0]?.retry;
      assert.isDefined(retry);
      yield* ctx.sql`DROP TRIGGER fail_second`;
      yield* control(person(ctx), { id, rev, action: "retry", run: retry!, requestId: "fix" });
      yield* tick(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "done");
      assert.lengthOf(yield* tasks(ctx, "First check"), 1);
      assert.lengthOf(yield* tasks(ctx, "Second check"), 1);
    }),
  ),
);
