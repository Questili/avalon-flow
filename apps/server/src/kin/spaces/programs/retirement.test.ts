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
import { directKey } from "../../lead/LeadAccess.ts";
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
          const held = (yield* view(peer, space)).processes?.[0];
          if (space === team) assert.isTrue(held?.pending);
          else assert.isUndefined(held?.pending);
          assert.isUndefined(held?.review);
          assert.isUndefined(held?.latest);
          yield* press(maker, "activate", 3);
          assert.isDefined((yield* view(maker, space)).processes?.[0]?.review);
          if (maker === personId)
            yield* (yield* KinChatService).createDirect(who(meera), { orgId, agentId: chief });
        }
      }),
    ),
);

it.effect("a pause by another owner tells the maker once, from the screen or a Chief", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId, sql } = ctx;
      const meera = KinPersonId.make("meera");
      const member = KinPersonId.make("member");
      yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at) VALUES
      (${meera},${orgId},'meera','Meera','co_owner',${at}),
      (${member},${orgId},'member','Member','member',${at})`;
      yield* scopesNamed(orgId);
      const who = (id: KinPersonId) => ({ _tag: "person" as const, orgId, personId: id });
      const meeraChat = (yield* (yield* KinChatService).createDirect(who(meera), {
        orgId,
        agentId: chief,
      })).chatId;
      const told = (to: KinPersonId) =>
        sql<{ body: string }>`SELECT m.body FROM kin_messages m
          JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          WHERE m.org_id = ${orgId} AND c.direct_key = ${directKey(to, chief)}
            AND m.body LIKE '% paused “%' ORDER BY m.seq`.pipe(
          Effect.map((rows) => rows.map((row) => row.body)),
        );
      const tap = (as: KinPersonId, id: string, action: "activate" | "pause", rev: number) =>
        Effect.gen(function* () {
          const caller = KinSpaces.personCaller([who(as)], orgId, "kin.spaces.shape");
          if (!("person" in caller)) return yield* caller;
          return yield* KinSpaces.shape(caller, {
            orgId,
            space: "tasks",
            processAction: { id, action, rev, requestId: action + as + rev },
          });
        });
      // Meera asks her Chief in her own chat with it: this turn is hers.
      const [seat] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM kin_chat_members WHERE chat_id = ${meeraChat} AND person_id = ${meera}`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('meera-ask', ${orgId}, ${meeraChat}, 1000, 'human', ${meera}, ${seat!.memberId},
          'member', 'text', 'Pause the weekly numbers.', '[]', 'posted', ${at})`;
      yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('meera-wake', ${orgId}, ${chief}, 'chief-thread', 'test', 0, 'running',
          '["meera-event"]', 'owner_only')`;
      const event = {
        _tag: "chat.message",
        orgId,
        agentId: chief,
        eventId: "meera-event",
        receivedAt: at,
        dedupeKey: null,
        provenance: { _tag: "human", personId: meera, memberId: seat!.memberId },
        chatId: meeraChat,
        messageId: "meera-ask",
      };
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id)
        VALUES ('meera-event', ${orgId}, ${chief}, 'chat.message', 'P0', ${JSON.stringify(event)},
          0, 0, 'claimed', 'meera-wake')`;
      const byChief = KinSpaces.workflow(
        { orgId, personId: meera, agentId: chief, space: "tasks" },
        "meera-wake",
        { action: "pause", target: "Weekly numbers" },
      );

      const id = (yield* draft(ctx, { ...reviewed, name: "Weekly numbers" })).id;
      yield* tap(personId, id, "activate", 1);
      yield* Effect.flip(tap(member, id, "pause", 2));
      assert.deepStrictEqual(yield* told(personId), []);
      const [maker] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
        WHERE org_id = ${orgId} AND person_id = ${personId}`;
      assert.include((yield* byChief).receipt, `${maker!.name} can resume it.`);
      const notice = "Meera paused “Weekly numbers” on Tasks. You can turn it back on there.";
      assert.deepStrictEqual(yield* told(personId), [notice]);
      yield* Effect.flip(byChief);
      yield* Effect.flip(tap(meera, id, "pause", 3));
      assert.deepStrictEqual(yield* told(personId), [notice]);
      assert.deepStrictEqual(yield* told(meera), []);

      yield* tap(personId, id, "activate", 3);
      yield* tap(personId, id, "pause", 4);
      assert.deepStrictEqual(yield* told(personId), [notice]);
      yield* tap(personId, id, "activate", 5);
      yield* tap(meera, id, "pause", 6);
      assert.deepStrictEqual(yield* told(personId), [notice, notice]);
      assert.deepStrictEqual(yield* told(meera), []);
      const resume = propose({ ...actor(ctx), personId: meera }, "resume", {
        action: "resume",
        target: "Weekly numbers",
      }).pipe(Effect.flip);
      assert.strictEqual(
        (yield* resume).message,
        `Only ${maker!.name} can turn on or run “Weekly numbers”.`,
      );
      yield* sql`UPDATE kin_people SET access='member' WHERE org_id=${orgId} AND person_id=${personId}`;
      assert.strictEqual(
        (yield* resume).message,
        `${maker!.name} is no longer an owner, so nobody can turn on or run “Weekly numbers”. You can remove it in its Space.`,
      );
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

