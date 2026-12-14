import { updateList } from "../../work/ownerMoney.ts";
import { defineList, proposalFor, listDef } from "../../work/registers.ts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { KinPersonId, type KinSpaceShapeInput } from "@t3tools/contracts";
import { KinChatService } from "../../chat/KinChatService.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import * as Clients from "../../work/ownerClients.ts";
import * as KinSpaces from "../KinSpaces.ts";
import { run, person, actor, at, chief, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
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

it.effect(
  "only owners can pause one another’s shared workflows, never change them or see private work",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId, personId, sql } = ctx;
        const meera = KinPersonId.make("meera");
        const lead = KinPersonId.make("lead");
        const member = KinPersonId.make("member");
        yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at) VALUES
        (${meera},${orgId},'meera','Meera','co_owner',${at}),
        (${lead},${orgId},'lead','Lead','member',${at}),
        (${member},${orgId},'member','Member','member',${at})`;
        yield* scopesNamed(orgId);
        const who = (id: KinPersonId) => ({ _tag: "person" as const, orgId, personId: id });
        yield* Clients.createProject([who(personId)], {
          orgId,
          name: "Invented rota",
          owner: who(lead),
          clientRequestId: "project",
        });
        const team = "team-inventedrota00001";
        const personal = "mine-inventedrota00001";
        for (const [space, audience] of [
          [team, ""],
          [personal, personId],
        ] as const) {
          yield* sql`INSERT INTO kin_space_shapes (org_id,space_id,person_id,rev,body_json,set_by,via,set_at)
        VALUES (${orgId},${space},${audience},1,'{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[{"type":"slot","id":"tasks","slot":"taskQueue"}]}]}','person:owner','rpc',1)`;
        }
        const view = (id: KinPersonId, space: string) =>
          KinSpaces.view([who(id)], { orgId, space });
        const tap = (
          id: KinPersonId,
          space: string,
          processAction: NonNullable<KinSpaceShapeInput["processAction"]>,
        ) =>
          Effect.gen(function* () {
            const caller = KinSpaces.personCaller([who(id)], orgId, "kin.spaces.shape");
            if (!("person" in caller)) return yield* caller;
            return yield* KinSpaces.shape(caller, { orgId, space, processAction });
          });
        const privateFlow = yield* propose({ ...actor(ctx), space: personal }, "personal", {
          draft: reviewed,
        });
        const privateId = privateFlow.workflow.id!;
        yield* tap(personId, personal, {
          id: privateId,
          action: "activate",
          rev: 1,
          requestId: "private",
        });
        assert.strictEqual((yield* view(personId, personal)).processes?.[0]?.id, privateId);
        assert.deepStrictEqual(
          yield* cards({ orgId, personId: meera, space: personal }, "owners"),
          [],
        );
        for (const outsider of [meera, lead, member]) {
          yield* Effect.flip(view(outsider, personal));
          yield* Effect.flip(
            tap(outsider, personal, {
              id: privateId,
              action: "pause",
              rev: 2,
              requestId: "private-" + outsider,
            }),
          );
        }
        yield* sql`INSERT INTO kin_orgs VALUES ('elsewhere','Another company',${at})`;
        yield* sql`INSERT INTO kin_space_processes(org_id,process_id,space_id,person_id,agent_id,rev,version,status,event,changed_at)
        VALUES ('elsewhere','foreign','tasks','maker','chief',2,1,'active','button',1)`;
        yield* sql`INSERT INTO kin_process_versions(org_id,process_id,version,body,created_at)
        VALUES ('elsewhere','foreign',1,${JSON.stringify(reviewed)},1)`;
        yield* Effect.flip(
          tap(meera, "tasks", {
            id: "foreign",
            action: "pause",
            rev: 2,
            requestId: "other-company",
          }),
        );
        for (const [maker, peer, space] of [
          [personId, meera, "tasks"],
          [meera, personId, team],
        ] as const) {
          const made = yield* propose(
            { ...actor(ctx), personId: maker, space },
            "shared-" + maker,
            { draft: reviewed },
          );
          const id = made.workflow.id!;
          const press = (
            as: KinPersonId,
            action: NonNullable<KinSpaceShapeInput["processAction"]>["action"],
            rev: number,
          ) => tap(as, space, { id, action, rev, requestId: action + as + space });
          yield* press(maker, "activate", 1);
          yield* press(maker, "run", 2);
          yield* drain(orgId);
          assert.isDefined((yield* view(maker, space)).processes?.[0]?.review);
          for (const outsider of [lead, member]) {
            assert.isUndefined((yield* view(outsider, space)).processes);
            yield* Effect.flip(press(outsider, "pause", 2));
          }
          const visible = (yield* view(peer, space)).processes;
          assert.deepStrictEqual(
            visible?.map((flow) => flow.id),
            [id],
          );
          assert.isString(visible?.[0]?.otherMaker);
          if (maker === meera) assert.strictEqual(visible?.[0]?.otherMaker, "Meera");
          assert.isUndefined(visible?.[0]?.review);
          assert.notInclude(JSON.stringify(visible), "File the invented task?");
          assert.isUndefined(
            (yield* KinSpaces.list([who(peer)], orgId)).spaces.find((one) => one.id === space)
              ?.needsYou,
          );
          yield* Effect.flip(press(peer, "pause", 1));
          for (const action of ["run", "approve", "decline", "retry"] as const)
            yield* Effect.flip(press(peer, action, 2));
          assert.isTrue((yield* press(peer, "pause", 2)).ok);
          for (const action of ["activate", "remove", "stop"] as const)
            yield* Effect.flip(press(peer, action, 3));
          yield* Effect.flip(
            propose({ ...actor(ctx), personId: peer, space }, "edit-" + peer, {
              id,
              rev: 3,
              draft: { ...reviewed, name: "Changed by peer" },
            }),
          );
          assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });
          assert.deepStrictEqual(yield* runs(ctx, id), [{ status: "review" }]);
          yield* press(maker, "activate", 3);
          assert.isDefined((yield* view(maker, space)).processes?.[0]?.review);
          if (maker === personId)
            yield* (yield* KinChatService).createDirect(who(meera), { orgId, agentId: chief });
        }
      }),
    ),
);

it.effect("owners can retire only inactive shared workflows left by a former owner", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { sql, orgId, personId } = ctx;
      const maker = KinPersonId.make("meera");
      const member = KinPersonId.make("dev");
      yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at) VALUES
      (${maker},${orgId},'meera','Meera','co_owner',${at}),
      (${member},${orgId},'dev','Dev','member',${at})`;
      yield* (yield* KinChatService).createDirect(
        { _tag: "person", orgId, personId: maker },
        { orgId, agentId: chief },
      );
      const make = (space: string, name: string) =>
        propose({ ...actor(ctx), space, personId: maker }, name, { draft: { ...reviewed, name } });
      const shared = (yield* make("tasks", "Rota")).workflow.id!;
      const paused = (yield* make("tasks", "Checks")).workflow.id!;
      yield* make("team", "Not a shared Space");
      const asMaker = { ...person(ctx), personId: maker };
      yield* control(asMaker, { id: paused, rev: 1, action: "activate", requestId: "start" });
      const remove = (id: string, rev: number, as = personId) =>
        control(
          { ...person(ctx), personId: as },
          { id, rev, action: "remove", requestId: "remove-" + id },
        );
      const visible = (id: string) =>
        cards(person(ctx), "owners").pipe(Effect.map((all) => all.find((c) => c.id === id)));
      assert.isUndefined((yield* visible(paused))?.canRemoveOther);
      yield* Effect.flip(remove(paused, 2));
      yield* Effect.flip(remove(shared, 1));
      yield* sql`UPDATE kin_people SET access='member' WHERE org_id=${orgId} AND person_id=${maker}`;
      assert.isTrue((yield* visible(shared))?.canRemoveOther);
      assert.strictEqual((yield* visible(paused))?.status, "paused");
      yield* Effect.flip(remove(paused, 2));
      yield* Effect.flip(remove(shared, 1, member));
      yield* sql`UPDATE kin_people SET access='co_owner' WHERE org_id=${orgId} AND person_id=${maker}`;
      yield* Effect.flip(remove(shared, 1));
      yield* sql`UPDATE kin_people SET access='member' WHERE org_id=${orgId} AND person_id=${maker}`;
      yield* remove(shared, 1);
      assert.isUndefined(yield* visible(shared));
      yield* sql`UPDATE kin_people SET access='co_owner', removed_at=${at} WHERE org_id=${orgId} AND person_id=${maker}`;
      const left = yield* visible(paused);
      assert.strictEqual(left?.otherMaker, "Meera");
      assert.strictEqual(left?.summary, "");
      assert.isTrue(left?.canRemoveOther);
      yield* Effect.flip(
        control(person(ctx), { id: paused, rev: 3, action: "activate", requestId: "resume" }),
      );
      yield* remove(paused, 3);
      assert.strictEqual((yield* stored(ctx, paused))?.status, "removed");
      assert.deepStrictEqual(yield* cards({ ...person(ctx), space: "team" }, "owners"), []);
    }),
  ),
);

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
  "team Space view omits another owner's held-client workflow and counts only hidden active ones",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { sql, orgId, personId } = ctx;
        const meera = KinPersonId.make("meera");
        yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at) VALUES
          (${meera},${orgId},'meera','Meera','co_owner',${at})`;
        yield* scopesNamed(orgId);
        const who = (id: KinPersonId) => ({ _tag: "person" as const, orgId, personId: id });
        yield* (yield* KinChatService).createDirect(who(meera), { orgId, agentId: chief });
        const client = yield* Clients.createParty([who(meera)], {
          orgId,
          name: "Secret Client Co",
          clientRequestId: "secret-client",
        });
        const space = "team-inventedhidden001";
        const caller = KinSpaces.personCaller([who(personId)], orgId, "kin.spaces.shape");
        if (!("person" in caller)) return yield* caller;
        yield* KinSpaces.shape(caller, {
          orgId,
          space: "tasks",
          team: true,
          rev: 0,
          create: { id: space, name: "Team ops" },
        });
        const ownFlow: Process = {
          name: "Visible own workflow",
          start: { when: "button" },
          steps: [{ action: "createTask", with: { title: "Invented: own task" } }],
        };
        const heldActive: Process = {
          name: "Secret Client Co renewal",
          start: { when: "created", list: "work" },
          condition: { calculation: "equal", values: [{ field: "client" }, client.key] },
          steps: [{ action: "createTask", with: { title: "Invented: secret renewal" } }],
        };
        const heldPaused: Process = {
          ...heldActive,
          name: "Secret Client Co paused check",
        };
        const privateList = yield* proposalFor(orgId, {
          autoPrefix: true,
          team: true,
          name: "Board Notes",
          fields: [{ label: "Topic", type: "text" }],
        });
        yield* defineList(orgId, privateList, 0);
        const listActive: Process = {
          name: "Board Notes tracker",
          start: { when: "created", list: `list:${privateList.id}` },
          steps: [{ action: "createTask", with: { title: "Invented: board follow-up" } }],
        };
        const own = yield* propose({ ...actor(ctx), space }, "own-1", { draft: ownFlow });
        yield* control(
          { ...person(ctx), space },
          { id: own.workflow.id!, rev: 1, action: "activate", requestId: "own-on" },
        );
        const meeraActive = yield* propose({ ...actor(ctx), personId: meera, space }, "m-1", {
          draft: heldActive,
        });
        yield* control(
          { ...person(ctx), personId: meera, space },
          { id: meeraActive.workflow.id!, rev: 1, action: "activate", requestId: "m-on" },
        );
        const meeraListActive = yield* propose({ ...actor(ctx), personId: meera, space }, "m-3", {
          draft: listActive,
        });
        yield* control(
          { ...person(ctx), personId: meera, space },
          { id: meeraListActive.workflow.id!, rev: 1, action: "activate", requestId: "m-3-on" },
        );
        yield* propose({ ...actor(ctx), personId: meera, space }, "m-2", { draft: heldPaused });
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-secret', ${orgId}, ${client.recordId}, ${personId}, ${at + 86_400_000}, 'person', ${meera}, ${at})`;
        yield* updateList([who(meera)], {
          orgId,
          list: privateList.id,
          rev: (yield* listDef(orgId, privateList.id))!.rev,
          team: false,
        });

        const ownerView = yield* KinSpaces.view([who(personId)], { orgId, space });
        assert.deepStrictEqual(
          ownerView.processes?.map((flow) => flow.name),
          ["Visible own workflow"],
        );
        assert.notInclude(JSON.stringify(ownerView), "Secret Client Co");
        assert.notInclude(JSON.stringify(ownerView), "Board Notes");
        assert.strictEqual(ownerView.team?.hiddenWorkflows, 2);

        const meeraView = yield* KinSpaces.view([who(meera)], { orgId, space });
        assert.include(
          meeraView.processes?.map((flow) => flow.name) ?? [],
          "Secret Client Co renewal",
        );
        assert.isUndefined(meeraView.team?.hiddenWorkflows);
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
