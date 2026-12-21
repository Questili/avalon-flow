import { assert, it } from "@effect/vitest";
import { KinAgentId, KinMemberId, KinPersonId, KinWakeupId, ThreadId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { scopesNamed } from "../access/KinScopes.testkit.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinGroups } from "../chat/KinGroups.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import type { Services } from "../KinServer.ts";
import * as Kin from "../layer.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import * as Handovers from "../people/KinHandovers.ts";
import { KinShell } from "../shell/KinShell.ts";
import { defineList, updateList } from "../work/ownerMoney.ts";
import * as Work from "../work/ownerWork.ts";
import {
  discuss,
  pruneRecordDiscussAccess,
  pruneTaskChatsForLostAccess,
} from "../work/taskDiscuss.ts";
import * as KinSpaces from "./KinSpaces.ts";

const at = "2026-12-01T12:00:00.000Z";
const company = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse(at));
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const owner = identity.owner;
  const { orgId } = owner;
  const personId = KinPersonId.make("invented-member");
  const member = { _tag: "person", orgId, personId } as const;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
    VALUES (${personId}, ${orgId}, 'invented', 'Invented Member', ${at}, 'member', 1)`;
  yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('invented-session', ${orgId}, ${personId}, ${at})`;
  yield* scopesNamed(orgId);
  const handovers = yield* Handovers.make;
  const by = { orgId, personId: owner.personId, via: "rpc" } as const;
  return { sql, owner, member, orgId, handovers, by, identity };
});

const run = <A, E>(
  test: (
    ctx: Effect.Success<typeof company>,
  ) => Effect.Effect<A, E, Services | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Kin.KinServer).services);
    return yield* company.pipe(Effect.flatMap(test), Effect.provideContext(services));
  }).pipe(
    Effect.provide(
      Kin.layer.pipe(
        Layer.provide(kinSecretsTest),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
        Layer.provideMerge(environment),
        Layer.provideMerge(authorityLayer),
      ),
    ),
  );

it.effect(
  "checklists use the register opt-in, current write access and the original line on a tick",
  () =>
    run(({ owner, member, orgId }) =>
      Effect.gen(function* () {
        const def = yield* defineList([owner], {
          orgId,
          name: "Equipment",
          fields: [],
          team: true,
          steps: true,
        });
        const { list } = def;
        const made = yield* Work.create([owner], {
          orgId,
          list,
          title: "Invented Press",
          steps: ["Inspect"],
          clientRequestId: "press",
        });
        const ref = { orgId, key: made.key };
        const tick = { ...ref, index: 0, title: "Inspect", done: true };
        const ticked = yield* Work.tickStep([member], tick);
        assert.deepStrictEqual(ticked.steps, { done: 1, of: 1 });
        assert.deepStrictEqual(ticked.checklist, [{ title: "Inspect", done: true }]);
        const page = yield* Work.list([member], { orgId, list });
        assert.deepStrictEqual(
          page.records.find((entry) => entry.key === made.key)?.steps,
          ticked.steps,
        );
        const steps = [{ title: "Lubricate", done: false }];
        yield* Work.update([member], { ...ref, rev: ticked.rev, steps });
        yield* Effect.flip(Work.tickStep([owner], tick));
        const read = yield* Work.get([owner], ref);
        assert.deepStrictEqual(read.checklist, steps);
        yield* Effect.flip(Work.update([owner], { ...ref, rev: read.rev, urgent: true }));
        const closed = yield* updateList([owner], { orgId, list, rev: def.rev, team: false });
        yield* Effect.flip(Work.tickStep([member], { ...tick, title: "Lubricate" }));
        yield* Effect.flip(Work.update([member], { ...ref, rev: read.rev, steps: [] }));
        yield* updateList([owner], { orgId, list, rev: closed.rev, steps: false });
        yield* Effect.flip(Work.tickStep([owner], { ...tick, title: "Lubricate" }));
        yield* Effect.flip(Work.update([owner], { ...ref, rev: read.rev, steps: [] }));
        yield* Effect.flip(discuss([owner], { ...ref, registerId: list }));
        assert.notProperty(yield* Work.get([owner], ref), "checklist");
      }),
    ),
);