const datedOn = (list: `list:${string}`): Process => ({
  name: "Check before the date",
  start: { when: "date", list, field: "checkBy", days: -1 },
  steps: [{ action: "createTask", with: { title: "Invented: check the desk" } }],
});

it.effect("archiving a list pauses its triggers and nested writes, not unrelated workflows", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      const people = [{ _tag: "person" as const, orgId, personId }];
      const shared = yield* proposalFor(orgId, {
        autoPrefix: true,
        team: true,
        name: "Equipment Checks",
        fields: [
          { label: "Desk", type: "text" },
          { label: "Check by", type: "date" },
        ],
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
      const dated = yield* draft(ctx, datedOn(`list:${shared.id}`));
      for (const flow of [watch, write, other, dated]) {
        yield* control(person(ctx), { ...flow, action: "activate", requestId: flow.id });
      }
      const rev = (yield* listDef(orgId, shared.id))!.rev;
      const change = (archived: boolean, rev: number) =>
        updateList(people, { orgId, list: shared.id, rev, archived });
      yield* Effect.flip(change(true, rev + 1));
      assert.strictEqual((yield* stored(ctx, watch.id))?.status, "active");
      const archived = yield* change(true, rev);
      for (const flow of [watch, write, dated]) {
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

it.effect("closing a team list pauses the workflows that use it, not unrelated ones", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      const people = [{ _tag: "person" as const, orgId, personId }];
      const shared = yield* proposalFor(orgId, {
        autoPrefix: true,
        team: true,
        name: "Equipment Checks",
        fields: [
          { label: "Desk", type: "text" },
          { label: "Check by", type: "date" },
        ],
      });
      yield* defineList(orgId, shared, 0);
      const list = `list:${shared.id}`;
      const watch = yield* draft(ctx, {
        ...reviewed,
        name: "Watch checks",
        start: { when: "created", list },
      });
      const other = yield* draft(ctx, {
        ...reviewed,
        name: "Unrelated",
        steps: [{ action: "createTask", with: { title: list } }],
      });
      // A date workflow that only makes tasks goes on with the list private, as an owner-level one.
      const dated = yield* draft(ctx, datedOn(`list:${shared.id}`));
      for (const flow of [watch, other, dated])
        yield* control(person(ctx), { ...flow, action: "activate", requestId: flow.id });
      const rev = (yield* listDef(orgId, shared.id))!.rev;
      yield* updateList(people, { orgId, list: shared.id, rev, team: false });
      assert.strictEqual((yield* stored(ctx, watch.id))?.status, "paused");
      assert.strictEqual((yield* stored(ctx, other.id))?.status, "active");
      assert.strictEqual((yield* stored(ctx, dated.id))?.status, "active");
      assert.include((yield* card(ctx, dated.id))?.summary, "It watches a private list");
    }),
  ),
);

it.effect("a Space archive names only the workflows it actually pauses in one tap", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      const space = "team-inventedrota00001";
      const people = [{ _tag: "person" as const, orgId, personId }];
      const caller = KinSpaces.personCaller(people, orgId, "kin.spaces.shape");
      if (!("person" in caller)) return yield* caller;
      const target = { orgId, space, team: true as const };
      yield* KinSpaces.shape(caller, {
        ...target,
        space: "tasks",
        rev: 0,
        create: { id: space, name: "Rota" },
      });
      const here = { ...person(ctx), space };
      const make = (name: string) =>
        propose({ ...actor(ctx), space }, name, {
          draft: { ...reviewed, name },
        });
      const id = (yield* make("Check roster")).workflow.id!;
      const before = yield* KinSpaces.view(people, target);
      assert.strictEqual(before.processes?.[0]?.status, "draft");
      const press = (id: string, rev: number, action: "activate" | "run" | "pause") =>
        control(here, { id, rev, action, requestId: action + id + rev });
      const archive = (rev: number, archiveActive?: readonly string[]) =>
        KinSpaces.shape(caller, { ...target, rev, archive: true, archiveActive });
      const restore = (rev: number) => KinSpaces.shape(caller, { ...target, rev, archive: false });
      yield* press(id, 1, "activate");
      assert.deepStrictEqual(yield* archive(1, []), {
        ok: true,
        rev: 2,
        receipt: "Team space archived. Paused: Check roster",
        pausedWorkflows: ["Check roster"],
      });
      assert.deepStrictEqual(yield* stored(ctx, id), { status: "paused", rev: 3, version: 1 });

      yield* restore(2);
      yield* press(id, 3, "activate");
      yield* press(id, 4, "run");
      yield* drain(orgId);
      yield* press(id, 4, "pause");
      const second = (yield* make("Check cover")).workflow.id!;
      yield* press(second, 1, "activate");
      const preview = yield* KinSpaces.retirement(caller.person, space);
      assert.include(preview.card.detail, "Check roster");
      assert.include(preview.card.detail, "Check cover");
      const stale = yield* archive(1, [id]);
      if (stale.ok) return assert.fail("Archived over a layout change");
      assert.strictEqual(stale.errors[0]?.code, "stale");
      assert.deepStrictEqual(yield* archive(3, [id]), {
        ok: true,
        rev: 4,
        receipt: "Team space archived. Paused: Check cover",
        pausedWorkflows: ["Check cover"],
      });

      yield* restore(4);
      yield* press(id, 5, "activate");
      yield* press(second, 3, "activate");
      const resumed = yield* archive(5, [second]);
      if (!resumed.ok) return assert.fail("A resumed workflow required another tap");
      assert.deepStrictEqual(resumed.pausedWorkflows, ["Check cover", "Check roster"]);
      assert.include(resumed.receipt, "Check roster");
      assert.include(resumed.receipt, "Check cover");
      for (const key of [id, second])
        assert.strictEqual((yield* stored(ctx, key))?.status, "paused");

      yield* restore(6);
      yield* press(id, 7, "activate");
      assert.deepStrictEqual(yield* archive(7, [id, second]), {
        ok: true,
        rev: 8,
        receipt: "Team space archived. Paused: Check roster",
        pausedWorkflows: ["Check roster"],
      });
      assert.isTrue((yield* KinSpaces.view(people, target)).team?.archived);

      yield* restore(8);
      yield* press(second, 5, "activate");
      assert.deepStrictEqual(yield* archive(9), {
        ok: true,
        rev: 10,
        receipt: "Team space archived. Paused: Check cover",
        pausedWorkflows: ["Check cover"],
      });
      assert.strictEqual((yield* stored(ctx, second))?.status, "paused");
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

it.effect("a member archives their private Space in one tap without a workflow preview", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { sql, orgId, personId } = ctx;
      const space = "mine-inventedrota00001";
      const people = [{ _tag: "person" as const, orgId, personId }];
      const caller = KinSpaces.personCaller(people, orgId, "kin.spaces.shape");
      if (!("person" in caller)) return yield* caller;
      yield* sql`INSERT INTO kin_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${orgId}, ${space}, ${personId}, 1, '{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[]}]}', 'person:owner','rpc',1)`;
      const made = yield* propose({ ...actor(ctx), space }, "private", { draft: reviewed });
      const id = made.workflow.id!;
      yield* control(
        { ...person(ctx), space },
        { id, rev: 1, action: "activate", requestId: "on" },
      );
      const page = KinSpaces.view(people, { orgId, space, homeOnly: true });
      assert.strictEqual((yield* page).processes?.[0]?.id, id);
      yield* sql`UPDATE kin_people SET access='member' WHERE org_id=${orgId} AND person_id=${personId}`;
      // A role change normally pauses workflows. Recreate the same active member-owned
      // row as the private chat archive fixture, without giving the member workflow access.
      yield* sql`UPDATE kin_space_processes SET status='active' WHERE org_id=${orgId} AND process_id=${id}`;
      assert.isUndefined((yield* page).processes);
      const result = yield* KinSpaces.shape(caller, {
        orgId,
        space,
        rev: 1,
        archive: true,
        archiveActive: [],
      });
      assert.deepStrictEqual(result, {
        ok: true,
        rev: 2,
        receipt: "Space archived",
        pausedWorkflows: [],
      });
      assert.strictEqual((yield* stored(ctx, id))?.status, "paused");
    }),
  ),
);
