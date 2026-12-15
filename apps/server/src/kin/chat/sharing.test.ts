import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KIN_REPLY_FAILURE_KIND,
  KinAgentId,
  KinChatId,
  KinEventId,
  KinMemberId,
  KinMessageId,
  KinPersonId,
  type KinPushToken,
  KinWakeupId,
  KinWidgetId,
  type KinChatStreamEvent,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { layerKinAuthTest, pairSession } from "../auth/ProofKeySessions.testkit.ts";
import {
  aborted,
  destination,
  effectiveAudience,
  ownerOnlyChat,
  turnAudience,
} from "../lead/Audience.ts";
import { buildAddedAgentGroupDigest } from "../lead/groupDigest.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import * as KinStop from "../lead/KinStop.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as MemoryChanges from "../memory/MemoryChanges.ts";
import * as Sensitivity from "../memory/sensitivity.ts";
import * as People from "../people/KinPeople.ts";
import { KinApnsTransport, type KinApnsPush } from "../push/Apns.ts";
import { KinFcmTransport } from "../push/Fcm.ts";
import * as DesktopNotices from "../push/KinDesktopNotices.ts";
import * as PushDevices from "../push/KinPushDevices.ts";
import { layerTrusting } from "../push/KinPushPresence.testkit.ts";
import * as PushSender from "../push/KinPushSender.ts";
import * as Presence from "../reply/KinPresence.ts";
import * as KinTeam from "../team/KinTeam.ts";
import * as Records from "../work/KinRecords.ts";
import * as Search from "../work/search.ts";
import {
  KIN_OWNER_LEVEL,
  viewerOfPeople,
  viewVersionVisible,
  viewVisible,
} from "../work/teamView.ts";
import * as Hub from "./KinChatHub.ts";
import * as Repository from "./KinChatRepository.ts";
import * as Service from "./KinChatService.ts";
import * as Groups from "./KinGroups.ts";
import * as Identity from "./KinIdentity.ts";
import { KinChatService } from "./KinChatServiceKey.ts";
import { searchMessages } from "./messageSearch.ts";
import {
  canChatAudienceReadWidget,
  canPersonReadChoiceWidget,
  readableChoiceWidgetIds,
} from "./privateCards.ts";
import { chatShared, historyFloor, recordJoin } from "./sharing.ts";
import { systemNoticeId } from "./systemNotice.ts";
import { environment } from "./TaskCard.testkit.ts";

const NOW = Date.parse("2026-11-12T09:00:00.000Z");
/** A live session row: a push goes only to a device whose session can still sign in. */
const signedIn = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
    VALUES (${sessionId}, 'mobile', '[]', 'bearer-access-token', '2026-11-12T09:00:00.000Z',
      '2026-12-12T09:00:00.000Z')`;
const AT = "2026-11-12T09:00:00.000Z";
const ownerSession = {
  sessionId: AuthSessionId.make("owner-sess"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};

const makeHarness = () => {
  const apnsSent: Array<KinApnsPush> = [];
  const database = layerKinAuthTest("kin-sharing-");
  const identities = Identity.KinIdentity.layer.pipe(
    Layer.provide(
      Layer.succeed(Identity.KinIdentityConfig, {
        orgName: "Ambermill",
        ownerHandle: "owner",
        ownerDisplayName: "Owner",
      }),
    ),
  );
  const pushLayer = PushSender.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        PushDevices.layer,
        layerTrusting,
        Layer.succeed(KinApnsTransport, {
          status: "ready",
          send: (push) =>
            Effect.sync(() => {
              apnsSent.push(push);
            }).pipe(Effect.as({ status: 200, reason: undefined })),
        }),
        Layer.succeed(KinFcmTransport, {
          status: "unconfigured",
          send: () => Effect.succeed({ status: 200, reason: undefined }),
        }),
        DesktopNotices.layer,
      ),
    ),
    Layer.provide(MemoryCache.layer),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("env_sharing")),
      }),
    ),
  );
  const layer = Layer.mergeAll(
    Groups.layer,
    Service.layer,
    People.layer,
    LeadDelivery.serviceLayer.pipe(Layer.provideMerge(Service.layer)),
    KinTeam.layer.pipe(Layer.provideMerge(Service.layer)),
    pushLayer,
  ).pipe(
    Layer.provideMerge(Records.layer),
    Layer.provideMerge(KinStop.layer),
    Layer.provideMerge(KinEventQueue.layer),
    Layer.provideMerge(Presence.layer),
    Layer.provideMerge(MemoryChanges.layer),
    Layer.provideMerge(Hub.layer),
    Layer.provideMerge(identities),
    Layer.provideMerge(Repository.layer),
    Layer.provideMerge(Layer.unwrap(TestClock.setTime(NOW).pipe(Effect.as(database)))),
    Layer.provideMerge(environment),
  );
  return { layer, apnsSent };
};

const threadOf = (agentId: KinAgentId) => ThreadId.make(`${agentId}-thread`);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.KinChatRepository;
  const chats = yield* Service.KinChatService;
  const groups = yield* Groups.KinGroups;
  const people = yield* People.KinPeople;
  const identity = yield* Identity.KinIdentity;
  const hub = yield* Hub.KinChatHub;
  const records = yield* Records.KinRecords;
  const devices = yield* PushDevices.KinPushDevices;
  const push = yield* PushSender.KinPushSender;
  yield* pairSession(ownerSession.sessionId);
  const { owner } = identity;
  const { orgId } = owner;

  const makeLead = Effect.fn("sharingTest.makeLead")(function* (id: string, name: string) {
    const agentId = KinAgentId.make(id);
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      displayName: name,
      role: "lead",
      createdAt: AT,
    });
    yield* identity.registerAgentThread({ orgId, agentId, threadId: threadOf(agentId) });
    const direct = yield* chats.createDirect(owner, { orgId, agentId });
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, ${name}, 0, '{}', '[]', ${direct.chatId})`;
    return { agentId, directChatId: direct.chatId };
  });

  const makePerson = Effect.fn("sharingTest.makePerson")(function* (
    id: string,
    name: string,
    access: "member" | "co_owner" = "member",
  ) {
    const personId = KinPersonId.make(id);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle: id,
      displayName: name,
      githubLogin: null,
      createdAt: AT,
    });
    if (access === "co_owner") {
      yield* sql`UPDATE kin_people SET access = 'co_owner'
        WHERE org_id = ${orgId} AND person_id = ${personId}`;
    }
    return { _tag: "person" as const, orgId, personId };
  });

  const tech = yield* makeLead("tech", "Tech lead");
  const growth = yield* makeLead("growth", "Growth lead");
  const priya = yield* makePerson("priya", "Priya");
  const sam = yield* makePerson("sam", "Sam");
  const meera = yield* makePerson("meera", "Meera", "co_owner");

  const startWakeup = Effect.fn("sharingTest.startWakeup")(function* (input: {
    readonly agentId: KinAgentId;
    readonly wakeupId: string;
    readonly chatId: KinChatId;
    readonly messageId: KinMessageId;
    readonly authorPersonId: KinPersonId;
    readonly authorMemberId: KinMemberId;
    readonly audience: "owner_only" | "shared";
  }) {
    const eventId = `ev-${input.wakeupId}`;
    yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
      VALUES (${input.wakeupId}, ${orgId}, ${input.agentId}, ${threadOf(input.agentId)}, 'test-model', ${NOW}, 'running',
        ${JSON.stringify([eventId])}, ${input.audience})`;
    yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${eventId}, ${orgId}, ${input.agentId}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId: input.agentId,
        eventId,
        receivedAt: AT,
        dedupeKey: null,
        provenance: {
          _tag: "human",
          personId: input.authorPersonId,
          memberId: input.authorMemberId,
        },
        chatId: input.chatId,
        messageId: input.messageId,
      })}, ${NOW}, ${NOW}, 'claimed', ${input.wakeupId})`;
    return {
      orgId,
      agentId: input.agentId,
      wakeupId: KinWakeupId.make(input.wakeupId),
    };
  });

  const activeMemberId = (chatId: KinChatId, personId: KinPersonId) =>
    sql<{ memberId: string }>`SELECT member_id AS "memberId" FROM kin_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND principal_kind = 'person'
        AND person_id = ${personId} AND left_at IS NULL
      ORDER BY member_id`.pipe(Effect.map((rows) => KinMemberId.make(rows[0]!.memberId)));

  return {
    sql,
    repo,
    chats,
    groups,
    people,
    hub,
    records,
    devices,
    push,
    owner,
    orgId,
    tech,
    growth,
    priya,
    sam,
    meera,
    startWakeup,
    activeMemberId,
  };
});

const ownerWriter = (personId: KinPersonId, chatId: KinChatId): Records.Writer => ({
  actor: { _tag: "person", personId },
  via: "owner",
  chatId,
});

const plainAskOptions = [
  { label: "Yes", kind: "yes" as const },
  { label: "No", kind: "no" as const },
];