it.effect(
  "one non-task discussion: a money field requires Money on open, invite and every read",
  () =>
    run(({ sql, owner, member, orgId, handovers, by }) =>
      Effect.gen(function* () {
        const { list } = yield* defineList([owner], {
          orgId,
          name: "Estimates",
          team: true,
          discussion: true,
          fields: [{ label: "Price", type: "money" }],
        });
        const made = yield* Work.create([owner], {
          orgId,
          list,
          title: "Invented service",
          clientRequestId: "service",
        });
        const input = { orgId, key: made.key, registerId: list };
        yield* Work.get([member], input);
        yield* Effect.flip(discuss([member], input));
        yield* Effect.flip(discuss([owner], { ...input, registerId: "another" }));
        const opened = yield* discuss([owner], input);
        if (opened._tag !== "chat") return assert.fail("Expected a record group");
        const { chatId } = opened.chat;
        assert.notProperty(opened.chat, "task");
        assert.deepStrictEqual(opened.chat.recordRef, {
          registerId: list,
          key: made.key,
          title: made.title,
        });
        const groups = yield* KinGroups;
        yield* Effect.flip(groups.addMember([owner], { chatId, principal: member }));
        yield* Effect.flip(discuss([owner], { ...input, withPersonId: member.personId }));
        const grant = { orgId, personId: member.personId, thing: "money" } as const;
        yield* handovers.give(by, grant);
        const joined = yield* discuss([member], input);
        if (joined._tag !== "chat") return assert.fail("Expected a record group");
        assert.strictEqual(joined.chat.chatId, chatId);
        assert.isFalse(joined.created);
        const chats = yield* KinChatService;
        const snapshot = chats
          .subscribeChats([member], { orgId })
          .pipe(Stream.take(1), Stream.runCollect);
        const [before] = yield* snapshot;
        if (before?._tag !== "snapshot") return assert.fail("Expected a snapshot");
        assert.deepStrictEqual(
          before.chats.find((c) => c.chatId === chatId)?.recordRef,
          opened.chat.recordRef,
        );
        // Simulate stale membership: even before cleanup the live policy must refuse the row.
        yield* sql`UPDATE kin_people SET sees_money = 0 WHERE org_id = ${orgId} AND person_id = ${member.personId}`;
        yield* Effect.flip(chats.history(member, { chatId, limit: 10, beforeSeq: 100 }));
        const [after] = yield* snapshot;
        if (after?._tag !== "snapshot") return assert.fail("Expected a snapshot");
        assert.isFalse(after.chats.some((c) => c.chatId === chatId));
        yield* handovers.give(by, grant);
        yield* handovers.takeBack(by, grant);
        const repo = yield* KinChatRepository;
        assert.isTrue(
          Option.isNone(yield* repo.activeMember({ orgId, chatId, principal: member })),
        );
      }),
    ),
);

