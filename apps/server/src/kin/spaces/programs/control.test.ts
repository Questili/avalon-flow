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

it.effect(
  "a draft that leaves out earlier parts says what it dropped, and an unchanged one says nothing",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const full: Process = {
          ...reviewed,
          condition: { calculation: "equal", values: [1, 1] },
          figures: { Asked: "yes" },
        };
        const { id, rev } = yield* draft(ctx, full);
        const same = yield* propose(actor(ctx), "same", { id, rev, draft: full });
        assert.isUndefined(same.workflow.dropped);
        const slim = yield* propose(actor(ctx), "slim", {
          id,
          rev: same.rev,
          draft: { ...reviewed, steps: reviewed.steps.slice(1) },
        });
        assert.strictEqual(
          slim.workflow.dropped,
          "Left out of this version: the condition, figure “Asked”, 1 of 2 steps. Tell the person, or draft again including them.",
        );
      }),
    ),
);

it.effect("the Chief discards only its own draft that was never turned on", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const fresh = yield* draft(ctx, reviewed);
      const gone = yield* propose(actor(ctx), "undo", { ...fresh, discard: true });
      assert.strictEqual(gone.receipt, "Workflow removed. Your Chief can bring it back.");
      assert.deepStrictEqual(yield* stored(ctx, fresh.id), {
        status: "removed",
        rev: 2,
        version: 1,
      });
      assert.isUndefined(yield* card(ctx, fresh.id));

      const once = yield* draft(ctx, { ...reviewed, name: "Invented once on" });
      yield* control(person(ctx), { ...once, action: "activate", requestId: "on" });
      yield* control(person(ctx), { id: once.id, rev: 2, action: "pause", requestId: "off" });
      const discard = (rev: number) =>
        Effect.flip(propose(actor(ctx), "undo-" + rev, { id: once.id, rev, discard: true }));
      const paused = yield* discard(3);
      const edited = yield* propose(actor(ctx), "edit", { id: once.id, rev: 3, draft: reviewed });
      for (const refusal of [paused, yield* discard(edited.rev)])
        assert.strictEqual(
          refusal.message,
          "Only a draft that was never turned on can be discarded. Pause or remove this one in the Space; its history stays.",
        );
      assert.strictEqual((yield* stored(ctx, once.id))?.status, "draft");

      const peer = yield* draft(ctx, { ...reviewed, name: "Invented peer draft" });
      yield* ctx.sql`UPDATE kin_space_processes SET person_id = 'someone-else'
        WHERE org_id = ${ctx.orgId} AND process_id = ${peer.id}`;
      const notTheirs = yield* Effect.flip(
        propose(actor(ctx), "undo-peer", { ...peer, discard: true }),
      );
      assert.strictEqual(reasonOf(notTheirs), "not_allowed");
      assert.strictEqual((yield* stored(ctx, peer.id))?.status, "draft");
    }),
  ),
);