it.effect(
  "active members govern group sharing and a re-joiner sees nothing from an away owner-only interval across every read path",
  () => {
    const { layer, apnsSent } = makeHarness();
    return Effect.gen(function* () {
      const {
        sql,
        chats,
        groups,
        hub,
        records,
        devices,
        push,
        owner,
        orgId,
        tech,
        growth,
        priya,
        sam,
        startWakeup,
        activeMemberId,
      } = yield* seed;

      // 1. Create a shared group with Owner + Tech lead + Priya.
      const group = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));
      assert.isFalse(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

      // Register Priya's phone so alert delivery is tested end-to-end.
      const priyaToken = "p".repeat(64) as KinPushToken;
      const priyaSessionId = AuthSessionId.make("priya-mobile");
      yield* pairSession(priyaSessionId);
      yield* signedIn(sql, priyaSessionId);
      yield* devices.register(
        {
          session: {
            sessionId: priyaSessionId,
            subject: "mobile",
            method: "bearer-access-token",
            scopes: AuthStandardClientScopes,
          },
          people: [priya],
        },
        {
          orgId,
          platform: "ios",
          apsEnvironment: "development",
          token: priyaToken,
          deviceLabel: "Priya phone",
        },
      );

      // Seq 1 while Priya is in the group (her first join floor is 1).
      const opening = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Opening public line",
        clientMessageId: "open-1",
      });
      assert.strictEqual(opening.seq, 1);

      // 2. Priya leaves -> owner-level access returns immediately, even if legacy shared_at is set.
      const priyaFirstMember = yield* activeMemberId(group.chatId, priya.personId);
      yield* groups.removeMember([owner], { chatId: group.chatId, memberId: priyaFirstMember });
      yield* sql`UPDATE kin_chats SET shared_at = ${NOW} WHERE org_id = ${orgId} AND chat_id = ${group.chatId}`;

      assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));
      assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

      const ownerMember = yield* activeMemberId(group.chatId, owner.personId);
      const ownerTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-owner-interval",
        chatId: group.chatId,
        messageId: opening.messageId,
        authorPersonId: owner.personId,
        authorMemberId: ownerMember,
        audience: "owner_only",
      });
      assert.strictEqual(yield* turnAudience(ownerTurn), "owner_only");
      assert.strictEqual(yield* effectiveAudience(ownerTurn), "owner_only");

      const ownerAgent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: ownerTurn.wakeupId,
        hostPosted: true as const,
      };

      // 3. During the owner-only interval, create every away-period artifact:
      // (a) Edit to an older message (seq 1) made while away.
      yield* sql`UPDATE kin_messages SET body = 'Edited margin 42% while away', edited_at = ${AT}
        WHERE org_id = ${orgId} AND message_id = ${opening.messageId}`;

      // (b) Owner-only message with a file attachment and a doc reference.
      const { row: secretDoc } = yield* records.create(
        orgId,
        ownerWriter(owner.personId, group.chatId),
        {
          list: "docs",
          title: "SecretMarginBrief",
          owner: { _tag: "person", personId: owner.personId },
          originKey: "secret-margin-brief",
        },
      );
      yield* sql`INSERT INTO kin_doc_versions (org_id, record_id, version, body, title, kind, summary, operations_json, actor_kind, actor_id, via, origin_key, audience, created_at)
        VALUES (${orgId}, ${secretDoc.recordId}, 1, 'Owner margin 42%', 'SecretMarginBrief', 'created', '', '[]', 'agent', ${tech.agentId}, 'lead', 'ver-secret', 'owner_only', ${NOW})`;
      const awayMsg = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Owner-only Q4 margin 42%",
        clientMessageId: "away-msg",
      });
      yield* sql`UPDATE kin_messages SET
          refs_json = ${JSON.stringify([{ _tag: "doc", key: secretDoc.key, version: 1, section: null, title: secretDoc.title, sectionTitle: null }])},
          file_refs_json = ${JSON.stringify([{ id: "F-1" }])}
        WHERE org_id = ${orgId} AND message_id = ${awayMsg.messageId}`;
      const awayAttachmentId = "att-away-secret";
      yield* sql`INSERT INTO kin_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${awayAttachmentId}, ${orgId}, ${group.chatId}, ${awayMsg.messageId})`;

      // (c) Reaction posted while away.
      yield* chats.react(owner, {
        chatId: group.chatId,
        messageId: awayMsg.messageId,
        emoji: "👍",
        on: true,
      });

      // (d) Plain choice card posted while away + answered while away.
      const answeredAwayCard = yield* chats.ask(ownerAgent, {
        chatId: group.chatId,
        clientMessageId: "ask-away-answered",
        question: "Approve away vendor shortlist?",
        options: plainAskOptions,
      });
      yield* chats.act(owner, {
        widgetId: answeredAwayCard.widgetId,
        revision: 1,
        actionId: "choose",
        value: "option-1",
        clientActionId: "act-away-1",
      });

      // (e) Second plain choice card posted while away, left open to answer AFTER Priya re-joins.
      const openAwayCard = yield* chats.ask(ownerAgent, {
        chatId: group.chatId,
        clientMessageId: "ask-away-open",
        question: "Away open decision card",
        options: plainAskOptions,
      });

      // (f) Quoted reply posted while away, quoting awayMsg.
      const awayQuote = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Following up on margin 42%",
        replyTo: awayMsg.messageId,
        clientMessageId: "away-quote",
      });

      // Finish the owner-only wakeup before re-join.
      yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgId} AND wakeup_id = ${ownerTurn.wakeupId}`;

      // 4. Priya re-joins — even with showEarlier: true, floor MUST be her LATEST join (last_seq + 1).
      const [beforeRejoin] = yield* sql<{ lastSeq: number }>`SELECT last_seq AS "lastSeq"
        FROM kin_chats WHERE org_id = ${orgId} AND chat_id = ${group.chatId}`;
      const expectedFloor = beforeRejoin!.lastSeq + 1;
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
        showEarlier: true,
      });

      assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));
      assert.isFalse(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

      const [rejoinRow] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${group.chatId}
          AND person_id = ${priya.personId} AND left_at IS NULL`;
      assert.strictEqual(rejoinRow!.joinedSeq, expectedFloor);
      assert.isAbove(rejoinRow!.joinedSeq, 1);

      const [chatFloorRow] = yield* sql<{ sharedFromSeq: number | null }>`
        SELECT shared_from_seq AS "sharedFromSeq" FROM kin_chats
        WHERE org_id = ${orgId} AND chat_id = ${group.chatId}`;
      assert.strictEqual(chatFloorRow!.sharedFromSeq, expectedFloor);

      // 5a. History (page + explicit messageIds lookup): ZERO away messages, cards, answers, refs, reactions.
      const hist = yield* chats.history(priya, { chatId: group.chatId, beforeSeq: 999, limit: 50 });
      assert.isEmpty(hist.messages);
      assert.isEmpty(hist.widgets);
      assert.isEmpty(hist.reactions);

      const directLookup = yield* chats.history(
        priya,
        { chatId: group.chatId, beforeSeq: 999, limit: 50 },
        [opening.messageId, awayMsg.messageId, answeredAwayCard.messageId, awayQuote.messageId],
      );
      assert.isEmpty(directLookup.messages);
      assert.isEmpty(directLookup.widgets);
      assert.isEmpty(directLookup.reactions);

      // 5b. Attachment read: denied for file attached to away message.
      assert.isFalse(yield* chats.attachmentReadable(priya, awayAttachmentId));

      // 5c. Inbox preview: lastMessage is null, unread is 0.
      const inboxEvent = Option.getOrThrow(
        yield* Stream.runHead(chats.subscribeChats([priya], { acceptPreview: true })),
      );
      assert.strictEqual(inboxEvent._tag, "snapshot");
      if (inboxEvent._tag === "snapshot") {
        const inboxGroupBefore = inboxEvent.chats.find((c) => c.chatId === group.chatId);
        assert.isDefined(inboxGroupBefore);
        assert.isNull(inboxGroupBefore!.lastMessage);
        assert.strictEqual(inboxGroupBefore!.unread, 0);
      }

      // 5d. Priya cannot react to or quote-reply an away message.
      assert.include(
        yield* chats
          .react(priya, {
            chatId: group.chatId,
            messageId: awayMsg.messageId,
            emoji: "👍",
            on: true,
          })
          .pipe(Effect.flip),
        { reason: "not_found" },
      );
      assert.include(
        yield* chats
          .send(priya, {
            chatId: group.chatId,
            body: "Sneaky quote",
            replyTo: awayMsg.messageId,
            clientMessageId: "sneaky-quote",
          })
          .pipe(Effect.flip),
        { reason: "not_found" },
      );

      // 5e. Live stream: subscribe Priya, then perform post-rejoin actions referencing away items
      //     (reaction on away msg, answer on open away card, edit on pre-floor msg, quoted reply
      //     to away msg), followed by a plain post-join message. Actions on pre-floor items stay
      //     hidden; the new post-join reply arrives with its pre-floor replyTo stripped.
      const received = yield* Queue.unbounded<KinChatStreamEvent>();
      const streamFiber = yield* chats
        .subscribe(priya, { chatId: group.chatId, afterSeq: 0, afterChangeSeq: 0 })
        .pipe(
          Stream.tap((ev) => Queue.offer(received, ev)),
          Stream.takeUntil(
            (ev) => ev._tag === "message" && ev.message.body === "Welcome back Priya",
          ),
          Stream.runDrain,
          Effect.forkChild,
        );

      const backlog = yield* Queue.take(received);
      assert.strictEqual(backlog._tag, "backlog");
      if (backlog._tag === "backlog") {
        assert.isEmpty(backlog.messages);
        assert.isEmpty(backlog.widgets);
      }

      // Post-rejoin reaction on away message -> must not reach Priya.
      yield* chats.react(owner, {
        chatId: group.chatId,
        messageId: awayMsg.messageId,
        emoji: "❤️",
        on: true,
      });
      // Open away card was automatically closed on Priya's re-join, and a direct widget update
      // published for it still never reaches Priya's live stream.
      assert.include(
        yield* chats
          .act(owner, {
            widgetId: openAwayCard.widgetId,
            revision: 1,
            actionId: "choose",
            value: "option-2",
            clientActionId: "act-after-rejoin",
          })
          .pipe(Effect.flip),
        { reason: "widget_changed" },
      );
      yield* hub.publish({
        type: "widget.updated",
        orgId,
        widget: { ...openAwayCard, revision: 99 },
      });
      // Live edit to older message (seq 1) -> must not reach Priya.
      yield* hub.publish({
        type: "message.changed",
        orgId,
        message: { ...opening, body: "Edited again after rejoin", editedAt: AT, changeSeq: 99 },
      });
      // Post-rejoin quoted reply targeting away message -> reaches Priya WITHOUT the quote link.
      const postRejoinQuote = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Post-rejoin follow-up",
        replyTo: awayMsg.messageId,
        clientMessageId: "post-rejoin-quote",
      });
      // Genuinely new post-join message -> MUST arrive as our sentinel.
      const welcome = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Welcome back Priya",
        clientMessageId: "welcome-1",
      });

      yield* Fiber.join(streamFiber);
      const liveEvents = yield* Queue.takeAll(received);
      const liveMessages = liveEvents.flatMap((ev) => (ev._tag === "message" ? [ev.message] : []));
      const liveWidgets = liveEvents.flatMap((ev) => (ev._tag === "widget" ? [ev.widget] : []));
      const liveReactions = liveEvents.flatMap((ev) =>
        ev._tag === "reaction" ? [ev.reaction] : [],
      );
      assert.deepStrictEqual(
        liveMessages.map((m) => ({ body: m.body, replyTo: m.replyTo })),
        [
          { body: "Post-rejoin follow-up", replyTo: null },
          { body: "Welcome back Priya", replyTo: null },
        ],
      );
      assert.isEmpty(liveWidgets);
      assert.isEmpty(liveReactions);

      // History after those post-rejoin actions shows only the post-rejoin lines, with replyTo null.
      const histAfter = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        histAfter.messages.map((m) => ({ body: m.body, replyTo: m.replyTo })),
        [
          { body: "Post-rejoin follow-up", replyTo: null },
          { body: "Welcome back Priya", replyTo: null },
        ],
      );
      assert.isEmpty(histAfter.widgets);
      assert.isEmpty(histAfter.reactions);

      // 5f. Alerts (KinPushSender): away messages, away cards, and unmentioned post-rejoin replies
      //     deliver ZERO pushes to Priya's device, while a post-rejoin mention DOES ring.
      apnsSent.length = 0;
      yield* Fiber.join(
        yield* push.notify({ _tag: "message", orgId, messageId: awayMsg.messageId }),
      );
      yield* Fiber.join(
        yield* push.notify({ _tag: "widget", orgId, widgetId: openAwayCard.widgetId }),
      );
      yield* Fiber.join(
        yield* push.notify({ _tag: "message", orgId, messageId: postRejoinQuote.messageId }),
      );
      assert.isEmpty(apnsSent.filter((p) => p.token === priyaToken));
      const mentioned = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "@priya post-rejoin ping",
        clientMessageId: "welcome-ping",
      });
      yield* Fiber.join(
        yield* push.notify({ _tag: "message", orgId, messageId: mentioned.messageId }),
      );
      assert.isNotEmpty(apnsSent.filter((p) => p.token === priyaToken));

      // 5g. Search: owner-only doc written during away interval is invisible to Priya, visible to owner.
      const priyaHits = yield* Search.search(orgId, {
        text: "SecretMarginBrief",
        limit: 10,
        viewer: "team",
        scope: viewerOfPeople([priya.personId]),
      });
      assert.isEmpty(priyaHits.hits);
      const ownerHits = yield* Search.search(orgId, {
        text: "SecretMarginBrief",
        limit: 10,
        viewer: "owner",
        scope: KIN_OWNER_LEVEL,
      });
      assert.isNotEmpty(ownerHits.hits);

      // 5h. Agent's chat-reading tools (shared turn): read, history, and groupDigest see ONLY from
      //     the latest join floor onward, with pre-floor replyTo references stripped.
      const priyaRejoinMember = yield* activeMemberId(group.chatId, priya.personId);
      const sharedTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-shared-after-rejoin",
        chatId: group.chatId,
        messageId: welcome.messageId,
        authorPersonId: priya.personId,
        authorMemberId: priyaRejoinMember,
        audience: "shared",
      });
      assert.strictEqual(yield* turnAudience(sharedTurn), "shared");
      const sharedAgent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: sharedTurn.wakeupId,
        sharedTurn: true as const,
      };
      const agentRead = yield* chats.read(sharedAgent, { chatId: group.chatId });
      assert.deepStrictEqual(
        agentRead.map((m) => ({ body: m.body, replyTo: m.replyTo })),
        [
          { body: "Post-rejoin follow-up", replyTo: null },
          { body: "Welcome back Priya", replyTo: null },
          { body: "@priya post-rejoin ping", replyTo: null },
        ],
      );
      const agentHist = yield* chats.history(sharedAgent, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        agentHist.messages.map((m) => ({ body: m.body, replyTo: m.replyTo })),
        [
          { body: "Post-rejoin follow-up", replyTo: null },
          { body: "Welcome back Priya", replyTo: null },
          { body: "@priya post-rejoin ping", replyTo: null },
        ],
      );
      assert.isEmpty(agentHist.widgets);

      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "agent", agentId: growth.agentId },
      });
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: group.chatId,
        agentId: growth.agentId,
        ownerOnly: false,
      });
      assert.isDefined(digest);
      assert.include(digest!, "Post-rejoin follow-up");
      assert.include(digest!, "Welcome back Priya");
      assert.notInclude(digest!, "margin 42%");
      assert.notInclude(digest!, "Approve away vendor");
      assert.notInclude(digest!, "Away open decision");
      assert.notInclude(digest!, "Quoting away margin");

      // 5i. Another teammate Sam joining with showEarlier: true gets the updated shared_from_seq,
      //     never anything from before the owner-only interval.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: sam.personId },
        showEarlier: true,
      });
      const samHist = yield* chats.history(sam, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        samHist.messages.map((m) => ({ body: m.body, replyTo: m.replyTo })),
        [
          { body: "Post-rejoin follow-up", replyTo: null },
          { body: "Welcome back Priya", replyTo: null },
          { body: "@priya post-rejoin ping", replyTo: null },
        ],
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a running owner-only turn is aborted when a teammate joins and its in-flight draft never reaches the newcomer",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, hub, owner, orgId, tech, priya, startWakeup, activeMemberId } =
        yield* seed;

      // Group had Priya once, then she left -> owner-only again.
      const group = yield* groups.create([owner], {
        orgId,
        title: "Board",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      yield* groups.removeMember([owner], {
        chatId: group.chatId,
        memberId: yield* activeMemberId(group.chatId, priya.personId),
      });
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));

      const ask = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Pull private runway numbers",
        clientMessageId: "runway-ask",
      });
      const ownerMember = yield* activeMemberId(group.chatId, owner.personId);
      const turn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-midturn-abort",
        chatId: group.chatId,
        messageId: ask.messageId,
        authorPersonId: owner.personId,
        authorMemberId: ownerMember,
        audience: "owner_only",
      });
      assert.strictEqual(yield* effectiveAudience(turn), "owner_only");
      assert.strictEqual(yield* destination(turn, group.chatId), "allowed");

      // Priya joins while the owner-only turn is still running.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });

      assert.isTrue(yield* aborted(turn));
      assert.strictEqual(yield* effectiveAudience(turn), "shared");
      assert.strictEqual(yield* destination(turn, group.chatId), "aborted");

      // Even an in-flight draft from the aborted wakeup is dropped before reaching Priya's stream.
      const received = yield* Queue.unbounded<KinChatStreamEvent>();
      const fiber = yield* chats
        .subscribe(priya, { chatId: group.chatId, afterSeq: 0, afterChangeSeq: 0 })
        .pipe(
          Stream.tap((ev) => Queue.offer(received, ev)),
          Stream.takeUntil((ev) => ev._tag === "message" && ev.message.body === "Safe post"),
          Stream.runDrain,
          Effect.forkChild,
        );
      yield* Queue.take(received); // backlog
      yield* hub.publish({
        type: "draft.updated",
        orgId,
        chatId: group.chatId,
        wakeupId: turn.wakeupId,
        draft: {
          draftId: "draft-aborted-1",
          agentId: tech.agentId,
          text: "Secret runway is 18 months",
          offset: 0,
        },
      });
      yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Safe post",
        clientMessageId: "safe-post",
      });
      yield* Fiber.join(fiber);
      const events = yield* Queue.takeAll(received);
      assert.isEmpty(events.filter((ev) => ev._tag === "draft"));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "memory, records, tasks, and docs written during an owner-only interval stay hidden after a teammate re-joins",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, groups, records, owner, orgId, tech, priya, activeMemberId } = yield* seed;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Finance",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      yield* groups.removeMember([owner], {
        chatId: group.chatId,
        memberId: yield* activeMemberId(group.chatId, priya.personId),
      });
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));

      // Owner-only memory item (no shared_content label).
      const memoryItem: Sensitivity.Shown = {
        head: { id: "mem-owner-1", kind: "claim", title: "Owner bonus pool", links: [] },
        body: "Owner bonus pool is 150000",
      };
      yield* sql`INSERT INTO kin_memory_labels (org_id, item_id, held_at)
        VALUES (${orgId}, 'mem-owner-1', ${NOW})`;

      // Owner-only task record & doc written during the owner-only interval.
      const { row: task } = yield* records.create(
        orgId,
        ownerWriter(owner.personId, group.chatId),
        {
          list: "work",
          title: "ConfidentialAcquisitionTask",
          owner: { _tag: "person", personId: owner.personId },
          originKey: "conf-acq-task",
        },
      );
      const { row: doc } = yield* records.create(orgId, ownerWriter(owner.personId, group.chatId), {
        list: "docs",
        title: "ConfidentialCapTable",
        owner: { _tag: "person", personId: owner.personId },
        originKey: "conf-cap-table",
      });
      yield* sql`INSERT INTO kin_doc_versions (org_id, record_id, version, body, title, kind, summary, operations_json, actor_kind, actor_id, via, origin_key, audience, created_at)
        VALUES (${orgId}, ${doc.recordId}, 1, 'Equity split details', 'ConfidentialCapTable', 'created', '', '[]', 'agent', ${tech.agentId}, 'lead', 'ver-captable', 'owner_only', ${NOW})`;

      // Priya re-joins the group.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });

      // None of the owner-only interval writes become visible to Priya or a shared turn.
      const labels = yield* Sensitivity.storedLabels(orgId);
      assert.isTrue(Sensitivity.reaches("owner_only", memoryItem, labels));
      assert.isFalse(Sensitivity.reaches("shared", memoryItem, labels));

      assert.isFalse(yield* viewVisible(orgId, [priya.personId], task.recordId));
      assert.isFalse(yield* viewVisible(orgId, [priya.personId], doc.recordId));
      assert.isFalse(yield* viewVersionVisible(orgId, [priya.personId], doc.recordId, 1));
      const hits = yield* Search.search(orgId, {
        text: "ConfidentialAcquisitionTask",
        limit: 10,
        viewer: "team",
        scope: viewerOfPeople([priya.personId]),
      });
      assert.isEmpty(hits.hits);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("two concurrent owner-only turns in a group both flip and abort on a join", () => {
  const { layer } = makeHarness();
  return Effect.gen(function* () {
    const { chats, groups, owner, orgId, tech, growth, priya, meera, startWakeup, activeMemberId } =
      yield* seed;

    // Owner + co-owner (both owner-level) + two leads in one group.
    const group = yield* groups.create([owner], {
      orgId,
      title: "Founders",
      agentIds: [tech.agentId, growth.agentId],
      personIds: [meera.personId],
    });
    const ownerAsk = yield* chats.send(owner, {
      chatId: group.chatId,
      body: "Owner check",
      clientMessageId: "both-1",
    });
    const coOwnerAsk = yield* chats.send(meera, {
      chatId: group.chatId,
      body: "Co-owner check",
      clientMessageId: "both-2",
    });

    const ownerTurn = yield* startWakeup({
      agentId: tech.agentId,
      wakeupId: "wake-concurrent-owner",
      chatId: group.chatId,
      messageId: ownerAsk.messageId,
      authorPersonId: owner.personId,
      authorMemberId: yield* activeMemberId(group.chatId, owner.personId),
      audience: "owner_only",
    });
    const coOwnerTurn = yield* startWakeup({
      agentId: growth.agentId,
      wakeupId: "wake-concurrent-coowner",
      chatId: group.chatId,
      messageId: coOwnerAsk.messageId,
      authorPersonId: meera.personId,
      authorMemberId: yield* activeMemberId(group.chatId, meera.personId),
      audience: "owner_only",
    });

    assert.strictEqual(yield* effectiveAudience(ownerTurn), "owner_only");
    assert.strictEqual(yield* effectiveAudience(coOwnerTurn), "owner_only");

    // Teammate joins -> BOTH turns abort and flip to shared immediately.
    yield* groups.addMember([owner], {
      chatId: group.chatId,
      principal: { _tag: "person", personId: priya.personId },
    });

    assert.isTrue(yield* aborted(ownerTurn));
    assert.isTrue(yield* aborted(coOwnerTurn));
    assert.strictEqual(yield* effectiveAudience(ownerTurn), "shared");
    assert.strictEqual(yield* effectiveAudience(coOwnerTurn), "shared");
    assert.strictEqual(yield* destination(ownerTurn, group.chatId), "aborted");
    assert.strictEqual(yield* destination(coOwnerTurn, group.chatId), "aborted");
  }).pipe(Effect.provide(layer));
});

