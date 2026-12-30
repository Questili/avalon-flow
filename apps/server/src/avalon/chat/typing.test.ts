import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatStreamEvent,
} from "@t3tools/contracts/avalonChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as Hub from "./AvalonChatHub.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Service from "./AvalonChatService.ts";
import * as Groups from "./AvalonGroups.ts";
import * as Identity from "./AvalonIdentity.ts";
import { environment } from "./TaskCard.testkit.ts";
import {
  makeTypingTracker,
  READS_BATCH_MS,
  TYPING_CHAT_MAX_PER_SEC,
  TYPING_CHAT_WINDOW_MS,
  TYPING_PERSON_INTERVAL_MS,
  TYPING_TTL_MS,
} from "./typing.ts";

const at = "1970-01-01T00:00:00.000Z";
const layer = Layer.mergeAll(Groups.layer, Service.layer).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(
    Identity.AvalonIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(Identity.AvalonIdentityConfig, {
          orgName: "Avalon",
          ownerHandle: "owner",
          ownerDisplayName: "Owner",
        }),
      ),
    ),
  ),
  Layer.provideMerge(Presence.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer())),
  Layer.provideMerge(environment),
);

it("rate-limits typing to 1 per 3 s per person and 2 per second per chat", () => {
  const tracker = makeTypingTracker();
  const orgId = AvalonOrgId.make("org-1");
  const chatId = AvalonChatId.make("chat-1");
  const m1 = AvalonMemberId.make("m-1");
  assert.isTrue(tracker.record({ orgId, chatId, memberId: m1, typing: true, now: 0 }));
  assert.isFalse(
    tracker.record({
      orgId,
      chatId,
      memberId: m1,
      typing: true,
      now: TYPING_PERSON_INTERVAL_MS - 1,
    }),
  );
  assert.isTrue(
    tracker.record({
      orgId,
      chatId,
      memberId: m1,
      typing: true,
      now: TYPING_PERSON_INTERVAL_MS,
    }),
  );
  // 10 distinct typists within one second -> at most 2 forwarded in that second.
  let forwarded = 0;
  for (let i = 0; i < 10; i++) {
    if (
      tracker.record({
        orgId,
        chatId,
        memberId: AvalonMemberId.make(`typist-${i}`),
        typing: true,
        now: 10_000 + i * 50,
      })
    ) {
      forwarded += 1;
    }
  }
  assert.strictEqual(forwarded, TYPING_CHAT_MAX_PER_SEC);
});

it("prunes chat entries once their active typists and rate-limit window clear", () => {
  const tracker = makeTypingTracker();
  const orgId = AvalonOrgId.make("org-1");
  const chatA = AvalonChatId.make("chat-a");
  const chatB = AvalonChatId.make("chat-b");
  const m1 = AvalonMemberId.make("m-1");

  assert.strictEqual(tracker.size(), 0);
  // Explicit clear: once the sliding window passes, chat A is removed.
  assert.isTrue(tracker.record({ orgId, chatId: chatA, memberId: m1, typing: true, now: 0 }));
  assert.isTrue(tracker.record({ orgId, chatId: chatA, memberId: m1, typing: false, now: 200 }));
  assert.strictEqual(tracker.size(), 1);
  assert.isFalse(
    tracker.record({
      orgId,
      chatId: chatB,
      memberId: m1,
      typing: false,
      now: 200 + TYPING_CHAT_WINDOW_MS,
    }),
  );
  assert.strictEqual(tracker.size(), 0);

  // Silent timeout (no typing: false): once TTL passes, chat A is swept by activity elsewhere.
  assert.isTrue(tracker.record({ orgId, chatId: chatA, memberId: m1, typing: true, now: 5_000 }));
  assert.strictEqual(tracker.size(), 1);
  assert.isTrue(
    tracker.record({
      orgId,
      chatId: chatB,
      memberId: m1,
      typing: true,
      now: 5_000 + TYPING_TTL_MS,
    }),
  );
  assert.strictEqual(tracker.size(), 1);
  assert.isFalse(
    tracker.record({
      orgId,
      chatId: chatA,
      memberId: m1,
      typing: false,
      now: 5_000 + TYPING_TTL_MS * 2,
    }),
  );
  assert.strictEqual(tracker.size(), 0);
});

