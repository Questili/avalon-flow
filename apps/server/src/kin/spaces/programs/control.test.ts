import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { run, person, actor, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
import { control, propose } from "./lifecycle.ts";
import type { Process } from "./model.ts";
import { cards, removedProcesses } from "./store.ts";
const runs = (ctx: Ctx, id: string) =>
  ctx.sql<{ runId: string; status: string; step: number; checkpoint: string | null }>`
    SELECT run_id AS "runId", status, step, checkpoint FROM kin_process_runs
    WHERE org_id = ${ctx.orgId} AND process_id = ${id} ORDER BY created_at, rowid`;
const stored = (ctx: Ctx, id: string) =>
  ctx.sql<{ status: string; rev: number; version: number }>`SELECT status, rev, version
    FROM kin_space_processes WHERE org_id = ${ctx.orgId} AND process_id = ${id}`.pipe(
    Effect.map(([row]) => row),
  );
const card = (ctx: Ctx, id: string) =>
  Effect.map(cards(person(ctx)), (all) => all.find((c) => c.id === id));
const reviewed: Process = {
  name: "Invented reviewed task",
  start: { when: "button" },
  steps: [
    { action: "requestApproval", with: { question: "File the invented task?" } },
    { action: "createTask", with: { title: "Invented: reviewed task" } },
  ],
};

const draft = (ctx: Ctx, def: Process) =>
  Effect.map(propose(actor(ctx), "wake-" + def.name, { draft: def }), (d) => ({
    id: d.workflow.id!,
    rev: d.rev,
  }));

it.effect("stops a paused workflow's waiting runs without resuming it", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id } = yield* draft(ctx, reviewed);
      yield* control(person(ctx), { id, rev: 1, action: "activate", requestId: "on" });
      yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "go" });
      yield* drain(ctx.orgId);
      const notPaused = yield* Effect.flip(
        control(person(ctx), { id, rev: 2, action: "stop", requestId: "early" }),
      );
      assert.strictEqual(reasonOf(notPaused), "invalid_state");
      yield* control(person(ctx), { id, rev: 2, action: "pause", requestId: "hold" });
      assert.strictEqual((yield* card(ctx, id))?.pending, true);

      yield* control(person(ctx), { id, rev: 3, action: "stop", requestId: "stop" });
      assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 4, version: 1 });
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["stopped"],
      );
      assert.isUndefined((yield* card(ctx, id))?.pending);
      const again = yield* Effect.flip(
        control(person(ctx), { id, rev: 4, action: "stop", requestId: "stop2" }),
      );
      assert.strictEqual(reasonOf(again), "invalid_state");
    }),
  ),
);

it.effect(
  "removes a draft or paused workflow, keeps its history, and lets the Chief restore it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { id } = yield* draft(ctx, reviewed);
        yield* control(person(ctx), { id, rev: 1, action: "activate", requestId: "on" });
        const whileOn = yield* Effect.flip(
          control(person(ctx), { id, rev: 2, action: "remove", requestId: "rm" }),
        );
        assert.strictEqual(reasonOf(whileOn), "invalid_state");
        yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "go" });
        yield* drain(ctx.orgId);
        yield* control(person(ctx), { id, rev: 2, action: "pause", requestId: "hold" });

        yield* control(person(ctx), { id, rev: 3, action: "remove", requestId: "rm" });
        assert.deepStrictEqual(yield* stored(ctx, id), { status: "removed", rev: 4, version: 1 });
        assert.isUndefined(yield* card(ctx, id));
        assert.deepStrictEqual(
          (yield* runs(ctx, id)).map((r) => r.status),
          ["stopped"],
        );
        assert.deepStrictEqual(yield* removedProcesses(person(ctx)), [
          { id, name: reviewed.name, rev: 4, version: 1 },
        ]);
        for (const action of ["activate", "remove", "stop"] as const) {
          const gone = yield* Effect.flip(
            control(person(ctx), { id, rev: 4, action, requestId: "x-" + action }),
          );
          assert.strictEqual(reasonOf(gone), "invalid_state");
        }
        const edit = yield* Effect.flip(
          propose(actor(ctx), "wake-2", { id, rev: 4, draft: reviewed }),
        );
        assert.strictEqual(reasonOf(edit), "invalid_state");

        const back = yield* propose(actor(ctx), "wake-3", { id, rev: 4, restore: 1 });
        assert.strictEqual(back.rev, 5);
        assert.deepStrictEqual(yield* stored(ctx, id), { status: "draft", rev: 5, version: 2 });
        assert.strictEqual((yield* card(ctx, id))?.status, "draft");
        assert.lengthOf(yield* removedProcesses(person(ctx)), 0);
        assert.lengthOf(yield* runs(ctx, id), 1);
      }),
    ),
);

it.effect("does not count removed workflows toward the eight, but restoring one does", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const made = [];
      for (let i = 1; i <= 8; i++)
        made.push(yield* draft(ctx, { ...reviewed, name: "Invented workflow " + i }));
      const full = yield* Effect.flip(draft(ctx, { ...reviewed, name: "Invented ninth" }));
      assert.strictEqual(reasonOf(full), "invalid_state");
      const first = made[0]!;
      yield* control(person(ctx), { ...first, action: "remove", requestId: "rm" });
      yield* draft(ctx, { ...reviewed, name: "Invented ninth" });
      assert.lengthOf(yield* cards(person(ctx)), 8);
      const over = yield* Effect.flip(
        propose(actor(ctx), "wake-r", { id: first.id, rev: first.rev + 1, restore: 1 }),
      );
      assert.strictEqual(reasonOf(over), "invalid_state");
    }),
  ),
);

it.effect("retries exactly the failed run and step, only while on", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id } = yield* draft(ctx, reviewed);
      yield* control(person(ctx), { id, rev: 1, action: "activate", requestId: "on" });
      yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "go" });
      const [queued] = yield* runs(ctx, id);
      // The runner's failure is out of scope here: a failed step with its checkpoint kept.
      yield* ctx.sql`UPDATE kin_process_runs SET status = 'failed', step = 1, checkpoint = '{"kept":1}',
        due_at = NULL, outcome = 'Stopped at step 2.'
        WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      const token = queued!.runId + ":1";
      assert.strictEqual((yield* card(ctx, id))?.retry, token);

      const wrong = yield* Effect.flip(
        control(person(ctx), {
          id,
          rev: 2,
          action: "retry",
          run: queued!.runId + ":0",
          requestId: "r0",
        }),
      );
      assert.strictEqual(reasonOf(wrong), "invalid_state");
      yield* control(person(ctx), { id, rev: 2, action: "pause", requestId: "hold" });
      const paused = yield* Effect.flip(
        control(person(ctx), { id, rev: 3, action: "retry", run: token, requestId: "r1" }),
      );
      assert.strictEqual(reasonOf(paused), "invalid_state");
      yield* control(person(ctx), { id, rev: 3, action: "activate", requestId: "on2" });

      yield* control(person(ctx), { id, rev: 4, action: "retry", run: token, requestId: "r2" });
      assert.deepStrictEqual(yield* runs(ctx, id), [
        { runId: queued!.runId, status: "queued", step: 1, checkpoint: '{"kept":1}' },
      ]);
      assert.isUndefined((yield* card(ctx, id))?.retry);
      const twice = yield* Effect.flip(
        control(person(ctx), { id, rev: 4, action: "retry", run: token, requestId: "r2" }),
      );
      assert.strictEqual(reasonOf(twice), "invalid_state");
    }),
  ),
);
