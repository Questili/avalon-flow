import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonChatId, AvalonMemberId, AvalonWidgetId } from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { actorCanSeeChat } from "../chat/memberAccess.ts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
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
} from "../questions/AvalonAsks.testkit.ts";
import { buildAddedAgentGroupDigest, GROUP_DIGEST_MAX_BYTES } from "./groupDigest.ts";

const opsAgentId = AvalonAgentId.make("ops");

const addMidGroupAgent = Effect.fn("test.addMidGroupAgent")(function* (chatId: AvalonChatId) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  yield* repo.insertAgent({
    orgId,
    agentId: opsAgentId,
    ownerPersonId: rhea.personId,
    displayName: "Ops",
    role: "lead",
    createdAt: at,
  });
  const [seqRow] = yield* sql<{ lastSeq: number }>`SELECT last_seq AS "lastSeq"
    FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} LIMIT 1`;
  yield* repo.addMember({
    orgId,
    chatId,
    memberId: AvalonMemberId.make(`group:${chatId}:${opsAgentId}`),
    principal: { _tag: "agent", agentId: opsAgentId },
    role: "member",
    joinedAt: at,
    leftAt: null,
    mutedUntil: null,
  });
  yield* sql`UPDATE avalon_chat_members SET joined_seq = ${(seqRow?.lastSeq ?? 0) + 1}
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
        widgetId: AvalonWidgetId.make("digest-other-widget"),
        messageId: anchor.messageId,
        widgetClass: "native",
        type: "task",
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
      const ownersChatId = AvalonChatId.make("owners-digest-chat");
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
          memberId: AvalonMemberId.make(`owners:${id}`),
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

it.effect(
  "buildAddedAgentGroupDigest shows titles of ordinary open task and deferral cards while still hiding priced or sensitive cards",
  () =>
    Effect.gen(function* () {
      const { chat, repo } = yield* seed();
      yield* chat.send(arjun, {
        chatId: groupId,
        body: "Preparing the dock schedule.",
        clientMessageId: "digest-ordinary-msg",
      });
      const taskAnchor = yield* chat.send(arjun, {
        chatId: groupId,
        body: "Opened task card",
        clientMessageId: "digest-ordinary-task-anchor",
      });
      yield* repo.insertWidget({
        orgId,
        chatId: groupId,
        widgetId: AvalonWidgetId.make("digest-ordinary-task"),
        messageId: taskAnchor.messageId,
        widgetClass: "native",
        type: "task",
        state: { title: "Print labels for Dock 4" },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: at,
        audience: "chat",
      });
      const defAnchor = yield* chat.send(zoya, {
        chatId: groupId,
        body: "Opened deferral card",
        clientMessageId: "digest-ordinary-deferral-anchor",
      });
      yield* repo.insertWidget({
        orgId,
        chatId: groupId,
        widgetId: AvalonWidgetId.make("digest-ordinary-deferral"),
        messageId: defAnchor.messageId,
        widgetClass: "native",
        type: "deferral",
        state: { title: "Check shipment arrival Friday" },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: at,
        audience: "chat",
      });
      const pricedAnchor = yield* chat.send(rhea, {
        chatId: groupId,
        body: "Opened priced card",
        clientMessageId: "digest-priced-task-anchor",
      });
      yield* repo.insertWidget({
        orgId,
        chatId: groupId,
        widgetId: AvalonWidgetId.make("digest-priced-task"),
        messageId: pricedAnchor.messageId,
        widgetClass: "native",
        type: "task",
        state: { title: "Wire vendor deposit ($75,000)" },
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
      assert.include(digest!, "Print labels for Dock 4");
      assert.include(digest!, "Check shipment arrival Friday");
      assert.include(digest!, "an item is waiting on someone else");
      assert.notInclude(digest!, "$75,000");
      assert.notInclude(digest!, "Wire vendor deposit");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "buildAddedAgentGroupDigest judges a task chat with only owners in it by everyone who can see the task",
  () =>
    Effect.gen(function* () {
      const { chat, repo, records, sql } = yield* seed();
      const writer = {
        actor: { _tag: "person", personId: rhea.personId },
        via: "owner",
        askedBy: rhea.personId,
      } as const;
      const owner = { _tag: "agent", agentId } as const;
      const { row: task } = yield* records.create(orgId, writer, {
        title: "Invented dock task",
        originKey: "digest-task",
        owner,
      });
      const { row: hidden } = yield* records.create(orgId, writer, {
        title: "Invented hidden task",
        originKey: "digest-hidden",
        owner,
      });
      yield* sql`UPDATE avalon_records SET team_shared = 1 WHERE org_id = ${orgId} AND record_id = ${task.recordId}`;
      yield* scopesNamed(orgId);
      yield* sql`UPDATE avalon_records SET sensitive = 1 WHERE org_id = ${orgId} AND record_id = ${hidden.recordId}`;
      yield* scopesNamed(orgId);
      const taskChatId = AvalonChatId.make("digest-task-chat");
      yield* repo.createChat({
        orgId,
        chatId: taskChatId,
        kind: "team_group",
        title: "Invented dock task",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      yield* sql`UPDATE avalon_chats SET task_record_id = ${task.recordId}, shared_from_seq = 1
        WHERE org_id = ${orgId} AND chat_id = ${taskChatId}`;
      for (const principal of [rhea, meera, owner]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: taskChatId,
          memberId: AvalonMemberId.make(`task:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      // No teammate is in the chat, but Zoya sees the task and may be put on it.
      assert.isTrue(yield* actorCanSeeChat(zoya, taskChatId));
      const card = Effect.fn("test.card")(function* (
        id: string,
        type: string,
        state: Record<string, unknown>,
        posted = true,
      ) {
        const anchor = yield* chat.send(rhea, {
          chatId: taskChatId,
          body: `Opened ${id}`,
          clientMessageId: `digest-${id}-anchor`,
        });
        if (!posted)
          yield* sql`UPDATE avalon_messages SET status = 'deleted'
            WHERE org_id = ${orgId} AND message_id = ${anchor.messageId}`;
        yield* repo.insertWidget({
          orgId,
          chatId: taskChatId,
          widgetId: AvalonWidgetId.make(`digest-${id}`),
          messageId: anchor.messageId,
          widgetClass: "native",
          type,
          state,
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: at,
          audience: "chat",
        });
      });
      yield* card("plain", "task", { title: "Print labels for Dock 4" });
      yield* card("priced", "task", { title: "Confidential Q4 payroll run ($95,000)" });
      yield* card("record", "task", { title: "Invented record card", recordId: hidden.recordId });
      yield* card("unknown", "invented_kind", { title: "Invented unknown kind" });
      yield* card("deleted", "task", { title: "Invented deleted card" }, false);

      yield* addMidGroupAgent(taskChatId);
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: taskChatId,
        agentId: opsAgentId,
        ownerOnly: false,
      });

      assert.isDefined(digest);
      assert.include(digest!, "Print labels for Dock 4");
      assert.include(digest!, "an item is waiting on someone else");
      assert.notInclude(digest!, "$95,000");
      assert.notInclude(digest!, "Invented record card");
      assert.notInclude(digest!, "Invented unknown kind");
      assert.notInclude(digest!, "Invented deleted card");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "buildAddedAgentGroupDigest judges a task chat's cards by a teammate put on the task later",
  () =>
    Effect.gen(function* () {
      const { chat, repo, records, sql } = yield* seed();
      const writer = {
        actor: { _tag: "person", personId: rhea.personId },
        via: "owner",
        askedBy: rhea.personId,
      } as const;
      const owner = { _tag: "agent", agentId } as const;
      // No teammate sees this task yet; only Zoya sees her own record.
      const { row: task } = yield* records.create(orgId, writer, {
        title: "Invented quiet task",
        originKey: "digest-later-task",
        owner,
      });
      const { row: zoyas } = yield* records.create(orgId, writer, {
        title: "Invented Zoya task",
        originKey: "digest-zoya-task",
        owner,
      });
      yield* sql`UPDATE avalon_records SET owner_kind = 'person', owner_id = ${zoya.personId}
        WHERE org_id = ${orgId} AND record_id = ${zoyas.recordId}`;
      yield* scopesNamed(orgId);
      const taskChatId = AvalonChatId.make("digest-later-chat");
      yield* repo.createChat({
        orgId,
        chatId: taskChatId,
        kind: "team_group",
        title: "Invented quiet task",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      yield* sql`UPDATE avalon_chats SET task_record_id = ${task.recordId}, shared_from_seq = 1
        WHERE org_id = ${orgId} AND chat_id = ${taskChatId}`;
      for (const principal of [rhea, owner]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: taskChatId,
          memberId: AvalonMemberId.make(`later:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      assert.isFalse(yield* actorCanSeeChat(arjun, taskChatId));
      const card = Effect.fn("test.laterCard")(function* (
        id: string,
        state: Record<string, unknown>,
      ) {
        const anchor = yield* chat.send(rhea, {
          chatId: taskChatId,
          body: `Opened ${id}`,
          clientMessageId: `digest-later-${id}-anchor`,
        });
        yield* repo.insertWidget({
          orgId,
          chatId: taskChatId,
          widgetId: AvalonWidgetId.make(`digest-later-${id}`),
          messageId: anchor.messageId,
          widgetClass: "native",
          type: "task",
          state,
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: at,
          audience: "chat",
        });
      });
      yield* card("own", { title: `Follow up on ${task.key}`, recordId: task.recordId });
      yield* card("zoyas", { title: "Invented Zoya card", recordId: zoyas.recordId });
      yield* card("priced", { title: "Confidential Q4 payroll run ($95,000)" });
      // Zoya's record's key merely starts with this task's key: it is still hers alone.
      const longer = `${task.key}0`;
      yield* sql`UPDATE avalon_records SET key = ${longer}
        WHERE org_id = ${orgId} AND record_id = ${zoyas.recordId}`;
      yield* card("longer", { title: `Chase ${longer} today` });

      yield* addMidGroupAgent(taskChatId);
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: taskChatId,
        agentId: opsAgentId,
        ownerOnly: false,
      });

      assert.isDefined(digest);
      assert.include(digest!, `Follow up on ${task.key}`);
      assert.notInclude(digest!, "Invented Zoya card");
      assert.notInclude(digest!, "$95,000");
      assert.notInclude(digest!, `Chase ${longer}`);
    }).pipe(Effect.provide(layer)),
);

it.effect("a catch-up digest cut short says so and what the added agent can do", () =>
  Effect.gen(function* () {
    const { chat } = yield* seed();
    for (let n = 0; n < 5; n++)
      yield* chat.send(arjun, {
        chatId: groupId,
        body: `Invented note ${n}: ${"é".repeat(300)}`,
        clientMessageId: `digest-long-${n}`,
      });
    yield* addMidGroupAgent(groupId);
    const digest = yield* buildAddedAgentGroupDigest({
      orgId,
      chatId: groupId,
      agentId: opsAgentId,
      ownerOnly: false,
    });
    assert.isDefined(digest);
    assert.isAtMost(Buffer.byteLength(digest!, "utf8"), GROUP_DIGEST_MAX_BYTES);
    assert.isTrue(
      digest!.endsWith(
        "\n(Cut short: the rest of this catch-up didn't fit. avalon_chat_read shows only messages since you joined, so ask in the chat for anything earlier you need.)",
      ),
    );
    assert.include(digest!, "Invented note 0");
  }).pipe(Effect.provide(layer)),
);
