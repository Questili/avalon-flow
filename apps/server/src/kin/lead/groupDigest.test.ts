import { assert, it } from "@effect/vitest";
import { KinAgentId, KinChatId, KinMemberId, KinWidgetId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatRepository } from "../chat/KinChatRepository.ts";
import {
  agentId,
  arjun,
  at,
  groupId,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  zoya,
} from "../questions/KinAsks.testkit.ts";
import { buildAddedAgentGroupDigest } from "./groupDigest.ts";

const opsAgentId = KinAgentId.make("ops");

const addMidGroupAgent = Effect.fn("test.addMidGroupAgent")(function* (chatId: KinChatId) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  yield* repo.insertAgent({
    orgId,
    agentId: opsAgentId,
    ownerPersonId: rhea.personId,
    displayName: "Ops",
    role: "lead",
    createdAt: at,
  });
  const [seqRow] = yield* sql<{ lastSeq: number }>`SELECT last_seq AS "lastSeq"
    FROM kin_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} LIMIT 1`;
  yield* repo.addMember({
    orgId,
    chatId,
    memberId: KinMemberId.make(`group:${chatId}:${opsAgentId}`),
    principal: { _tag: "agent", agentId: opsAgentId },
    role: "member",
    joinedAt: at,
    leftAt: null,
    mutedUntil: null,
  });
  yield* sql`UPDATE kin_chat_members SET joined_seq = ${(seqRow?.lastSeq ?? 0) + 1}
    WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'agent' AND agent_id = ${opsAgentId}`;
});

it.effect(
  "buildAddedAgentGroupDigest hides owner-only and priced open card questions from shared turns while keeping plain open items",
  () =>
    Effect.gen(function* () {
      const { open, asks, chat, repo } = yield* seed();
      yield* chat.send(arjun, {
        chatId: groupId,
        body: "Targeting Friday for launch.",
        clientMessageId: "digest-shared-msg",
      });
      yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: { level: "owner" },
        about: [],
        clientId: "digest-owner-card",
        render: () => ({
          question: "Approve quote for Juniper ($44,000)?",
          detail: "Two refrigerated shipments, $44,000 total, net 30.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Quote for Juniper: $44,000, net 30." },
        }),
      });
      yield* open({
        to: rhea.personId,
        question: "Approve invoice for Harbor ($12,500)?",
        options: [{ label: "Approve" }, { label: "Hold" }],
        clientId: "digest-priced-card",
      });
      yield* open({
        to: zoya.personId,
        question: "Which dock should we use?",
        options: [{ label: "North" }, { label: "South" }],
        clientId: "digest-plain-card",
      });
      const anchor = yield* chat.send(rhea, {
        chatId: groupId,
        body: "Tracking widget",
        clientMessageId: "digest-other-widget-anchor",
      });
      yield* repo.insertWidget({
        orgId,
        chatId: groupId,
        widgetId: KinWidgetId.make("digest-other-widget"),
        messageId: anchor.messageId,
        widgetClass: "native",
        type: "task",
        revision: 1,
        state: { title: "Confidential Q4 payroll run ($95,000)" },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: at,
        audience: "chat",
      });

      yield* addMidGroupAgent(groupId);
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: groupId,
        agentId: opsAgentId,
        ownerOnly: false,
      });

      assert.isDefined(digest);
      assert.include(digest!, "Targeting Friday for launch.");
      assert.include(digest!, "Which dock should we use?");
      assert.include(digest!, "an item is waiting on the owners");
      assert.include(digest!, "an item is waiting on someone else");
      assert.notInclude(digest!, "$44,000");
      assert.notInclude(digest!, "Approve quote for Juniper");
      assert.notInclude(digest!, "$12,500");
      assert.notInclude(digest!, "Approve invoice for Harbor");
      assert.notInclude(digest!, "$95,000");
      assert.notInclude(digest!, "Confidential Q4 payroll run");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "buildAddedAgentGroupDigest still shows owner-only open card questions in an owners-only group",
  () =>
    Effect.gen(function* () {
      const { asks, chat, repo } = yield* seed();
      const ownersChatId = KinChatId.make("owners-digest-chat");
      yield* repo.createChat({
        orgId,
        chatId: ownersChatId,
        kind: "team_group",
        title: "Owners room",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const principal of [rhea, meera, { _tag: "agent", agentId } as const]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: ownersChatId,
          memberId: KinMemberId.make(`owners:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* chat.send(rhea, {
        chatId: ownersChatId,
        body: "Reviewing Q4 quotes.",
        clientMessageId: "owners-digest-msg",
      });
      yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: ownersChatId,
        to: { level: "owner" },
        about: [],
        clientId: "owners-digest-card",
        render: () => ({
          question: "Approve quote for Juniper ($44,000)?",
          options: [{ label: "Approve" }, { label: "Changes first" }],
        }),
      });

      yield* addMidGroupAgent(ownersChatId);
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: ownersChatId,
        agentId: opsAgentId,
        ownerOnly: true,
      });

      assert.isDefined(digest);
      assert.include(digest!, "Approve quote for Juniper ($44,000)?");
    }).pipe(Effect.provide(layer)),
);