it.effect("demoting or promoting a member flips group access immediately", () => {
  const { layer } = makeHarness();
  return Effect.gen(function* () {
    const { sql, chats, groups, people, owner, orgId, tech, meera, startWakeup, activeMemberId } =
      yield* seed;

    const group = yield* groups.create([owner], {
      orgId,
      title: "Exec",
      agentIds: [tech.agentId],
      personIds: [meera.personId],
    });
    assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));
    assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

    const ask = yield* chats.send(owner, {
      chatId: group.chatId,
      body: "Exec note",
      clientMessageId: "exec-1",
    });
    const running = yield* startWakeup({
      agentId: tech.agentId,
      wakeupId: "wake-before-demote",
      chatId: group.chatId,
      messageId: ask.messageId,
      authorPersonId: owner.personId,
      authorMemberId: yield* activeMemberId(group.chatId, owner.personId),
      audience: "owner_only",
    });
    assert.strictEqual(yield* turnAudience(running), "owner_only");

    // Demote Meera (co_owner -> member): group flips to shared at once and running turn aborts.
    yield* people.setAccess(ownerSession, {
      orgId,
      personId: meera.personId,
      access: "member",
    });
    assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));
    assert.isFalse(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));
    assert.strictEqual(yield* turnAudience(running), "shared");
    assert.isTrue(yield* aborted(running));
    assert.strictEqual(yield* destination(running, group.chatId), "aborted");
    yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgId} AND wakeup_id = ${running.wakeupId}`;

    // Promote Meera back (member -> co_owner): group flips back to owner-only at once.
    yield* people.setAccess(ownerSession, {
      orgId,
      personId: meera.personId,
      access: "co_owner",
    });
    assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));
    assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

    const nextTurn = yield* startWakeup({
      agentId: tech.agentId,
      wakeupId: "wake-after-promote",
      chatId: group.chatId,
      messageId: ask.messageId,
      authorPersonId: owner.personId,
      authorMemberId: yield* activeMemberId(group.chatId, owner.personId),
      audience: "owner_only",
    });
    assert.strictEqual(yield* turnAudience(nextTurn), "owner_only");
    assert.strictEqual(yield* effectiveAudience(nextTurn), "owner_only");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "composes with privateCards: an away-period choice card stays hidden even when its kind is normally readable",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, owner, orgId, tech, priya, startWakeup, activeMemberId } =
        yield* seed;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Cards",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      yield* groups.removeMember([owner], {
        chatId: group.chatId,
        memberId: yield* activeMemberId(group.chatId, priya.personId),
      });

      const ask = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Draft a choice",
        clientMessageId: "card-ask-1",
      });
      const turn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-card-away",
        chatId: group.chatId,
        messageId: ask.messageId,
        authorPersonId: owner.personId,
        authorMemberId: yield* activeMemberId(group.chatId, owner.personId),
        audience: "owner_only",
      });
      const agent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: turn.wakeupId,
        hostPosted: true as const,
      };

      // Plain choice card posted while Priya is away (normally teammate-readable if posted after join).
      const awayPlainCard = yield* chats.ask(agent, {
        chatId: group.chatId,
        clientMessageId: "ask-away-plain",
        question: "Away plain choice",
        options: plainAskOptions,
      });
      yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgId} AND wakeup_id = ${turn.wakeupId}`;

      // Priya re-joins -> floor is after awayPlainCard.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });

      // Post two cards AFTER re-join: one plain (readable), one owner-level (withheld by privateCards).
      const afterAsk = yield* chats.send(priya, {
        chatId: group.chatId,
        body: "New cards please",
        clientMessageId: "card-ask-2",
      });
      const sharedTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-card-after",
        chatId: group.chatId,
        messageId: afterAsk.messageId,
        authorPersonId: priya.personId,
        authorMemberId: yield* activeMemberId(group.chatId, priya.personId),
        audience: "shared",
      });
      const afterAgent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: sharedTurn.wakeupId,
        hostPosted: true as const,
      };
      const afterPlainCard = yield* chats.ask(afterAgent, {
        chatId: group.chatId,
        clientMessageId: "ask-after-plain",
        question: "Post-rejoin plain choice",
        options: plainAskOptions,
        forChat: true,
      });
      const afterOwnerCard = yield* chats.postAsk(afterAgent, {
        chatId: group.chatId,
        personId: owner.personId,
        clientMessageId: "ask-after-owner",
        forChat: true,
        state: {
          question: "Post-rejoin owner-only budget choice",
          detail: null,
          addressedTo: { kind: "owner_level" },
          options: [
            { optionId: "option-1", label: "Yes", kind: "yes" },
            { optionId: "option-2", label: "No", kind: "no" },
          ],
          answer: null,
        },
      });

      // Every privateCards predicate enforces the history floor AND card privacy together.
      assert.isFalse(
        yield* canPersonReadChoiceWidget(orgId, priya.personId, awayPlainCard.widgetId),
      );
      assert.isTrue(
        yield* canPersonReadChoiceWidget(orgId, priya.personId, afterPlainCard.widgetId),
      );
      assert.isFalse(
        yield* canPersonReadChoiceWidget(orgId, priya.personId, afterOwnerCard.widgetId),
      );

      const readableIds = yield* readableChoiceWidgetIds(orgId, priya.personId, [
        awayPlainCard.widgetId,
        afterPlainCard.widgetId,
        afterOwnerCard.widgetId,
      ]);
      assert.deepStrictEqual([...readableIds], [afterPlainCard.widgetId]);

      assert.isFalse(
        yield* canChatAudienceReadWidget({
          orgId,
          chatId: group.chatId,
          widgetId: awayPlainCard.widgetId,
        }),
      );
      assert.isTrue(
        yield* canChatAudienceReadWidget({
          orgId,
          chatId: group.chatId,
          widgetId: afterPlainCard.widgetId,
        }),
      );
      assert.isFalse(
        yield* canChatAudienceReadWidget({
          orgId,
          chatId: group.chatId,
          widgetId: afterOwnerCard.widgetId,
        }),
      );

      // History omits awayPlainCard completely, shows afterPlainCard intact, and withholds afterOwnerCard
      // (its widget is dropped and its message carries only a figure-free notice).
      const hist = yield* chats.history(priya, { chatId: group.chatId, beforeSeq: 999, limit: 50 });
      assert.deepStrictEqual(
        hist.widgets.map((w) => w.widgetId),
        [afterPlainCard.widgetId],
      );
      assert.notInclude(JSON.stringify(hist), "Away plain choice");
      assert.notInclude(JSON.stringify(hist), "Post-rejoin owner-only budget");
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "preserveHistory return after an owner-only interval still advances the teammate floor to latest join",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, owner, orgId, tech, priya, sam, activeMemberId } = yield* seed;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Return",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      const first = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "First line",
        clientMessageId: "ret-1",
      });
      const priyaMember = yield* activeMemberId(group.chatId, priya.personId);
      yield* groups.removeMember([owner], { chatId: group.chatId, memberId: priyaMember });

      // Owner-only interval post while Priya is away.
      const secret = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Owner-only during removal",
        clientMessageId: "ret-2",
      });

      // Bring Priya back with preserveHistory: true (as KinPeople.bringBack does).
      yield* sql`UPDATE kin_chat_members SET left_at = NULL
        WHERE org_id = ${orgId} AND member_id = ${priyaMember}`;
      yield* recordJoin(sql, {
        orgId,
        chatId: group.chatId,
        memberId: priyaMember,
        preserveHistory: true,
      });

      const [row] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND member_id = ${priyaMember}`;
      assert.strictEqual(row!.joinedSeq, secret.seq + 1);
      assert.isEmpty(
        (yield* chats.history(priya, { chatId: group.chatId, beforeSeq: 999, limit: 50 })).messages,
      );

      // By contrast, if another teammate (Sam) stayed continuously so the group never became
      // owner-only, re-joining with showEarlier: true keeps the shared interval.
      const sharedLine = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Continuously shared line",
        clientMessageId: "ret-3",
      });
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: sam.personId },
      });
      yield* groups.removeMember([owner], { chatId: group.chatId, memberId: priyaMember });
      const whileSamHere = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "While Sam was here",
        clientMessageId: "ret-4",
      });
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
        showEarlier: true,
      });
      const continuousHist = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        continuousHist.messages.map((m) => m.body),
        [sharedLine.body, whileSamHere.body],
      );
      assert.notInclude(
        continuousHist.messages.map((m) => m.body),
        first.body,
      );
      assert.notInclude(
        continuousHist.messages.map((m) => m.body),
        secret.body,
      );
    }).pipe(Effect.provide(layer));
  },
);

const demotionStretchSetup = Effect.gen(function* () {
  const s = yield* seed;
  const { sql, chats, groups, people, owner, orgId, tech, priya, meera, activeMemberId } = s;
  const group = yield* groups.create([owner], {
    orgId,
    title: "Exec demotion",
    agentIds: [tech.agentId],
    personIds: [priya.personId, meera.personId],
  });
  yield* chats.send(owner, { chatId: group.chatId, body: "Shared opener", clientMessageId: "d-1" });
  const priyaFirstMember = yield* activeMemberId(group.chatId, priya.personId);
  const meeraMember = yield* activeMemberId(group.chatId, meera.personId);
  yield* groups.removeMember([owner], { chatId: group.chatId, memberId: priyaFirstMember });
  assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));
  assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, group.chatId));

  const stretchMsg = yield* chats.send(owner, {
    chatId: group.chatId,
    body: "OWNER-ONLY-STRETCH runway 9 months",
    clientMessageId: "d-2",
  });
  // Queue a chat.message event from the owner-only stretch (simulating a pending agent wake).
  const ownerMember = yield* activeMemberId(group.chatId, owner.personId);
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state)
    VALUES ('ev-stretch-queued', ${orgId}, ${tech.agentId}, 'chat.message', 'P0', ${JSON.stringify({
      _tag: "chat.message",
      orgId,
      agentId: tech.agentId,
      eventId: "ev-stretch-queued",
      receivedAt: AT,
      dedupeKey: null,
      provenance: { _tag: "human", personId: owner.personId, memberId: ownerMember },
      chatId: group.chatId,
      messageId: stretchMsg.messageId,
    })}, ${NOW}, ${NOW}, 'queued')`;

  const [meeraBefore] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
    FROM kin_chat_members WHERE org_id = ${orgId} AND member_id = ${meeraMember}`;

  yield* people.setAccess(ownerSession, { orgId, personId: meera.personId, access: "member" });
  assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));

  return {
    ...s,
    group,
    priyaFirstMember,
    meeraMember,
    meeraBeforeJoinedSeq: meeraBefore!.joinedSeq,
    stretchMsg,
  };
});

it.effect(
  "demotion moves shared floor and expires queued stretch events while keeping the demoted member's own floor (probe A1, A2, preserveHistory)",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const {
        sql,
        chats,
        groups,
        owner,
        orgId,
        priya,
        sam,
        meera,
        group,
        priyaFirstMember,
        meeraMember,
        meeraBeforeJoinedSeq,
        stretchMsg,
      } = yield* demotionStretchSetup;

      // Demoted co-owner keeps her own history floor (what she could already read).
      const [meeraAfter] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND member_id = ${meeraMember}`;
      assert.strictEqual(meeraAfter!.joinedSeq, meeraBeforeJoinedSeq);
      assert.include(
        (yield* chats.history(meera, { chatId: group.chatId, beforeSeq: 999, limit: 50 })).messages
          .map((m) => m.body)
          .join("|"),
        "OWNER-ONLY-STRETCH",
      );

      // Shared floor advanced past the owner-only stretch.
      const [floorRow] = yield* sql<{ floor: number | null }>`
        SELECT ${historyFloor(sql, orgId, group.chatId)} AS floor`;
      assert.strictEqual(floorRow!.floor, stretchMsg.seq + 1);

      // Queued event from the owner-only stretch was expired so it never runs in a shared turn.
      const [evRow] = yield* sql<{ state: string }>`SELECT state FROM kin_events
        WHERE org_id = ${orgId} AND event_id = 'ev-stretch-queued'`;
      assert.strictEqual(evRow!.state, "expired");

      // Probe A1: third teammate Sam joining with showEarlier sees nothing from the stretch.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: sam.personId },
        showEarlier: true,
      });
      const samHist = yield* chats.history(sam, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.notInclude(samHist.messages.map((m) => m.body).join("|"), "OWNER-ONLY-STRETCH");

      // Probe A2: former teammate Priya brought back with preserveHistory sees nothing from the stretch.
      yield* sql`UPDATE kin_chat_members SET left_at = NULL
        WHERE org_id = ${orgId} AND member_id = ${priyaFirstMember}`;
      yield* recordJoin(sql, {
        orgId,
        chatId: group.chatId,
        memberId: priyaFirstMember,
        preserveHistory: true,
      });
      const priyaPreserveHist = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.notInclude(
        priyaPreserveHist.messages.map((m) => m.body).join("|"),
        "OWNER-ONLY-STRETCH",
      );

      // Probe A2 (showEarlier): Priya removed and re-added with showEarlier still sees nothing from the stretch.
      yield* groups.removeMember([owner], { chatId: group.chatId, memberId: priyaFirstMember });
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
        showEarlier: true,
      });
      const priyaShowEarlierHist = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.notInclude(
        priyaShowEarlierHist.messages.map((m) => m.body).join("|"),
        "OWNER-ONLY-STRETCH",
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "shared turn right after demotion sees nothing from the owner-only stretch (probe A4)",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { chats, owner, orgId, tech, meera, startWakeup, activeMemberId, group } =
        yield* demotionStretchSetup;
      const ask = yield* chats.send(meera, {
        chatId: group.chatId,
        body: "What did we decide?",
        clientMessageId: "d-3",
      });
      const turn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-probe-a4",
        chatId: group.chatId,
        messageId: ask.messageId,
        authorPersonId: meera.personId,
        authorMemberId: yield* activeMemberId(group.chatId, meera.personId),
        audience: "shared",
      });
      const agent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: turn.wakeupId,
        sharedTurn: true as const,
      };
      const hist = yield* chats.history(agent, { chatId: group.chatId, beforeSeq: 999, limit: 50 });
      assert.deepStrictEqual(
        hist.messages.map((m) => m.body),
        ["What did we decide?"],
      );
      const read = yield* chats.read(agent, { chatId: group.chatId });
      assert.deepStrictEqual(
        read.map((m) => m.body),
        ["What did we decide?"],
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect("task chats stay always shared even when only owners are present (probe B)", () => {
  const { layer } = makeHarness();
  return Effect.gen(function* () {
    const { sql, repo, chats, records, owner, orgId, tech, priya, startWakeup } = yield* seed;
    const { row: task } = yield* records.create(
      orgId,
      ownerWriter(owner.personId, KinChatId.make("none")),
      {
        list: "work",
        title: "Probe task",
        owner: { _tag: "person", personId: priya.personId },
        originKey: "probe-task-always-shared",
      },
    );
    const chat = yield* repo.createChat({
      orgId,
      chatId: KinChatId.make("probe-task-chat"),
      kind: "team_group",
      title: "Probe task",
      teamId: null,
      directKey: null,
      lastMessageAt: null,
      createdAt: AT as never,
      archivedAt: null,
      leadAgentId: null,
      defaultAnswerer: false,
      taskRecordId: task.recordId,
    });
    yield* repo.addMember({
      orgId,
      chatId: chat.chatId,
      memberId: KinMemberId.make("probe-owner"),
      principal: { _tag: "person", personId: owner.personId },
      role: "owner",
      joinedAt: AT as never,
      leftAt: null,
      mutedUntil: null,
    });
    yield* repo.addMember({
      orgId,
      chatId: chat.chatId,
      memberId: KinMemberId.make("probe-tech"),
      principal: { _tag: "agent", agentId: tech.agentId },
      role: "member",
      joinedAt: AT as never,
      leftAt: null,
      mutedUntil: null,
    });

    // Even with ONLY the owner and lead in the task chat, it is ALWAYS shared.
    assert.isTrue(yield* chatShared(sql, { orgId, chatId: chat.chatId }));
    assert.isFalse(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, chat.chatId));

    const ownerAsk = yield* chats.send(owner, {
      chatId: chat.chatId,
      body: "Check task progress",
      clientMessageId: "t-owner-only",
    });
    const turn = yield* startWakeup({
      agentId: tech.agentId,
      wakeupId: "wake-task-owner-only",
      chatId: chat.chatId,
      messageId: ownerAsk.messageId,
      authorPersonId: owner.personId,
      authorMemberId: KinMemberId.make("probe-owner"),
      audience: "shared",
    });
    assert.strictEqual(yield* turnAudience(turn), "shared");

    // Adding and removing a teammate still never makes a task chat owner-only.
    yield* repo.addMember({
      orgId,
      chatId: chat.chatId,
      memberId: KinMemberId.make("probe-priya"),
      principal: { _tag: "person", personId: priya.personId },
      role: "member",
      joinedAt: AT as never,
      leftAt: null,
      mutedUntil: null,
      preserveHistory: true,
    });
    yield* repo.leaveChat({
      orgId,
      chatId: chat.chatId,
      memberId: KinMemberId.make("probe-priya"),
      leftAt: AT as never,
    });
    assert.isTrue(yield* chatShared(sql, { orgId, chatId: chat.chatId }));
    assert.isFalse(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, chat.chatId));
    assert.strictEqual(yield* turnAudience(turn), "shared");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "replies to pre-floor lines stay visible to newcomers and shared turns with replyTo stripped (probe C)",
  () => {
    const { layer, apnsSent } = makeHarness();
    return Effect.gen(function* () {
      const {
        chats,
        groups,
        devices,
        push,
        owner,
        orgId,
        tech,
        growth,
        sam,
        priya,
        startWakeup,
        activeMemberId,
        sql,
      } = yield* seed;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Probe reply",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      // Priya posts a message, then leaves and re-joins after an owner-only line.
      const priyaOld = yield* chats.send(priya, {
        chatId: group.chatId,
        body: "Priya old question",
        clientMessageId: "rc-0",
      });
      yield* groups.removeMember([owner], {
        chatId: group.chatId,
        memberId: yield* activeMemberId(group.chatId, priya.personId),
      });
      const old = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Old owner-only line",
        clientMessageId: "rc-1",
      });
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: sam.personId },
      });
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });

      const priyaToken = "q".repeat(64) as KinPushToken;
      const priyaSess = AuthSessionId.make("priya-probe-c");
      yield* pairSession(priyaSess);
      yield* signedIn(sql, priyaSess);
      yield* devices.register(
        {
          session: {
            sessionId: priyaSess,
            subject: "mobile",
            method: "bearer-access-token",
            scopes: AuthStandardClientScopes,
          },
          people: [priya],
        },
        {
          orgId,
          platform: "ios",
          apsEnvironment: "development",
          token: priyaToken,
          deviceLabel: "Priya phone",
        },
      );

      // Subscribe Sam live before the quote-reply is sent.
      const liveReceived = yield* Queue.unbounded<KinChatStreamEvent>();
      const streamFiber = yield* chats
        .subscribe(sam, { chatId: group.chatId, afterSeq: 0, afterChangeSeq: 0 })
        .pipe(
          Stream.tap((ev) => Queue.offer(liveReceived, ev)),
          Stream.takeUntil((ev) => ev._tag === "message" && ev.message.body === "Plain new line"),
          Stream.runDrain,
          Effect.forkChild,
        );
      yield* Queue.take(liveReceived); // backlog

      const replyToOld = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "NEW reply written for Sam",
        replyTo: old.messageId,
        clientMessageId: "rc-2",
      });
      // Reply to Priya's own pre-floor message (no mention) -> should NOT ring Priya as repliesToThem.
      const replyToPriyaOld = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Reply to Priya old line",
        replyTo: priyaOld.messageId,
        clientMessageId: "rc-2b",
      });
      const plain = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Plain new line",
        clientMessageId: "rc-3",
      });

      yield* Fiber.join(streamFiber);
      const liveMsgs = (yield* Queue.takeAll(liveReceived)).flatMap((ev) =>
        ev._tag === "message" ? [ev.message] : [],
      );
      const liveReply = liveMsgs.find((m) => m.messageId === replyToOld.messageId);
      assert.isDefined(liveReply);
      assert.isNull(liveReply!.replyTo);

      // Person history: Sam sees the reply with replyTo stripped; owner keeps replyTo intact.
      const samHist = yield* chats.history(sam, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      const samReply = samHist.messages.find((m) => m.messageId === replyToOld.messageId);
      assert.isDefined(samReply);
      assert.isNull(samReply!.replyTo);
      const ownerHist = yield* chats.history(owner, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      const ownerReply = ownerHist.messages.find((m) => m.messageId === replyToOld.messageId);
      assert.strictEqual(ownerReply!.replyTo, old.messageId);

      // Push: reply to Priya's pre-floor message (without mention) does NOT ring Priya.
      apnsSent.length = 0;
      yield* Fiber.join(
        yield* push.notify({ _tag: "message", orgId, messageId: replyToPriyaOld.messageId }),
      );
      assert.isEmpty(apnsSent.filter((p) => p.token === priyaToken));

      // Push: reply to pre-floor message WITH a mention of Priya DOES ring Priya.
      const mentionedReply = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "@priya check this update",
        replyTo: old.messageId,
        clientMessageId: "rc-4",
      });
      yield* Fiber.join(
        yield* push.notify({ _tag: "message", orgId, messageId: mentionedReply.messageId }),
      );
      assert.isNotEmpty(apnsSent.filter((p) => p.token === priyaToken));

      // Shared turn agent: sees the reply in read, history, and groupDigest, with replyTo stripped.
      const sharedTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-probe-c-agent",
        chatId: group.chatId,
        messageId: plain.messageId,
        authorPersonId: sam.personId,
        authorMemberId: yield* activeMemberId(group.chatId, sam.personId),
        audience: "shared",
      });
      const sharedAgent = {
        _tag: "agent" as const,
        orgId,
        agentId: tech.agentId,
        ownerPersonId: owner.personId,
        threadId: threadOf(tech.agentId),
        wakeupId: sharedTurn.wakeupId,
        sharedTurn: true as const,
      };
      const agentRead = yield* chats.read(sharedAgent, { chatId: group.chatId });
      const agentReadReply = agentRead.find((m) => m.messageId === replyToOld.messageId);
      assert.isDefined(agentReadReply);
      assert.isNull(agentReadReply!.replyTo);

      const agentHist = yield* chats.history(sharedAgent, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      const agentHistReply = agentHist.messages.find((m) => m.messageId === replyToOld.messageId);
      assert.isDefined(agentHistReply);
      assert.isNull(agentHistReply!.replyTo);

      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "agent", agentId: growth.agentId },
      });
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId: group.chatId,
        agentId: growth.agentId,
        ownerOnly: false,
      });
      assert.isDefined(digest);
      assert.include(digest!, "NEW reply written for Sam");
      assert.notInclude(digest!, "Old owner-only line");
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "showEarlier never grants history earlier than the chooser's own floor (late-joining co-owner)",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, owner, orgId, tech, priya, sam, meera } = yield* seed;

      // Group starts shared with Owner + Priya (shared_from_seq = 1).
      const group = yield* groups.create([owner], {
        orgId,
        title: "Late co-owner",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      const early = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Before Meera joined",
        clientMessageId: "lc-1",
      });
      // Co-owner Meera joins late without showEarlier -> her joined_seq is early.seq + 1.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: meera.personId },
      });
      const afterMeera = yield* chats.send(owner, {
        chatId: group.chatId,
        body: "After Meera joined",
        clientMessageId: "lc-2",
      });
      assert.deepStrictEqual(
        (yield* chats.history(meera, {
          chatId: group.chatId,
          beforeSeq: 999,
          limit: 50,
        })).messages.map((m) => m.body),
        [afterMeera.body],
      );

      // Meera adds Sam with showEarlier: true -> Sam's floor is capped at Meera's joined_seq, NOT 1.
      yield* groups.addMember([meera], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: sam.personId },
        showEarlier: true,
      });
      const [samRow] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${group.chatId}
          AND person_id = ${sam.personId} AND left_at IS NULL`;
      assert.strictEqual(samRow!.joinedSeq, early.seq + 1);
      const samHist = yield* chats.history(sam, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        samHist.messages.map((m) => m.body),
        [afterMeera.body],
      );
    }).pipe(Effect.provide(layer));
  },
);

const failedStretchRequestTest = (via: "rejoin" | "demotion") => {
  const { layer } = makeHarness();
  return Effect.gen(function* () {
    const { sql, repo, chats, groups, people, owner, orgId, tech, priya, meera, activeMemberId } =
      yield* seed;
    const queue = yield* KinEventQueue.KinEventQueue;

    const group = yield* groups.create([owner], {
      orgId,
      title: `Probe retry ${via}`,
      agentIds: [tech.agentId],
      personIds: via === "rejoin" ? [priya.personId] : [priya.personId, meera.personId],
    });
    yield* chats.send(owner, {
      chatId: group.chatId,
      body: "Shared opener",
      clientMessageId: `f-1-${via}`,
    });
    yield* groups.removeMember([owner], {
      chatId: group.chatId,
      memberId: yield* activeMemberId(group.chatId, priya.personId),
    });
    assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));

    const asked = yield* chats.send(owner, {
      chatId: group.chatId,
      body: "OWNER-ONLY-STRETCH what is our runway after the bridge loan",
      clientMessageId: `f-2-${via}`,
    });

    // The owner-only turn that took the question failed (provider error), leaving the event failed
    // and a failure notice with Try again in the chat.
    const wakeupId = KinWakeupId.make(`wake-failed-stretch-${via}`);
    const eventId = KinEventId.make(`ev-failed-stretch-${via}`);
    const noticeId = systemNoticeId(group.chatId, KIN_REPLY_FAILURE_KIND, [
      tech.agentId,
      asked.messageId,
    ]);
    yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
      VALUES (${wakeupId}, ${orgId}, ${tech.agentId}, ${threadOf(tech.agentId)}, 'test-model', ${NOW}, 'failed',
        ${JSON.stringify([eventId])}, 'owner_only')`;
    yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id, why_wakeup_id, attempts)
      VALUES (${eventId}, ${orgId}, ${tech.agentId}, 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        orgId,
        agentId: tech.agentId,
        eventId,
        receivedAt: AT,
        dedupeKey: null,
        provenance: {
          _tag: "human",
          personId: owner.personId,
          memberId: yield* activeMemberId(group.chatId, owner.personId),
        },
        chatId: group.chatId,
        messageId: asked.messageId,
      })}, ${NOW}, ${NOW}, 'failed', ${wakeupId}, ${wakeupId}, 3)`;
    yield* repo.insertMessage({
      orgId,
      chatId: group.chatId,
      audience: "chat",
      messageId: noticeId,
      author: { _tag: "system" },
      kind: "system",
      body: "Tech lead couldn't reply just now.",
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: AT as never,
      editedAt: null,
    });
    yield* sql`UPDATE kin_messages SET source_wakeup_id = ${wakeupId}
      WHERE org_id = ${orgId} AND message_id = ${noticeId}`;

    // Switch: Priya re-joins (N1a) or Meera is demoted (N1b).
    if (via === "rejoin") {
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
    } else {
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: meera.personId,
        access: "member",
      });
    }
    assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));

    // (a) Switch expired the failed stretch event immediately.
    const [afterSwitch] = yield* sql<{ state: string }>`SELECT state FROM kin_events
      WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    assert.strictEqual(afterSwitch?.state, "expired");

    // Tapping Try again on the notice returns the standard plain retry-unavailable error.
    const retryErr = yield* chats
      .retryReply(owner, { chatId: group.chatId, noticeId, wakeupId })
      .pipe(Effect.flip);
    assert.include(retryErr, {
      reason: "invalid_state",
      message: "This reply can no longer be retried.",
    });

    // (b) Defense-in-depth: even if a failed stretch row slipped past (a), both
    //     retryFailedChatRequest and wake refuse it (and wake expires it).
    yield* sql`UPDATE kin_events SET state = 'failed'
      WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    assert.isFalse(
      yield* queue.retryFailedChatRequest({
        orgId,
        chatId: group.chatId,
        eventId,
        wakeupId,
      }),
    );
    const slippedRetryErr = yield* chats
      .retryReply(owner, { chatId: group.chatId, noticeId, wakeupId })
      .pipe(Effect.flip);
    assert.include(slippedRetryErr, {
      reason: "invalid_state",
      message: "This reply can no longer be retried.",
    });
    assert.strictEqual(yield* queue.wake(orgId, [eventId]), 0);
    const [afterWake] = yield* sql<{ state: string }>`SELECT state FROM kin_events
      WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    assert.strictEqual(afterWake?.state, "expired");
  }).pipe(Effect.provide(layer));
};