it.effect(
  "wire bounds: 10 typists stay <= 2 events/s per viewer and never reach typist, chat list, or server hub; 10 readers batch into <= 1 reads event per 2 s",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const chats = yield* Service.AvalonChatService;
      const groups = yield* Groups.AvalonGroups;
      const identity = yield* Identity.AvalonIdentity;
      const hub = yield* Hub.AvalonChatHub;
      const { owner } = identity;
      const { orgId } = owner;

      const tech = AvalonAgentId.make("tech");
      yield* repo.insertAgent({
        orgId,
        agentId: tech,
        ownerPersonId: owner.personId,
        displayName: "Tech lead",
        role: "lead",
        createdAt: at,
      });
      yield* identity.registerAgentThread({
        orgId,
        agentId: tech,
        threadId: ThreadId.make("tech-thread"),
      });
      const direct = yield* chats.createDirect(owner, { orgId, agentId: tech });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
        VALUES (${tech}, ${orgId}, 'Tech lead', 'L1', 0, 'tech-thread', '[]', '[]', ${direct.chatId})`;

      const people: Array<Identity.PersonIdentity> = [];
      for (let i = 1; i <= 10; i++) {
        const personId = AvalonPersonId.make(`person-${i}`);
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES (${personId}, ${orgId}, ${`p${i}`}, ${`Person ${i}`}, ${at})`;
        people.push({ _tag: "person", orgId, personId });
      }
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Busy group",
        agentIds: [tech],
        personIds: people.map((p) => p.personId),
      });

      const sent = yield* chats.send(owner, {
        chatId,
        body: "Hello everyone",
        clientMessageId: "m-1",
      });

      // Open streams: owner watches chat stream, typist 1 watches chat stream, owner watches chat list,
      // and subscribeAll represents server consumers (ChatWake / push).
      const ownerEvents = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const p1Events = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const listEvents = yield* Queue.unbounded<unknown>();
      const hubAllEvents = yield* Queue.unbounded<Hub.AvalonChatHubEvent>();

      yield* chats.subscribe([owner], { chatId, acceptEvents: ["reads", "typing"] }).pipe(
        Stream.runForEach((e) => Queue.offer(ownerEvents, e)),
        Effect.forkScoped,
      );
      yield* chats.subscribe([people[0]!], { chatId, acceptEvents: ["reads", "typing"] }).pipe(
        Stream.runForEach((e) => Queue.offer(p1Events, e)),
        Effect.forkScoped,
      );
      yield* chats.subscribeChats([owner], {}).pipe(
        Stream.runForEach((e) => Queue.offer(listEvents, e)),
        Effect.forkScoped,
      );
      yield* (yield* hub.subscribeAll).pipe(
        Stream.runForEach((e) => Queue.offer(hubAllEvents, e)),
        Effect.forkScoped,
      );
      // Drain initial backlogs / snapshots.
      const firstBacklog = yield* Queue.take(ownerEvents);
      assert.strictEqual(firstBacklog._tag, "backlog");
      yield* Queue.take(p1Events);
      yield* Queue.take(listEvents);

      // 10 typists type within 500 ms -> owner receives <= 2 typing events; person-1 never sees own typing;
      // chat list and subscribeAll receive 0 typing events.
      for (const person of people) {
        yield* chats.typing([person], { chatId, typing: true });
        yield* TestClock.adjust(20);
      }
      yield* Effect.yieldNow;
      const ownerTyped = (yield* Queue.clear(ownerEvents)).filter((e) => e._tag === "typing");
      assert.isAtMost(ownerTyped.length, TYPING_CHAT_MAX_PER_SEC);
      assert.isAtLeast(ownerTyped.length, 1);
      // Wire size check: each typing event payload stays small (< 200 bytes JSON).
      for (const ev of ownerTyped) {
        assert.isBelow(Buffer.byteLength(JSON.stringify(ev), "utf8"), 200);
      }
      const p1Member = (yield* groups.members([owner], { chatId })).members.find(
        (m) => m.principal._tag === "person" && m.principal.personId === people[0]!.personId,
      )!;
      const p1Typed = (yield* Queue.clear(p1Events)).filter((e) => e._tag === "typing");
      assert.isFalse(p1Typed.some((e) => e._tag === "typing" && e.memberId === p1Member.memberId));
      assert.lengthOf(yield* Queue.clear(listEvents), 0);
      const allHub = yield* Queue.clear(hubAllEvents);
      assert.isFalse(allHub.some((e) => e.type === "typing.updated"));

      const drain = Effect.gen(function* () {
        const member = (yield* repo.listMembers({ orgId, chatId })).find(
          (m) => m.principal._tag === "person" && m.principal.personId === owner.personId,
        )!;
        yield* hub.publish({
          type: "read.updated",
          orgId,
          chatId,
          memberId: member.memberId,
          seq: sent.seq,
        });
        const marker = yield* Queue.take(ownerEvents);
        assert.strictEqual(marker._tag, "read");
      });
      // 10 readers mark the message read in a burst -> owner gets <= 1 batched `reads` event after 2 s.
      for (const person of people) {
        yield* chats.markRead([person], { chatId, seq: sent.seq });
      }
      yield* drain;
      // Before 2 seconds elapse, no `reads` batch has fired yet.
      assert.lengthOf(
        (yield* Queue.clear(ownerEvents)).filter((e) => e._tag === "reads" || e._tag === "read"),
        0,
      );
      yield* TestClock.adjust(READS_BATCH_MS);
      yield* Effect.yieldNow;
      const batched = (yield* Queue.clear(ownerEvents)).filter((e) => e._tag === "reads");
      assert.lengthOf(batched, 1);
      assert.strictEqual(batched[0]!._tag === "reads" ? batched[0]!.marks.length : 0, 10);

      // A second device reads, then marks unread in the same batch. Even zero reaches the room.
      const reader = [people[0]!];
      yield* chats.markUnread(reader, { chatId });
      yield* chats.markRead(reader, { chatId, seq: sent.seq });
      yield* chats.markUnread(reader, { chatId });
      yield* drain;
      yield* TestClock.adjust(READS_BATCH_MS);
      const updates = (yield* Queue.clear(ownerEvents)).filter((e) => e._tag === "reads");
      assert.deepStrictEqual(updates, [
        { _tag: "reads", marks: [{ memberId: p1Member.memberId, seq: 0 }] },
      ]);
      yield* chats.markRead(reader, { chatId, seq: sent.seq });

      // Opening a fresh stream with acceptEvents includes all 10 people's read marks (people only).
      const reopened = yield* chats
        .subscribe([owner], { chatId, acceptEvents: ["reads"] })
        .pipe(Stream.take(1), Stream.runCollect);
      const [secondBacklog] = reopened;
      assert.strictEqual(secondBacklog?._tag, "backlog");
      if (secondBacklog?._tag === "backlog") {
        // Owner's own read mark (seq 1 from send) + 10 teammates = 11 people, 0 agents.
        assert.lengthOf(secondBacklog.reads ?? [], 11);
      }
    }).pipe(Effect.provide(layer)),
);

