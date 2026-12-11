import { TestClock } from "effect/testing";
import { assert, it } from "@effect/vitest";
import {
  KIN_TEAM_ROOM_TEAM_ID,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinChatHub from "../chat/KinChatHub.ts";
import * as KinChatRepository from "../chat/KinChatRepository.ts";
import * as Status from "../host/statusRows.ts";
import * as Memory from "../memory/Memory.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import * as OwnerNotices from "./OwnerNotices.ts";
import { postPrivateNotice } from "./privateNoticeChat.ts";

const orgId = KinOrgId.make("org");
const at = "2026-11-11T03:00:00.000Z";
const database = KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect.each(["burst", "restart", "loss"] as const)(
  "keeps host and chat notices truthful after memory %s",
  (scenario) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* KinChatRepository.KinChatRepository;
      const hooks = yield* Memory.MemoryRecoveryHooks;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Org', ${at})`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('owner', ${orgId}, 'owner', 'Owner', ${at})`;
      // The test clock reads midnight UTC; quiet hours elsewhere keep this about routing.
      yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'UTC', '08:30', '18:30',
        '03:00', 0, 1, '09:00', '{"from":"12:00","to":"13:00"}')`;
      // Tech lead was placed first; the Chief of staff still gets the notice.
      for (const [agent, domain, created] of [
        ["tech", "engineering", "2026-11-01T00:00:00.000Z"],
        ["chief", "chief-of-staff", "2026-11-02T00:00:00.000Z"],
        ["dispatch", "dispatch", "2026-11-03T00:00:00.000Z"],
      ] as const) {
        yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agent}, ${orgId}, ${agent}, 'lead', 'owner', ${created})`;
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES (${`chat-${agent}`}, ${orgId}, 'team_group', 0, ${at})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${`owner-${agent}`}, ${orgId}, ${`chat-${agent}`}, 'person', 'owner', 'owner', ${at})`;
        yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id, domain)
        VALUES (${agent}, ${orgId}, ${agent}, 0, '{}', '[]', ${`chat-${agent}`}, ${domain})`;
      }
      const unread = (agent: string) =>
        repo.unreadCount({
          orgId,
          chatId: KinChatId.make(`chat-${agent}`),
          memberId: KinMemberId.make(`owner-${agent}`),
        });
      const rows = (agent: string) =>
        sql<{
          body: string;
        }>`SELECT body FROM kin_messages WHERE chat_id = ${`chat-${agent}`} ORDER BY seq`;

      if (scenario === "restart") {
        const restart = Effect.fnUntraced(function* (agent: string, name: string, waker: string) {
          yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
            VALUES (${waker}, ${orgId}, ${waker}, ${name}, ${at})`;
          yield* sql`INSERT INTO kin_wakeups
            (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
            VALUES (${orgId}, ${agent}, ${waker}, 'fixture', 0, 'failed', json_array(${waker}))`;
          yield* sql`INSERT INTO kin_events
            (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
            VALUES (${orgId}, ${waker}, ${agent}, 'chat.message', 'P1',
              json_object('provenance',json_object('_tag','human','personId',${waker})), 0, 0, 'done', ${waker})`;
          yield* hooks.notify({
            orgId,
            branch: `wakeup:${waker}`,
            reason: "The staged memory update did not finish",
            owner: "A memory update did not finish.",
            restartOf: KinAgentId.make(agent),
            restartWakeupId: waker,
          });
        });
        yield* restart("chief", "Requester A", "relay-a");
        yield* TestClock.adjust("1 hour");
        yield* restart("tech", "Requester B", "relay-b");
        const lines = yield* rows("chief");
        assert.lengthOf(lines, 1);
        const status = (yield* Status.list(orgId, 0, [])).find(
          (row) => row.area === "memory_writes",
        );
        for (const name of ["chief", "tech", "Requester A", "Requester B"]) {
          assert.include(lines[0]?.body, name);
          assert.include(status?.sentence, name);
        }
        yield* TestClock.adjust("2 days");
        assert.include(
          (yield* Status.list(orgId, 0, [])).find((row) => row.area === "memory_writes")?.action,
          "Tell",
        );
        yield* restart("dispatch", "Requester C", "relay-c");
        const recent = (yield* Status.list(orgId, 0, [])).find(
          (row) => row.area === "memory_writes",
        );
        assert.strictEqual(
          recent?.sentence,
          "Avalon Flow restarted before dispatch finished saving memory for Requester C.",
        );
        assert.strictEqual(recent?.action, "Tell dispatch again if what they noted still matters.");
        const nextLines = yield* rows("chief");
        assert.deepStrictEqual(nextLines, [
          ...lines,
          { body: `${recent?.sentence} ${recent?.action}` },
        ]);
        return;
      }

      if (scenario === "loss") {
        for (const owner of ["The saved bench notes were lost.", "The packing list was lost."])
          yield* hooks.notify({
            orgId,
            branch: "fixture",
            reason: "Unrestored data loss",
            owner,
            dataLost: true,
          });
        yield* TestClock.adjust("25 hours");
        const status = (yield* Status.list(orgId, 0, [])).find(
          (row) => row.area === "memory_online",
        );
        assert.notStrictEqual(status?.state, "ok");
        assert.include(status?.sentence, "The saved bench notes were lost.");
        assert.include(status?.sentence, "The packing list was lost.");
        assert.deepStrictEqual(yield* rows("chief"), []);
        return;
      }

      // QA Q1: operator reasons reached the owner's chat and its preview word for word.
      yield* hooks.notify({ orgId, branch: "main", reason: "Recovered from remote head" });
      assert.deepStrictEqual(yield* rows("chief"), []);

      const action = {
        orgId,
        branch: "fixture-rules",
        reason: "Invented operator reason",
        owner:
          "Approve one change to the memory repo's rules on GitHub: https://github.com/acme/mem/pull/1.",
        needsAction: true as const,
        rules: true as const,
      };
      for (let n = 0; n < 3; n++) yield* hooks.notify(action);
      // Standing rules approval lives in host status only — never a chat line on restart or new commit.
      assert.deepStrictEqual(yield* rows("chief"), []);
      assert.deepStrictEqual(
        yield* sql`SELECT state, action FROM kin_host_status WHERE org_id = ${orgId}
          AND area = 'memory_online' AND source = 'rules'`,
        [{ state: "needs_attention", action: action.owner }],
      );

      yield* TestClock.adjust("25 hours");
      const updated = {
        ...action,
        branch: "fixture-rules-2",
        owner:
          "Approve one change to the memory repo's rules on GitHub: https://github.com/acme/mem/pull/2.",
      };
      yield* hooks.notify(updated);
      assert.deepStrictEqual(yield* rows("chief"), []);
      assert.deepStrictEqual(
        yield* sql`SELECT state, action FROM kin_host_status WHERE org_id = ${orgId}
          AND area = 'memory_online' AND source = 'rules'`,
        [{ state: "needs_attention", action: updated.owner }],
      );

      yield* TestClock.adjust("31 seconds");
      yield* hooks.notify({
        orgId,
        branch: updated.branch,
        reason: "Review closed",
        owner: "The memory review was closed.",
        rules: true,
      });
      assert.deepStrictEqual(yield* rows("chief"), []);
      assert.deepStrictEqual(
        yield* sql`SELECT sentence, action FROM kin_host_status WHERE org_id = ${orgId}
          AND area = 'memory_online' AND source = 'rules'`,
        [{ sentence: "The memory review was closed.", action: null }],
      );
      assert.strictEqual(yield* unread("chief"), 0);
      assert.deepStrictEqual(yield* rows("tech"), []);
      assert.strictEqual(yield* unread("tech"), 0);
    }).pipe(
      Effect.provide(
        OwnerNotices.layer.pipe(
          Layer.provideMerge(KinChatRepository.layer),
          Layer.provideMerge(database),
        ),
      ),
    ),
);

it.effect(
  "postPrivateNotice denies a stale Team room row below owner level, archived chats, and removed people",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ownerId = KinPersonId.make("owner");
      const aliceId = KinPersonId.make("alice");
      const removedId = KinPersonId.make("removed");
      const teamChatId = KinChatId.make("team-room-notice");
      const archivedChatId = KinChatId.make("archived-notice");

      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Org', ${at})`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at, removed_at)
        VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', 'owner', ${at}, NULL),
               (${aliceId}, ${orgId}, 'alice', 'Alice', 'member', ${at}, NULL),
               (${removedId}, ${orgId}, 'removed', 'Removed', 'co_owner', ${at}, '2026-11-12T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at, archived_at)
        VALUES (${teamChatId}, ${orgId}, 'team_group', 'Team', ${KIN_TEAM_ROOM_TEAM_ID}, 0, ${at}, NULL),
               (${archivedChatId}, ${orgId}, 'team_group', 'Archived', NULL, 0, ${at}, '2026-11-12T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
        VALUES ('m-owner-tr', ${orgId}, ${teamChatId}, 'person', ${ownerId}, 'owner', ${at}, NULL),
               ('m-alice-tr', ${orgId}, ${teamChatId}, 'person', ${aliceId}, 'member', ${at}, NULL),
               ('m-removed-tr', ${orgId}, ${teamChatId}, 'person', ${removedId}, 'member', ${at}, NULL),
               ('m-owner-ar', ${orgId}, ${archivedChatId}, 'person', ${ownerId}, 'owner', ${at}, NULL)`;

      assert.isFalse(
        yield* postPrivateNotice({
          orgId,
          sourceChatId: teamChatId,
          isGroup: false,
          personId: aliceId,
          messageId: KinMessageId.make("notice-alice-tr"),
          body: "Should not post below owner level",
        }),
      );
      assert.isFalse(
        yield* postPrivateNotice({
          orgId,
          sourceChatId: teamChatId,
          isGroup: false,
          personId: removedId,
          messageId: KinMessageId.make("notice-removed-tr"),
          body: "Should not post to removed person",
        }),
      );
      assert.isFalse(
        yield* postPrivateNotice({
          orgId,
          sourceChatId: archivedChatId,
          isGroup: false,
          personId: ownerId,
          messageId: KinMessageId.make("notice-owner-ar"),
          body: "Should not post to archived chat",
        }),
      );
      assert.isTrue(
        yield* postPrivateNotice({
          orgId,
          sourceChatId: teamChatId,
          isGroup: false,
          personId: ownerId,
          messageId: KinMessageId.make("notice-owner-tr"),
          body: "Allowed for owner",
        }),
      );
    }).pipe(
      Effect.provide(
        KinChatHub.layer.pipe(
          Layer.provideMerge(KinChatRepository.layer),
          Layer.provideMerge(database),
        ),
      ),
    ),
);