it.effect(
  "H1 (probe N1a): failed stretch request is expired on re-join and refused by retryReply/retryFailedChatRequest/wake",
  () => failedStretchRequestTest("rejoin"),
);

it.effect(
  "H1 (probe N1b): failed stretch request is expired on demotion and refused by retryReply/retryFailedChatRequest/wake",
  () => failedStretchRequestTest("demotion"),
);

it.effect("H1 control: ordinary Try again in a chat shared all along still succeeds", () => {
  const { layer } = makeHarness();
  return Effect.gen(function* () {
    const { sql, repo, chats, groups, owner, orgId, tech, priya, activeMemberId } = yield* seed;
    const group = yield* groups.create([owner], {
      orgId,
      title: "Always shared retry",
      agentIds: [tech.agentId],
      personIds: [priya.personId],
    });
    assert.isTrue(yield* chatShared(sql, { orgId, chatId: group.chatId }));
    const asked = yield* chats.send(owner, {
      chatId: group.chatId,
      body: "Shared question that failed once",
      clientMessageId: "shared-retry-1",
    });
    const wakeupId = KinWakeupId.make("wake-shared-retry");
    const eventId = KinEventId.make("ev-shared-retry");
    const noticeId = systemNoticeId(group.chatId, KIN_REPLY_FAILURE_KIND, [
      tech.agentId,
      asked.messageId,
    ]);
    yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids, audience)
        VALUES (${wakeupId}, ${orgId}, ${tech.agentId}, ${threadOf(tech.agentId)}, 'test-model', ${NOW}, 'failed',
          ${JSON.stringify([eventId])}, 'shared')`;
    yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id, why_wakeup_id, attempts)
        VALUES (${eventId}, ${orgId}, ${tech.agentId}, 'chat.message', 'P0', ${JSON.stringify({
          _tag: "chat.message",
          orgId,
          agentId: tech.agentId,
          eventId,
          receivedAt: AT,
          dedupeKey: null,
          provenance: {
            _tag: "human",
            personId: owner.personId,
            memberId: yield* activeMemberId(group.chatId, owner.personId),
          },
          chatId: group.chatId,
          messageId: asked.messageId,
        })}, ${NOW}, ${NOW}, 'failed', ${wakeupId}, ${wakeupId}, 3)`;
    yield* repo.insertMessage({
      orgId,
      chatId: group.chatId,
      audience: "chat",
      messageId: noticeId,
      author: { _tag: "system" },
      kind: "system",
      body: "Tech lead couldn't reply just now.",
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: AT as never,
      editedAt: null,
    });
    yield* sql`UPDATE kin_messages SET source_wakeup_id = ${wakeupId}
        WHERE org_id = ${orgId} AND message_id = ${noticeId}`;

    // Ordinary retry succeeds and requeues the event.
    yield* chats.retryReply(owner, { chatId: group.chatId, noticeId, wakeupId });
    const [row] = yield* sql<{ state: string }>`SELECT state FROM kin_events
        WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    assert.strictEqual(row?.state, "queued");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "H2: cancelled card tap from owner-only stretch settles without reopening or posting option words into shared chat",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, repo, chats, groups, owner, orgId, tech, priya, startWakeup, activeMemberId } =
        yield* seed;
      const delivery = yield* LeadDelivery.KinLeadDelivery;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Bridge choice",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      yield* chats.send(owner, {
        chatId: group.chatId,
        body: "Shared opener",
        clientMessageId: "h2-open",
      });
      yield* groups.removeMember([owner], {
        chatId: group.chatId,
        memberId: yield* activeMemberId(group.chatId, priya.personId),
      });
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: group.chatId }));

      // Owner-only stretch: agent posts a plain choice card, owner taps an option with sensitive text.
      const ownerTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-h2-card",
        chatId: group.chatId,
        messageId: (yield* chats.send(owner, {
          chatId: group.chatId,
          body: "Should we take the bridge?",
          clientMessageId: "h2-ask",
        })).messageId,
        authorPersonId: owner.personId,
        authorMemberId: yield* activeMemberId(group.chatId, owner.personId),
        audience: "owner_only",
      });
      const card = yield* chats.ask(
        {
          _tag: "agent",
          orgId,
          agentId: tech.agentId,
          ownerPersonId: owner.personId,
          threadId: threadOf(tech.agentId),
          wakeupId: ownerTurn.wakeupId,
        },
        {
          chatId: group.chatId,
          question: "Bridge financing decision",
          options: [
            { label: "Yes, accept the 12k bridge", kind: "yes" as const },
            { label: "No, decline", kind: "no" as const },
          ],
          clientMessageId: "h2-card",
        },
      );
      const yesOptionId = (card.state as { options: ReadonlyArray<{ optionId: string }> })
        .options[0]!.optionId;
      yield* chats.act(owner, {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "choose",
        value: yesOptionId,
        clientActionId: "h2-tap",
      });
      const tapped = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: card.widgetId }));
      assert.isNotNull(tapped.closedAt);

      const [tapMsg] = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
        FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${group.chatId}
          AND kind = 'widget_action' AND widget_id = ${card.widgetId}
        ORDER BY seq DESC LIMIT 1`;
      assert.isDefined(tapMsg);

      // Enqueue the widget.action event and track the pending card_tap delivery as wakeFactCard does.
      const tapEventId = KinEventId.make("ev-h2-card-tap");
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state)
        VALUES (${tapEventId}, ${orgId}, ${tech.agentId}, 'widget.action', 'P0', ${JSON.stringify({
          _tag: "widget.action",
          orgId,
          agentId: tech.agentId,
          eventId: tapEventId,
          receivedAt: AT,
          dedupeKey: null,
          provenance: {
            _tag: "human",
            personId: owner.personId,
            memberId: yield* activeMemberId(group.chatId, owner.personId),
          },
          chatId: group.chatId,
          messageId: tapMsg!.messageId,
          widgetId: card.widgetId,
          actionId: "choose",
        })}, ${NOW}, ${NOW}, 'queued')`;
      const tapDelivery: LeadDelivery.Delivery = {
        kind: "card_tap",
        orgId,
        eventId: tapEventId,
        agentId: tech.agentId,
        chatId: group.chatId,
        widget: {
          widgetId: card.widgetId,
          type: card.type,
          state: {
            personId: owner.personId,
            optionId: yesOptionId,
            revision: tapped.revision,
            label: "Yes, accept the 12k bridge",
            agentName: "Tech lead",
          },
        },
        fallbackBody: "",
        deadlineAt: NOW + 60_000,
      };
      yield* delivery.track(tapDelivery);

      // Switch: Priya re-joins before the tap turn runs.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });

      // Event expired and pending card_tap delivery settled in the switch's transaction.
      const [evRow] = yield* sql<{ state: string }>`SELECT state FROM kin_events
        WHERE org_id = ${orgId} AND event_id = ${tapEventId}`;
      assert.strictEqual(evRow?.state, "expired");
      const [delRow] = yield* sql<{ status: string }>`SELECT status FROM kin_lead_deliveries
        WHERE org_id = ${orgId} AND event_id = ${tapEventId}`;
      assert.strictEqual(delRow?.status, "delivered");

      // Owner received the private stopped-by-join notice in their private chat, never in the group.
      const ownerDirect = yield* chats.history(owner, {
        chatId: tech.directChatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.isTrue(
        ownerDirect.messages.some((m) => m.body.includes("Bridge choice")),
        "owner should be privately told about the cancelled card tap",
      );

      // Delivery sweep must neither reopen the card nor post the option's words into the shared group.
      yield* delivery.settle(orgId);
      const afterSweepWidget = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: card.widgetId }),
      );
      assert.isNotNull(afterSweepWidget.closedAt);
      const priyaHist = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.isEmpty(priyaHist.messages);

      // Race guard: even a direct fallback() call racing the switch posts nothing and does not reopen.
      yield* delivery.fallback({
        ...tapDelivery,
        eventId: KinEventId.make("ev-h2-card-tap-race"),
      });
      const afterRaceWidget = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: card.widgetId }),
      );
      assert.isNotNull(afterRaceWidget.closedAt);
      const priyaAfterRace = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.isEmpty(priyaAfterRace.messages);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "S3: demoting a co-owner removes their Team room row so it stays owner-only, and promoting back or promoting a new co-owner restores/adds it fenced",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, people, owner, orgId, tech, meera, sam, startWakeup, activeMemberId } =
        yield* seed;
      const team = yield* KinTeam.KinTeam;

      const room = yield* team.ensureRoom(orgId);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));
      assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, room.chatId));

      // Demote Meera -> her Team room row is marked left in the same transaction; room stays owner-only.
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: meera.personId,
        access: "member",
      });
      const [demotedRow] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNotNull(demotedRow?.leftAt);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));
      assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, room.chatId));

      // An agent turn in the Team room while Meera is a member is still owner_only.
      const awayLine = yield* chats.send(owner, {
        chatId: room.chatId,
        body: "Owner-only Team room note while Meera is member",
        clientMessageId: "team-away-1",
      });
      const teamTurn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-team-after-demote",
        chatId: room.chatId,
        messageId: awayLine.messageId,
        authorPersonId: owner.personId,
        authorMemberId: yield* activeMemberId(room.chatId, owner.personId),
        audience: "owner_only",
      });
      assert.strictEqual(yield* turnAudience(teamTurn), "owner_only");

      // Re-promote Meera -> her Team room row is restored, fenced past awayLine, and room stays owner-only.
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: meera.personId,
        access: "co_owner",
      });
      const [restoredRow] = yield* sql<{ leftAt: string | null; joinedSeq: number }>`
        SELECT left_at AS "leftAt", joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNull(restoredRow?.leftAt);
      assert.strictEqual(restoredRow?.joinedSeq, awayLine.seq + 1);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));

      const backLine = yield* chats.send(owner, {
        chatId: room.chatId,
        body: "Welcome back to Team room",
        clientMessageId: "team-back-1",
      });
      const meeraHist = yield* chats.history(meera, {
        chatId: room.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.deepStrictEqual(
        meeraHist.messages.map((m) => m.body),
        [backLine.body],
      );

      // Promote a brand-new co-owner (Sam) -> added to the existing Team room, fenced past earlier lines.
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: sam.personId,
        access: "co_owner",
      });
      const [samRow] = yield* sql<{ leftAt: string | null; joinedSeq: number }>`
        SELECT left_at AS "leftAt", joined_seq AS "joinedSeq"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
          AND person_id = ${sam.personId}`;
      assert.isNull(samRow?.leftAt);
      assert.strictEqual(samRow?.joinedSeq, backLine.seq + 1);

      // ensureRoom remains idempotent after demote/re-promote cycles (no member identity conflict).
      yield* team.ensureRoom(orgId);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "S3 (ensureRoom): drops active Team-room rows for members from pre-branch demotions without deleting history or touching other chats",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, owner, orgId, tech, meera } = yield* seed;
      const team = yield* KinTeam.KinTeam;

      const room = yield* team.ensureRoom(orgId);
      const otherGroup = yield* groups.create([owner], {
        orgId,
        title: "Regular group",
        agentIds: [tech.agentId],
        personIds: [meera.personId],
      });
      const earlier = yield* chats.send(meera, {
        chatId: room.chatId,
        body: "Meera's earlier Team room note",
        clientMessageId: "team-legacy-1",
      });

      // Simulate a co-owner demoted before this branch: access='member', Team row still left_at IS NULL.
      yield* sql`UPDATE kin_people SET access = 'member'
        WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
      assert.isTrue(yield* chatShared(sql, { orgId, chatId: room.chatId }));

      // ensureRoom ends Meera's active Team-room row so the room returns to owner-only.
      yield* team.ensureRoom(orgId);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));
      assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, room.chatId));
      const [teamRow] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNotNull(teamRow?.leftAt);

      // History in the Team room is preserved for the owner, and other chats are untouched.
      const ownerHist = yield* chats.history(owner, {
        chatId: room.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.include(
        ownerHist.messages.map((m) => m.body),
        earlier.body,
      );
      const [otherRow] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${otherGroup.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNull(otherRow?.leftAt);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "S3 (ensureRoom): drops active Team-room row when a removed co-owner is demoted while removed and brought back as a member",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, chats, groups, people, owner, orgId, tech, meera } = yield* seed;
      const team = yield* KinTeam.KinTeam;

      const room = yield* team.ensureRoom(orgId);
      const otherGroup = yield* groups.create([owner], {
        orgId,
        title: "Regular group B",
        agentIds: [tech.agentId],
        personIds: [meera.personId],
      });
      const earlier = yield* chats.send(owner, {
        chatId: room.chatId,
        body: "Owner Team room brief",
        clientMessageId: "team-back-brief",
      });

      // Remove Meera, demote her to member while removed, then bring her back via invite.
      yield* people.removeAccess(ownerSession, { orgId, personId: meera.personId });
      yield* people.setAccess(ownerSession, {
        orgId,
        personId: meera.personId,
        access: "member",
      });
      const invite = yield* people.createInvite(ownerSession, {
        orgId,
        displayName: "Meera",
        personId: meera.personId,
      });
      yield* people.accept({ secret: invite.secret });

      // ensureRoom ends her re-activated Team-room row without touching other chats or owner history.
      yield* team.ensureRoom(orgId);
      assert.isFalse(yield* chatShared(sql, { orgId, chatId: room.chatId }));
      assert.isTrue(yield* ownerOnlyChat({ orgId, agentId: tech.agentId }, room.chatId));
      const [teamRow] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${room.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNotNull(teamRow?.leftAt);
      const [otherRow] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
        FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${otherGroup.chatId}
          AND person_id = ${meera.personId}`;
      assert.isNull(otherRow?.leftAt);
      const ownerHist = yield* chats.history(owner, {
        chatId: room.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.include(
        ownerHist.messages.map((m) => m.body),
        earlier.body,
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "fromHistoryFloor drops a post-join tap on a pre-join choice card while keeping a post-join card's tap",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const { sql, repo, chats, groups, owner, priya, orgId, tech, activeMemberId } = yield* seed;

      const group = yield* groups.create([owner], {
        orgId,
        title: "Floor guard group",
        agentIds: [tech.agentId],
        personIds: [],
      });
      const ownerMemberId = yield* activeMemberId(group.chatId, owner.personId);
      const [leadMember] = yield* sql<{ memberId: KinMemberId }>`SELECT member_id AS "memberId"
        FROM kin_chat_members
        WHERE org_id = ${orgId} AND chat_id = ${group.chatId}
          AND principal_kind = 'agent' AND agent_id = ${tech.agentId} AND left_at IS NULL`;
      assert.isDefined(leadMember);

      // Card 1 posted BEFORE Priya joins (below the history floor).
      const preCardMsg = KinMessageId.make("msg-pre-join-list-card");
      const preCardId = KinWidgetId.make("choice:pre-join-list");
      const preAnchor = yield* repo.insertMessage({
        audience: "chat",
        orgId,
        chatId: group.chatId,
        messageId: preCardMsg,
        author: { _tag: "system" },
        kind: "text",
        body: "Pre-join list card.",
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: AT,
        editedAt: null,
        clientMessageId: null,
      });
      yield* repo.insertWidget({
        orgId,
        chatId: group.chatId,
        widgetId: preCardId,
        messageId: preCardMsg,
        type: "choice",
        widgetClass: "native",
        feed: null,
        source: null,
        audience: "chat",
        state: {
          question: "Create the list Private salaries?",
          detail: null,
          options: [
            { optionId: "option-1", label: "Create it", kind: "yes" },
            { optionId: "option-2", label: "Not now", kind: "no" },
          ],
          answer: {
            optionId: "option-1",
            personId: owner.personId,
            via: "tap",
            emoji: null,
            answeredAt: AT,
          },
          outcome: {
            title: "List created",
            text: "Created. It's in Lists → Secret private outcome 999.",
          },
        },
        awaiting: [],
        pinnedAt: null,
        updatedAt: AT,
        closedAt: AT,
      });

      // Priya joins, raising historyFloor above preAnchor.seq.
      yield* groups.addMember([owner], {
        chatId: group.chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      const [floorRow] = yield* sql<{ floor: number | null }>`SELECT
        ${historyFloor(sql, orgId, group.chatId)} AS floor`;
      const floor = floorRow?.floor;
      assert.isNumber(floor);
      assert.isBelow(preAnchor.seq, floor!);

      // Owner taps Card 1 AFTER Priya joined (tap.seq >= floor, but anchor.seq < floor).
      const preTapId = KinMessageId.make("tap-pre-join-list");
      const preTap = yield* repo.insertMessage({
        audience: "chat",
        orgId,
        chatId: group.chatId,
        messageId: preTapId,
        author: { _tag: "human", personId: owner.personId, memberId: ownerMemberId },
        kind: "widget_action",
        body: JSON.stringify({
          widgetId: preCardId,
          revision: 1,
          actionId: "choose",
          value: "option-1",
          text: 'Chose "Create it" on "Create the list Private salaries?"',
          handled: true,
        }),
        intent: null,
        mentions: [],
        replyTo: preCardMsg,
        widgetId: preCardId,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: AT,
        editedAt: null,
        clientMessageId: null,
      });
      yield* sql`INSERT INTO kin_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at, ran_message_id)
        VALUES (${orgId}, ${preCardId}, 'option-1', ${group.chatId}, ${JSON.stringify({ kind: "create_list" })}, ${NOW}, ${preTapId})`;
      assert.isAtLeast(preTap.seq, floor!);

      // Counterexample: Card 2 posted AFTER Priya joined (anchor.seq >= floor) and tapped after.
      const postCardMsg = KinMessageId.make("msg-post-join-list-card");
      const postCardId = KinWidgetId.make("choice:post-join-list");
      const postTapId = KinMessageId.make("tap-post-join-list");
      const postAnchor = yield* repo.insertMessage({
        audience: "chat",
        orgId,
        chatId: group.chatId,
        messageId: postCardMsg,
        author: { _tag: "system" },
        kind: "text",
        body: "Post-join list card.",
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: AT,
        editedAt: null,
        clientMessageId: null,
      });
      yield* repo.insertWidget({
        orgId,
        chatId: group.chatId,
        widgetId: postCardId,
        messageId: postCardMsg,
        type: "choice",
        widgetClass: "native",
        feed: null,
        source: null,
        audience: "chat",
        state: {
          question: "Create the list Shared trackers?",
          detail: null,
          options: [
            { optionId: "option-1", label: "Create it", kind: "yes" },
            { optionId: "option-2", label: "Not now", kind: "no" },
          ],
          answer: {
            optionId: "option-1",
            personId: owner.personId,
            via: "tap",
            emoji: null,
            answeredAt: AT,
          },
          outcome: {
            title: "List created",
            text: "Created. It's in Lists → Shared trackers.",
          },
        },
        awaiting: [],
        pinnedAt: null,
        updatedAt: AT,
        closedAt: AT,
      });
      const postTap = yield* repo.insertMessage({
        audience: "chat",
        orgId,
        chatId: group.chatId,
        messageId: postTapId,
        author: { _tag: "human", personId: owner.personId, memberId: ownerMemberId },
        kind: "widget_action",
        body: JSON.stringify({
          widgetId: postCardId,
          revision: 1,
          actionId: "choose",
          value: "option-1",
          text: 'Chose "Create it" on "Create the list Shared trackers?"',
          handled: true,
        }),
        intent: null,
        mentions: [],
        replyTo: postCardMsg,
        widgetId: postCardId,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: AT,
        editedAt: null,
        clientMessageId: null,
      });
      yield* sql`INSERT INTO kin_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at, ran_message_id)
        VALUES (${orgId}, ${postCardId}, 'option-1', ${group.chatId}, ${JSON.stringify({ kind: "create_list" })}, ${NOW}, ${postTapId})`;
      assert.isAtLeast(postAnchor.seq, floor!);
      assert.isAtLeast(postTap.seq, floor!);

      // Shared-turn history read (the exact read LeadPrompt.recentMessages runs): readableFrom
      // drops preTap and its widget before LeadPrompt sees them, while keeping postTap + widget.
      const sharedPage = yield* repo.history({
        orgId,
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
        viewerMemberId: leadMember!.memberId,
        fromHistoryFloor: true,
      });
      assert.notInclude(
        sharedPage.messages.map((m) => m.messageId),
        preTapId,
      );
      assert.notInclude(
        sharedPage.widgets.map((w) => w.widgetId),
        preCardId,
      );
      assert.include(
        sharedPage.messages.map((m) => m.messageId),
        postTapId,
      );
      assert.include(
        sharedPage.widgets.map((w) => w.widgetId),
        postCardId,
      );

      // Teammate's own history read enforces the same rule.
      const priyaPage = yield* chats.history(priya, {
        chatId: group.chatId,
        beforeSeq: 999,
        limit: 50,
      });
      assert.notInclude(
        priyaPage.messages.map((m) => m.messageId),
        preTapId,
      );
      assert.include(
        priyaPage.messages.map((m) => m.messageId),
        postTapId,
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "message search finds only what each person's chat read shows them, and hidden matches change nothing",
  () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const {
        sql,
        chats,
        groups,
        people,
        owner,
        orgId,
        tech,
        priya,
        sam,
        meera,
        startWakeup,
        activeMemberId,
      } = yield* seed;
      const find = (who: typeof priya | typeof owner, text: string) =>
        searchMessages([who], { orgId, text, messages: true });
      // How many chat reads a search makes and how many messages they ask for; `refuse` hides them all.
      const counted = (who: typeof priya | typeof owner, text: string, refuse = false) =>
        Effect.gen(function* () {
          const service = yield* KinChatService;
          let reads = 0;
          let read = 0;
          const hits = yield* find(who, text).pipe(
            Effect.provideService(KinChatService, {
              ...service,
              history: (identity, input, messageIds, options) => {
                reads++;
                read += messageIds?.length ?? 0;
                const page = service.history(identity, input, messageIds, options);
                return refuse
                  ? page.pipe(Effect.map((shown) => ({ ...shown, messages: [] })))
                  : page;
              },
            }),
          );
          return { hits, reads, read };
        });

      const launch = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      const far = `${"Opening words for the launch plan. ".repeat(8)}Zebra budget is ready. ${"Closing note that stays out. ".repeat(6)}HiddenTail`;
      const said = yield* chats.send(owner, {
        chatId: launch.chatId,
        body: far,
        clientMessageId: "search-own",
      });

      // Her own chat's message: named as her list names it, cut around the match.
      const mine = yield* find(priya, "zebra BUDGET");
      assert.deepStrictEqual(
        mine.map(({ excerpt: _, at: _at, ...hit }) => hit),
        [{ chatId: launch.chatId, messageId: said.messageId, chat: "Launch", author: "Owner" }],
      );
      const excerpt = mine[0]!.excerpt;
      assert.include(excerpt, "Zebra budget is ready.");
      assert.isAtMost(excerpt.length, 142);
      assert.isTrue(far.includes(excerpt.replace(/^…|…$/g, "")));
      assert.notInclude(JSON.stringify(mine), "HiddenTail");
      assert.isTrue((yield* find(owner, "zebra"))[0]?.mine);
      assert.deepStrictEqual(yield* find(priya, "z"), []);

      // A chat she is not in.
      const board = yield* groups.create([owner], {
        orgId,
        title: "Board",
        agentIds: [],
        personIds: [sam.personId],
      });
      yield* chats.send(owner, {
        chatId: board.chatId,
        body: "Zebra board numbers",
        clientMessageId: "search-board",
      });
      assert.lengthOf(yield* find(sam, "zebra board"), 1);

      // A chat she left, and its owner-only stretch once she is back.
      const left = yield* groups.create([owner], {
        orgId,
        title: "Left",
        agentIds: [tech.agentId],
        personIds: [priya.personId],
      });
      yield* chats.send(owner, {
        chatId: left.chatId,
        body: "Zebra before she left",
        clientMessageId: "search-left",
      });
      yield* groups.removeMember([owner], {
        chatId: left.chatId,
        memberId: yield* activeMemberId(left.chatId, priya.personId),
      });
      assert.deepStrictEqual(
        (yield* find(priya, "zebra")).map((hit) => hit.messageId),
        [said.messageId],
      );
      yield* chats.send(owner, {
        chatId: left.chatId,
        body: "Zebra owner-only margin",
        clientMessageId: "search-away",
      });
      yield* groups.addMember([owner], {
        chatId: left.chatId,
        principal: { _tag: "person", personId: priya.personId },
        showEarlier: true,
      });

      // A message taken back keeps its words stored; no one finds them, the owner included.
      const taken = yield* chats.send(owner, {
        chatId: launch.chatId,
        body: "Zebra withdrawn words",
        clientMessageId: "search-taken",
      });
      yield* sql`UPDATE kin_messages SET status = 'deleted',
          withdrawn_json = json_object('why', 'Wrong chat', 'at', ${AT})
        WHERE org_id = ${orgId} AND message_id = ${taken.messageId}`;

      // Both stay stored and match; the owner finds the one the chat shows them.
      const ownerSees = (yield* find(owner, "zebra")).map((hit) => hit.excerpt);
      assert.include(ownerSees, "Zebra owner-only margin");
      assert.notInclude(ownerSees, "Zebra withdrawn words");

      // Cards for the owner level name a client she is shown nothing of; card text is never searched.
      const asked = yield* chats.send(priya, {
        chatId: launch.chatId,
        body: "Any cards?",
        clientMessageId: "search-ask",
      });
      const turn = yield* startWakeup({
        agentId: tech.agentId,
        wakeupId: "wake-search-card",
        chatId: launch.chatId,
        messageId: asked.messageId,
        authorPersonId: priya.personId,
        authorMemberId: yield* activeMemberId(launch.chatId, priya.personId),
        audience: "shared",
      });
      for (let card = 0; card < 3; card++)
        yield* chats.postAsk(
          {
            _tag: "agent",
            orgId,
            agentId: tech.agentId,
            ownerPersonId: owner.personId,
            threadId: threadOf(tech.agentId),
            wakeupId: turn.wakeupId,
            hostPosted: true,
          },
          {
            chatId: launch.chatId,
            personId: owner.personId,
            clientMessageId: `search-owner-card-${card}`,
            forChat: true,
            state: {
              question: `Zebra Holdings retainer ${card}: approve?`,
              detail: null,
              addressedTo: { kind: "owner_level" },
              options: [
                { optionId: "option-1", label: "Yes", kind: "yes" },
                { optionId: "option-2", label: "No", kind: "no" },
              ],
              answer: null,
            },
          },
        );
      // The agent's words on each card's message: the reader the card is withheld from gets a notice instead.
      yield* sql`UPDATE kin_messages SET body = 'Zebra Holdings retainer: approve?'
        WHERE org_id = ${orgId} AND chat_id = ${launch.chatId} AND widget_id IS NOT NULL`;
      assert.deepStrictEqual((yield* counted(owner, "holdings")).reads, 0);
      assert.deepStrictEqual(yield* counted(priya, "holdings"), { hits: [], reads: 0, read: 0 });

      // Chats she can't open now are never read for her, though her member row may still be there.
      const team = yield* KinTeam.KinTeam;
      const room = yield* team.ensureRoom(orgId);
      yield* chats.send(meera, {
        chatId: room.chatId,
        body: "Quokka Team room note",
        clientMessageId: "search-team",
      });
      // Demoted with her Team-room row still active, as before `ensureRoom` next runs.
      yield* sql`UPDATE kin_people SET access = 'member'
        WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
      const shut = (title: string) =>
        Effect.gen(function* () {
          const chat = yield* groups.create([owner], {
            orgId,
            title,
            agentIds: [],
            personIds: [priya.personId],
          });
          yield* chats.send(owner, {
            chatId: chat.chatId,
            body: `Quokka ${title} note`,
            clientMessageId: `search-${title}`,
          });
          return chat.chatId;
        });
      // A task chat whose task she doesn't see, an invoice chat whose invoice she doesn't see, an archived chat.
      yield* sql`UPDATE kin_chats SET task_record_id = 'task-not-hers'
        WHERE org_id = ${orgId} AND chat_id = ${yield* shut("Task")}`;
      yield* sql`UPDATE kin_chats SET team_id = 'invoice:inv-not-hers'
        WHERE org_id = ${orgId} AND chat_id = ${yield* shut("Invoice")}`;
      yield* sql`UPDATE kin_chats SET archived_at = ${AT}
        WHERE org_id = ${orgId} AND chat_id = ${yield* shut("Archived")}`;
      assert.deepStrictEqual(yield* counted(meera, "quokka"), { hits: [], reads: 0, read: 0 });
      assert.deepStrictEqual(yield* counted(priya, "quokka"), { hits: [], reads: 0, read: 0 });
      // The words do match: the owner opens the Team room and the task chat.
      assert.sameMembers(
        (yield* find(owner, "quokka")).map((hit) => hit.chat),
        ["Team room", "Task"],
      );
      // A removed person: nothing, not even chats they were in.
      assert.lengthOf(yield* find(sam, "zebra board"), 1);
      yield* people.removeAccess(ownerSession, { orgId, personId: sam.personId });
      assert.deepStrictEqual(yield* counted(sam, "zebra board"), { hits: [], reads: 0, read: 0 });

      // Lower case finds a word at the start of a sentence, or in capitals, in other alphabets too.
      for (const [line, at] of [
        ["Привет команда", 0],
        ["ПРИВЕТ всем", 1],
        ["и снова привет", 2],
        ["Über den Plan", 3],
        ["ÜBER ALLES", 4],
        ["darüber über uns", 5],
      ] as const)
        yield* chats.send(owner, {
          chatId: launch.chatId,
          body: line,
          clientMessageId: `search-case-${at}`,
        });
      for (const typed of ["привет", "Привет", "ПРИВЕТ"])
        assert.lengthOf(yield* find(priya, typed), 3, typed);
      for (const typed of ["über", "Über", "ÜBER"])
        assert.lengthOf(yield* find(priya, typed), 3, typed);

      // Hidden matches take no slot: her answer is what it was.
      const after = yield* find(priya, "zebra");
      assert.deepStrictEqual(after, mine);
      assert.notInclude(JSON.stringify(after), "Holdings");
      assert.deepStrictEqual(yield* find(priya, "zebra board"), []);

      // Work is capped: 210 matches `history` refuses are read 200 at most, and the search still answers.
      for (let line = 0; line < 210; line++)
        yield* chats.send(owner, {
          chatId: launch.chatId,
          body: `Wombat line ${line}`,
          clientMessageId: `search-wombat-${line}`,
        });
      assert.deepStrictEqual(yield* counted(priya, "wombat", true), {
        hits: [],
        reads: 4,
        read: 200,
      });
      const shown = yield* counted(priya, "wombat");
      assert.lengthOf(shown.hits, 20);
      assert.strictEqual(shown.read, 50);
    }).pipe(Effect.provide(layer));
  },
);