it.effect.each([
  "private",
  "sensitive",
  "cutoff",
  "visibility",
  "section",
  "handover",
  "place",
  "discussion",
  "shape",
  "entry",
] as const)(
  `%s: the policy transaction removes the reader and their agent before another message`,
  (change) =>
    run(({ sql, orgId, owner, member, identity, handovers, by }) =>
      Effect.gen(function* () {
        const grant = { orgId, personId: member.personId, thing: "books" } as const;
        if (change === "handover") yield* handovers.give(by, grant);
        const { list, rev } = yield* defineList([owner], {
          orgId,
          name: "Inspections",
          team: true,
          discussion: true,
          fields: [],
          visibility: {
            place: "clients",
            requiresBooks: change === "handover",
            neverTeam: false,
            contactFields: [],
          },
        });
        const made = yield* Work.create([owner], {
          orgId,
          list,
          title: "Invented repair",
          clientRequestId: "repair",
        });
        const input = { orgId, key: made.key, registerId: list };
        const result = yield* discuss([owner], input);
        if (result._tag !== "chat") return assert.fail("Expected a record group");
        const { chatId } = result.chat;
        const opened = yield* discuss([member], input);
        if (opened._tag !== "chat") return assert.fail("Expected a record group");
        assert.strictEqual(opened.chat.chatId, chatId);
        const repo = yield* KinChatRepository;
        const chats = yield* KinChatService;
        const agentId = KinAgentId.make("invented-helper");
        const threadId = ThreadId.make("invented-thread");
        const agent = {
          _tag: "agent",
          orgId,
          agentId,
          threadId,
          ownerPersonId: member.personId,
          hostPosted: true,
        } as const;
        yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agentId}, ${orgId}, 'Invented Helper', 'lead', ${member.personId}, ${at})`;
        yield* identity.registerAgentThread({ orgId, agentId, threadId });
        yield* repo.addMember({
          orgId,
          chatId,
          memberId: KinMemberId.make("invented-agent"),
          role: "member",
          principal: { _tag: "agent", agentId },
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
        const read = { chatId, limit: 10, beforeSeq: 100 };
        const leadId = KinAgentId.make("invented-lead");
        const leadThread = ThreadId.make("lead-thread");
        const wakeupId = KinWakeupId.make("shared-discussion");
        const lead = {
          _tag: "agent",
          agentId: leadId,
          orgId,
          threadId: leadThread,
          ownerPersonId: owner.personId,
          wakeupId,
        } as const;
        yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${leadId}, ${orgId}, 'Invented Lead', 'lead', ${owner.personId}, ${at})`;
        const direct = yield* chats.createDirect(owner, { orgId, agentId: leadId });
        yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id, domain, charter)
          VALUES (${leadId}, ${orgId}, 'Invented Lead', 'L0', 0, ${leadThread}, '{}', '[]', ${direct.chatId}, 'chief-of-staff', 'Invented lead')`;
        yield* identity.registerAgentThread({ orgId, agentId: leadId, threadId: leadThread });
        const groups = yield* KinGroups;
        yield* groups.addMember([owner], { chatId, principal: { _tag: "agent", agentId: leadId } });
        assert.deepStrictEqual(
          (yield* groups.members([member], { chatId })).chat.recordRef,
          result.chat.recordRef,
        );
        yield* groups.setLead([owner], { chatId, agentId: leadId });
        const question = yield* chats.send(member, {
          chatId,
          body: "Ready?",
          clientMessageId: "question",
        });
        yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
          VALUES (${wakeupId}, ${orgId}, ${leadId}, ${leadThread}, 'test', 0, 'running', '["question"]', 'shared')`;
        yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES ('question', ${orgId}, ${leadId}, 'chat.message', 'P1',
            ${JSON.stringify({ chatId, messageId: question.messageId })}, 0, 0, 'claimed', ${wakeupId})`;
        yield* chats.send(lead, {
          chatId,
          body: "Ready.",
          intent: "evidence",
          clientMessageId: "answer",
        });
        for (const actor of [member, agent, lead])
          assert.isNotEmpty((yield* chats.history(actor, read)).messages);
        if (change === "private" || change === "discussion") {
          yield* updateList([owner], {
            orgId,
            list,
            rev,
            ...(change === "private" ? { team: false } : { discussion: false }),
          });
        } else if (change === "shape") {
          const shapeCaller = KinSpaces.personCaller([owner], orgId, "kin.spaces.shape");
          if (!("_tag" in shapeCaller)) {
            const space = "team-inspections000001";
            const listRef = `list:${list}` as const;
            const created = yield* KinSpaces.shape(shapeCaller, {
              orgId,
              space: "tasks",
              team: true,
              rev: 0,
              create: { id: space, name: "Inspections", list: listRef },
            });
            assert.isTrue(created.ok);
            const shaped = yield* KinSpaces.shape(shapeCaller, {
              orgId,
              space,
              team: true,
              rev: created.rev,
              register: { list: listRef, rev, discussion: false },
            });
            assert.isTrue(shaped.ok);
          } else {
            return assert.fail("Expected owner shape caller");
          }
        } else if (change === "entry") {
          yield* Work.update([owner], { orgId, key: made.key, rev: made.rev, sensitive: true });
        } else if (change === "section") {
          const shell = yield* KinShell;
          yield* shell.set(orgId, owner.personId, (yield* shell.get(orgId)).rev, [
            { id: "clients", on: false },
          ]);
        } else if (change === "handover" || change === "place") {
          yield* handovers.takeBack(by, {
            ...grant,
            thing: change === "place" ? "clients" : "books",
          });
        } else {
          // These shape-only settings aren't accepted by updateList; exercise its integration hook.
          const path =
            change === "cutoff"
              ? "$.teamSince"
              : change === "visibility"
                ? "$.visibility.requiresBooks"
                : "$.sensitive";
          const value = change === "cutoff" ? String(Date.parse(at) + 1) : "true";
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json,${path},json(${value}))
            WHERE org_id = ${orgId} AND register_id = ${list}`;
              yield* pruneRecordDiscussAccess(orgId, { registerId: list });
            }),
          );
        }
        const active = (yield* repo.listMembers(result.chat)).filter((m) => m.leftAt === null);
        assert.deepStrictEqual(
          active.map((m) => m.principal),
          change === "discussion" || change === "shape" || change === "section"
            ? []
            : [{ _tag: "person", personId: owner.personId }],
        );
        assert.isNull(Option.getOrThrow(yield* repo.getChat({ orgId, chatId })).leadAgentId);
        yield* Effect.flip(discuss([member], input));
        for (const actor of [member, agent, lead]) {
          assert.include(yield* Effect.flip(chats.history(actor, read)), { reason: "not_found" });
          assert.include(
            yield* Effect.flip(
              chats.send(actor, {
                chatId,
                body: "Not allowed",
                ...(actor._tag === "agent" ? { intent: "evidence" as const } : {}),
                clientMessageId:
                  "after-" + (actor._tag === "agent" ? actor.agentId : actor.personId),
              }),
            ),
            { reason: "not_found" },
          );
        }
        if (change === "discussion") {
          yield* updateList([owner], { orgId, list, rev: rev + 1, discussion: true });
          const reopened = yield* discuss([member], input);
          if (reopened._tag !== "chat") return assert.fail("Expected a record group");
          assert.strictEqual(reopened.chat.chatId, chatId);
          assert.isEmpty((yield* chats.history(member, read)).messages);
        }
      }),
    ),
);

