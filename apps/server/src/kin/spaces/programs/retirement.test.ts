import { updateList } from "../../work/ownerMoney.ts";
import { defineList, proposalFor, listDef } from "../../work/registers.ts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KinSpaces from "../KinSpaces.ts";
import { run, person, actor, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
import { control, propose } from "./lifecycle.ts";
import type { Process } from "./model.ts";
import { cards } from "./store.ts";
// Changing and retiring Space workflows. Invented company and work only.
const runs = (ctx: Ctx, id: string) =>
  ctx.sql<{ status: string }>`SELECT status FROM kin_process_runs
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

it.effect("refuses to edit a workflow that is on or still has pending runs", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const reviewOf = (id: string) =>
        Effect.map(card(ctx, id), (c) => {
          assert.isDefined(c?.review?.run);
          return c!.review!.run;
        });
      for (const clear of ["stop", "decline", "approve"] as const) {
        const def = { ...reviewed, name: "Invented edit after " + clear };
        const revised = { ...def, steps: def.steps.slice(1) };
        const edit = (rev: number) =>
          propose(actor(ctx), "wake-edit-" + clear + rev, { id, rev, draft: revised });
        const { id } = yield* draft(ctx, def);
        yield* control(person(ctx), { id, rev: 1, action: "activate", requestId: "on" + clear });
        assert.strictEqual(reasonOf(yield* Effect.flip(edit(2))), "invalid_state");
        yield* control(person(ctx), { id, rev: 2, action: "run", requestId: "go" + clear });
        yield* drain(ctx.orgId);

        yield* control(person(ctx), { id, rev: 2, action: "pause", requestId: "hold" + clear });
        assert.strictEqual(reasonOf(yield* Effect.flip(edit(3))), "invalid_state");
        assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });

        let rev = 3;
        if (clear === "stop") {
          yield* control(person(ctx), { id, rev, action: "stop", requestId: "stop" });
          rev += 1;
        } else {
          // A review is answered while on, then the workflow is paused again for the edit.
          yield* control(person(ctx), { id, rev, action: "activate", requestId: "back" + clear });
          const review = yield* reviewOf(id);
          yield* control(person(ctx), {
            id,
            rev: rev + 1,
            action: clear,
            run: review,
            requestId: clear,
          });
          yield* drain(ctx.orgId);
          yield* control(person(ctx), {
            id,
            rev: rev + 1,
            action: "pause",
            requestId: "again" + clear,
          });
          rev += 2;
        }
        const saved = yield* edit(rev);
        assert.strictEqual(saved.workflow.version, 2);
        assert.deepStrictEqual(yield* stored(ctx, id), {
          status: "draft",
          rev: rev + 1,
          version: 2,
        });
        const before = (yield* runs(ctx, id)).map((r) => r.status);
        yield* drain(ctx.orgId);
        assert.deepStrictEqual(
          (yield* runs(ctx, id)).map((r) => r.status),
          before,
        );
      }
    }),
  ),
);

it.effect("archiving a list pauses its triggers and nested writes, not unrelated workflows", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      const people = [{ _tag: "person" as const, orgId, personId }];
      const shared = yield* proposalFor(orgId, {
        autoPrefix: true,
        team: true,
        name: "Equipment Checks",
        fields: [{ label: "Desk", type: "text" }],
      });
      yield* defineList(orgId, shared, 0);
      const list = `list:${shared.id}`;
      const watch = yield* draft(ctx, {
        ...reviewed,
        name: "Watch checks",
        start: { when: "created", list },
      });
      const write = yield* draft(ctx, {
        name: "Log checks",
        start: { when: "every", minutes: 15 },
        steps: [
          // oxlint-disable-next-line unicorn/no-thenable -- The conditional step requires a then branch.
          { if: true, then: [{ action: "createEntry", with: { list, title: "Invented check" } }] },
        ],
      });
      const other = yield* draft(ctx, {
        ...reviewed,
        name: "Unrelated",
        steps: [{ action: "createTask", with: { title: list } }],
      });
      for (const flow of [watch, write, other]) {
        yield* control(person(ctx), { ...flow, action: "activate", requestId: flow.id });
      }
      const rev = (yield* listDef(orgId, shared.id))!.rev;
      const change = (archived: boolean, rev: number) =>
        updateList(people, { orgId, list: shared.id, rev, archived });
      yield* Effect.flip(change(true, rev + 1));
      assert.strictEqual((yield* stored(ctx, watch.id))?.status, "active");
      const archived = yield* change(true, rev);
      for (const flow of [watch, write]) {
        assert.deepStrictEqual(yield* stored(ctx, flow.id), {
          status: "paused",
          rev: 3,
          version: 1,
        });
        assert.isTrue((yield* card(ctx, flow.id))?.listArchived);
        yield* Effect.flip(
          control(person(ctx), {
            id: flow.id,
            rev: 3,
            action: "activate",
            requestId: "blocked" + flow.id,
          }),
        );
      }
      assert.strictEqual((yield* stored(ctx, other.id))?.status, "active");
      const [schedule] =
        yield* ctx.sql`SELECT next_at FROM kin_space_processes WHERE org_id=${orgId} AND process_id=${write.id}`;
      assert.deepStrictEqual(schedule, { next_at: null });
      yield* change(false, archived.rev);
      for (const flow of [watch, write]) {
        assert.strictEqual((yield* stored(ctx, flow.id))?.status, "paused");
        assert.isUndefined((yield* card(ctx, flow.id))?.listArchived);
        yield* control(person(ctx), {
          id: flow.id,
          rev: 3,
          action: "activate",
          requestId: "resume" + flow.id,
        });
      }
    }),
  ),
);

it.effect("archiving a team Space pauses its workflows, and restoring it leaves them paused", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const space = "team-inventedrota00001";
      const caller = KinSpaces.personCaller(
        [{ _tag: "person", orgId: ctx.orgId, personId: ctx.personId }],
        ctx.orgId,
        "kin.spaces.shape",
      );
      if (!("person" in caller)) return yield* caller;
      const team = { orgId: ctx.orgId, space, team: true as const };
      yield* KinSpaces.shape(caller, {
        ...team,
        space: "tasks",
        rev: 0,
        create: { id: space, name: "Invented rota" },
      });
      const filing: Process = {
        name: "Invented rota task",
        start: { when: "button" },
        steps: [{ action: "createTask", with: { title: "Invented: rota task" } }],
      };
      const inTeam = { ...person(ctx), space };
      const made = yield* propose({ ...actor(ctx), space }, "wake-rota", { draft: filing });
      const id = made.workflow.id!;
      yield* control(inTeam, { id, rev: 1, action: "activate", requestId: "on" });
      yield* control(inTeam, { id, rev: 2, action: "run", requestId: "go" });
      yield* drain(ctx.orgId);
      const elsewhere = yield* draft(ctx, { ...filing, name: "Invented personal task" });
      yield* control(person(ctx), { ...elsewhere, action: "activate", requestId: "mine" });

      const history = ctx.sql`SELECT
        (SELECT json_group_array(status) FROM kin_process_runs WHERE org_id=${ctx.orgId} AND process_id=${id}) AS runs,
        (SELECT COUNT(*) FROM kin_process_versions WHERE org_id=${ctx.orgId} AND process_id=${id}) AS versions,
        (SELECT COUNT(*) FROM kin_records WHERE org_id=${ctx.orgId} AND register_id='work'
          AND title='Invented: rota task') AS tasks`;
      const kept = yield* history;
      assert.deepStrictEqual(kept, [{ runs: '["done"]', versions: 1, tasks: 1 }]);

      yield* KinSpaces.shape(caller, { ...team, rev: 1, archive: true });
      assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });
      assert.strictEqual((yield* stored(ctx, elsewhere.id))?.status, "active");

      yield* KinSpaces.shape(caller, { ...team, rev: 2, archive: false });
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });
      assert.deepStrictEqual(yield* history, kept);
    }),
  ),
);

it.effect(
  "only the private Space holder can retire it; restoring brings back pins, not active workflows",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { sql, orgId, personId } = ctx;
        const space = "mine-inventedrota00001";
        const target = { orgId, space };
        const people = [{ _tag: "person" as const, orgId, personId }];
        const caller = KinSpaces.personCaller(people, orgId, "kin.spaces.shape");
        if (!("person" in caller)) return yield* caller;
        yield* sql`INSERT INTO kin_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${orgId}, ${space}, ${personId}, 1, '{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[]}]}', 'person:owner','rpc',1)`;
        const pin = "space:" + space;
        yield* KinSpaces.setBar(people, { orgId, scope: "personal", rev: 0, tabs: [pin] });
        const made = yield* propose({ ...actor(ctx), space }, "private", { draft: reviewed });
        const id = made.workflow.id!;
        yield* control(
          { ...person(ctx), space },
          { id, rev: 1, action: "activate", requestId: "on" },
        );
        const change = (rev: number, archive: boolean) =>
          KinSpaces.shape(caller, { ...target, rev, archive });
        assert.isTrue((yield* change(1, true)).ok);
        assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });
        const hidden = yield* KinSpaces.list(people, orgId);
        assert.isTrue(hidden.spaces.find((s) => s.id === space)?.archived);
        assert.deepStrictEqual(hidden.bar.personal.tabs, []);
        yield* Effect.flip(KinSpaces.checkProcessSpace({ ...person(ctx), space }));
        assert.isTrue((yield* change(2, false)).ok);
        assert.deepStrictEqual((yield* KinSpaces.list(people, orgId)).bar.personal.tabs, [pin]);
        assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });
        yield* Effect.flip(KinSpaces.shape(caller, { ...target, rev: 3, restore: 2 }));
      }),
    ),
);