const OLD_CLIENT_EVENT_TAGS = new Set([
  "backlog",
  "reset",
  "message",
  "widget",
  "member",
  "read",
  "draft",
  "presence",
  "reaction",
]);

it.effect(
  "old-shape subscriber without acceptEvents never receives reads or typing in a busy group and keeps its live stream",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const chats = yield* Service.AvalonChatService;
      const groups = yield* Groups.AvalonGroups;
      const identity = yield* Identity.AvalonIdentity;
      const { owner } = identity;
      const { orgId } = owner;

      const priyaId = AvalonPersonId.make("priya");
      const samId = AvalonPersonId.make("sam");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES (${priyaId}, ${orgId}, 'priya', 'Priya', ${at}),
               (${samId}, ${orgId}, 'sam', 'Sam', ${at})`;
      const priya: Identity.PersonIdentity = { _tag: "person", orgId, personId: priyaId };
      const sam: Identity.PersonIdentity = { _tag: "person", orgId, personId: samId };

      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Busy old-client group",
        agentIds: [],
        personIds: [priyaId, samId],
      });

      const first = yield* chats.send(owner, {
        chatId,
        body: "Opening message",
        clientMessageId: "old-1",
      });

      // Old-shape subscriber omits acceptEvents; partial-future subscriber opts into reads + an unknown tag.
      const oldEvents = yield* Queue.unbounded<AvalonChatStreamEvent>();
      const partialEvents = yield* Queue.unbounded<AvalonChatStreamEvent>();
      yield* chats.subscribe([priya], { chatId }).pipe(
        Stream.runForEach((e) => Queue.offer(oldEvents, e)),
        Effect.forkScoped,
      );
      yield* chats.subscribe([sam], { chatId, acceptEvents: ["reads", "future_event"] }).pipe(
        Stream.runForEach((e) => Queue.offer(partialEvents, e)),
        Effect.forkScoped,
      );

      const oldBacklog = yield* Queue.take(oldEvents);
      assert.strictEqual(oldBacklog._tag, "backlog");
      if (oldBacklog._tag === "backlog") {
        assert.isUndefined(oldBacklog.reads);
      }
      const partialBacklog = yield* Queue.take(partialEvents);
      assert.strictEqual(partialBacklog._tag, "backlog");
      if (partialBacklog._tag === "backlog") {
        assert.isAtLeast((partialBacklog.reads ?? []).length, 1);
      }

      // Busy group activity: others type, others mark read, 2 s batch window elapses,
      // then a new message arrives and the old subscriber marks its own read.
      yield* chats.typing([owner], { chatId, typing: true });
      yield* chats.typing([sam], { chatId, typing: true });
      yield* chats.markRead([sam], { chatId, seq: first.seq });
      yield* TestClock.adjust(READS_BATCH_MS);
      yield* Effect.yieldNow;
      const second = yield* chats.send(owner, {
        chatId,
        body: "Still live after reads and typing",
        clientMessageId: "old-2",
      });
      yield* chats.markRead([priya], { chatId, seq: second.seq });
      yield* Effect.yieldNow;

      const oldSeen = yield* Queue.clear(oldEvents);
      for (const event of oldSeen) {
        assert.isTrue(
          OLD_CLIENT_EVENT_TAGS.has(event._tag),
          `old client received unknown event tag: ${event._tag}`,
        );
      }
      assert.isTrue(
        oldSeen.some((e) => e._tag === "message" && e.message.messageId === second.messageId),
      );
      assert.isTrue(oldSeen.some((e) => e._tag === "read" && e.seq === second.seq));

      const partialSeen = yield* Queue.clear(partialEvents);
      assert.isFalse(partialSeen.some((e) => e._tag === "typing"));
      assert.isTrue(partialSeen.some((e) => e._tag === "message"));
    }).pipe(Effect.provide(layer)),
);