it.effect(
  "a failed second task-chat departure rolls back both membership and the access change",
  () =>
    run(({ sql, orgId, owner, member }) =>
      Effect.gen(function* () {
        const { personId } = member;
        for (const id of ["first", "second"]) {
          const task = yield* Work.create([owner], {
            orgId,
            title: "Assigned " + id,
            clientRequestId: id,
            owner: { _tag: "person", personId },
          });
          const group = yield* discuss([owner], { orgId, key: task.key });
          assert.strictEqual(group._tag, "chat");
        }
        const active = sql<{
          n: number;
        }>`SELECT COUNT(*) AS n FROM kin_chat_members m JOIN kin_chats c
      ON c.org_id=m.org_id AND c.chat_id=m.chat_id WHERE c.task_record_id IS NOT NULL
      AND m.org_id=${orgId} AND m.person_id=${personId} AND m.left_at IS NULL`;
        assert.strictEqual((yield* active)[0]?.n, 2);
        yield* sql`CREATE TEMP TRIGGER fail_second_leave BEFORE UPDATE OF left_at ON kin_chat_members
      WHEN NEW.left_at IS NOT NULL AND EXISTS (SELECT 1 FROM kin_chat_members m
        WHERE m.org_id=NEW.org_id AND m.person_id=NEW.person_id AND m.left_at IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'second leave'); END`;
        const remove = sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE kin_people SET removed_at=${at} WHERE org_id=${orgId} AND person_id=${personId}`;
            yield* pruneTaskChatsForLostAccess(orgId, [personId]);
          }),
        );
        assert.include(yield* Effect.flip(remove), { reason: "unavailable" });
        assert.strictEqual((yield* active)[0]?.n, 2);
        assert.deepStrictEqual(
          yield* sql`SELECT removed_at FROM kin_people WHERE org_id=${orgId} AND person_id=${personId}`,
          [{ removed_at: null }],
        );
        yield* sql`DROP TRIGGER fail_second_leave`;
        yield* remove;
        assert.strictEqual((yield* active)[0]?.n, 0);
      }),
    ),
);
