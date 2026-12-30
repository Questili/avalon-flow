import { assert, it } from "@effect/vitest";
import {
  AVALON_COMPANY_CHAT_TEAM_ID,
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonMemberId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEventId,
  AvalonMemoryItemId,
  avalonReminderWidgetId,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ChatSharing from "../lead/ChatSharing.ts";
import * as ChatWake from "../lead/ChatWake.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import * as AvalonStop from "../lead/AvalonStop.ts";
import * as Reach from "../lead/Reach.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { buildAddedAgentGroupDigest, GROUP_DIGEST_MAX_BYTES } from "../lead/groupDigest.ts";
import { sessionAudience } from "../lead/sessionAudience.ts";
import { setInChat } from "../lead/tracked.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as Hub from "./AvalonChatHub.ts";
import { personCanReadMessage } from "../media/messageMedia.ts";
import { afterPersonLeft } from "./groupOwner.ts";
import { historyFloor } from "./sharing.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Service from "./AvalonChatService.ts";
import * as Groups from "./AvalonGroups.ts";
import * as Identity from "./AvalonIdentity.ts";
import { environment } from "./TaskCard.testkit.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
// After the chat service: the two import each other, and this order is the one that loads.
import { deferralOrigin } from "../triggers/deferralOrigin.ts";
import { deferralWidgetId, makeDeferralCards } from "../triggers/deferrals.ts";

const at = "1970-01-01T00:00:00.000Z";
// As the host builds it: a group's Stop and a closing group reach running turns through AvalonStop.
const host = Layer.mergeAll(Groups.layer, Service.layer).pipe(
  Layer.provideMerge(AvalonStop.layer),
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
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(environment),
);

const layer = host.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));
const onDisk = host.pipe(Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })));

const threadOf = (agentId: AvalonAgentId) => ThreadId.make(`${agentId}-thread`);

/** The owner, two of their leads with a direct chat each, and two teammates. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const chats = yield* Service.AvalonChatService;
  const groups = yield* Groups.AvalonGroups;
  const identity = yield* Identity.AvalonIdentity;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const hub = yield* Hub.AvalonChatHub;
  const { owner } = identity;
  const { orgId } = owner;
  const lead = Effect.fn("test.lead")(function* (id: string, name: string) {
    const agentId = AvalonAgentId.make(id);
    yield* repo.insertAgent({
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      displayName: name,
      role: "lead",
      createdAt: at,
    });
    yield* identity.registerAgentThread({ orgId, agentId, threadId: threadOf(agentId) });
    const direct = yield* chats.createDirect(owner, { orgId, agentId });
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, ${name}, 0, '{}', '[]', ${direct.chatId})`;
    return agentId;
  });
  const person = Effect.fn("test.person")(function* (id: string, name: string) {
    const personId = AvalonPersonId.make(id);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle: AvalonPersonId.make(id),
      displayName: AvalonPersonId.make(name),
      githubLogin: null,
      createdAt: at,
    });
    return { _tag: "person" as const, orgId, personId };
  });
  const tech = yield* lead("tech", "Tech lead");
  const growth = yield* lead("growth", "Growth lead");
  const priya = yield* person("priya", "Priya");
  const sam = yield* person("sam", "Sam");

  // The wake listener, with a way to wait until it has seen everything posted so far.
  const seen = yield* Queue.unbounded<string>();
  yield* Layer.build(
    ChatWake.layer.pipe(
      Layer.provide(
        Layer.succeed(Hub.AvalonChatHub, {
          ...hub,
          subscribeAll: hub.subscribeAll.pipe(
            Effect.map(
              Stream.tap((event) =>
                event.type === "message.posted"
                  ? Queue.offer(seen, event.message.messageId)
                  : Effect.void,
              ),
            ),
          ),
        }),
      ),
    ),
  );
  // The listener takes one event at a time, so a marker it has pulled means it finished with
  // every message before it. A system row wakes nobody.
  let markers = 0;
  const said = Effect.fn("test.said")(function* (message: AvalonMessage) {
    const marker = AvalonMessageId.make(`marker-${++markers}`);
    yield* hub.publish({
      type: "message.posted",
      orgId,
      message: { ...message, messageId: marker, author: { _tag: "system" }, kind: "system" },
    });
    while ((yield* Queue.take(seen)) !== marker);
    return message;
  });
  let sends = 0;
  const say = (
    who: Identity.PersonIdentity | Identity.AgentIdentity,
    chatId: AvalonChatId,
    body: string,
    replyTo?: AvalonMessageId,
  ) =>
    chats
      .send(who, {
        chatId,
        body,
        ...(replyTo ? { replyTo } : {}),
        clientMessageId: `send-${++sends}`,
        ...(who._tag === "agent" ? { intent: "answer" as const } : {}),
      })
      .pipe(Effect.flatMap(said));
  /** Events as the queue holds them: which lead, for which message, in which wake-up. */
  const events = sql<{
    agentId: string;
    messageId: string;
    state: string;
    wakeupId: string | null;
  }>`
    SELECT agent_id AS "agentId", json_extract(json, '$.messageId') AS "messageId", state,
      wakeup_id AS "wakeupId" FROM avalon_events ORDER BY queued_at, event_id`;
  let wakeups = 0;
  /** Claims everything queued for the lead, as its runner would, and returns its identity. */
  const wake = Effect.fn("test.wake")(function* (agentId: AvalonAgentId) {
    const wakeupId = AvalonWakeupId.make(`wakeup-${++wakeups}`);
    yield* TestClock.adjust(20_000);
    yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
    yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadOf(agentId)} WHERE wakeup_id = ${wakeupId}`;
    return {
      _tag: "agent" as const,
      orgId,
      agentId,
      ownerPersonId: owner.personId,
      threadId: threadOf(agentId),
      wakeupId,
    };
  });
  return {
    sql,
    repo,
    chats,
    groups,
    queue,
    owner,
    orgId,
    tech,
    growth,
    lead,
    priya,
    sam,
    say,
    said,
    events,
    wake,
  };
});

const reason = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error as { readonly reason?: string }).reason),
  );

it.effect(
  "whoever makes a group runs it; a teammate in someone else's reads and writes there",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, growth, priya, sam, say } = yield* seed;
      const input = {
        orgId,
        title: "Launch",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      };
      // A teammate makes one with agents they can message, and runs it: they add, rename, remove.
      const theirs = yield* groups.create([priya], {
        orgId,
        title: "Invented crew",
        agentIds: [tech],
        personIds: [sam.personId],
      });
      assert.include(theirs, { kind: "team_group", leadAgentId: tech });
      const crew = yield* groups.members([priya], { chatId: theirs.chatId });
      assert.deepStrictEqual(
        crew.members.map((one) => [one.displayName, one.role]),
        [
          ["Priya", "owner"],
          ["Tech lead", "member"],
          ["Sam", "member"],
        ],
      );
      yield* groups.rename([priya], { chatId: theirs.chatId, title: "Invented crew two" });
      // Only agents they may message: one the owner kept from them can't be added.
      const kept = (restricted: boolean) =>
        Reach.setLimit({
          orgId,
          by: owner.personId,
          a: Reach.person(priya.personId),
          b: Reach.agent(growth),
          restricted,
        });
      yield* kept(true);
      const addGrowth = groups.addMember([priya], {
        chatId: theirs.chatId,
        principal: { _tag: "agent", agentId: growth },
      });
      assert.deepInclude(yield* Effect.flip(addGrowth), {
        reason: "not_allowed",
        message: "You can't message that agent here, so you can't add it to a group.",
      });
      assert.strictEqual(
        yield* reason(groups.create([priya], { ...input, agentIds: [growth], personIds: [] })),
        "not_allowed",
      );
      yield* kept(false);
      // Nor a person the owner kept them from: no group joins a pair that can't message each other.
      const apart = (restricted: boolean) =>
        Reach.setLimit({
          orgId,
          by: owner.personId,
          a: Reach.person(priya.personId),
          b: Reach.person(sam.personId),
          restricted,
        });
      yield* apart(true);
      assert.deepInclude(
        yield* Effect.flip(
          groups.create([priya], { ...input, agentIds: [tech], personIds: [sam.personId] }),
        ),
        {
          reason: "not_allowed",
          message: "You can't message that person here, so you can't add them to a group.",
        },
      );
      yield* apart(false);
      yield* addGrowth;
      // Sam is in it but doesn't run it; the owner, not in it, doesn't see it.
      assert.strictEqual(
        yield* reason(groups.rename([sam], { chatId: theirs.chatId, title: "Sam's" })),
        "not_allowed",
      );
      assert.strictEqual(
        yield* reason(groups.members([owner], { chatId: theirs.chatId })),
        "not_found",
      );
      yield* groups.remove([priya], { chatId: theirs.chatId });
      assert.strictEqual(
        yield* reason(
          groups.create([owner], { ...input, agentIds: [AvalonAgentId.make("nobody")] }),
        ),
        "not_found",
      );
      assert.strictEqual(
        yield* reason(groups.create([owner], { ...input, agentIds: [], personIds: [] })),
        "invalid_state",
      );
      const chat = yield* groups.create([owner], input);
      assert.include(chat, { kind: "team_group", title: "Launch", leadAgentId: tech });
      const { chatId } = chat;
      const view = yield* groups.members([priya], { chatId });
      assert.deepStrictEqual(
        view.members.map((member) => [member.displayName, member.role]),
        [
          ["Owner", "owner"],
          ["Growth lead", "member"],
          ["Tech lead", "member"],
          ["Priya", "member"],
        ],
      );
      const member = (name: string) =>
        view.members.find((candidate) => candidate.displayName === name)!.memberId;
      // Priya is in it: she reads and writes. Sam is not: for him it does not exist.
      yield* say(priya, chatId, "Morning all");
      assert.lengthOf(
        (yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 })).messages,
        1,
      );
      assert.strictEqual(yield* reason(groups.members([sam], { chatId })), "not_found");
      assert.strictEqual(yield* reason(say(sam, chatId, "Hello?")), "not_found");
      // In the owner's group, every change is the owner's: a teammate in it reads and writes.
      const changes = (who: Identity.PersonIdentity) => [
        groups.addMember([who], { chatId, principal: { _tag: "person", personId: sam.personId } }),
        groups.removeMember([who], { chatId, memberId: member("Growth lead") }),
        groups.setLead([who], { chatId, agentId: growth }),
        groups.rename([who], { chatId, title: "Mine now" }),
        groups.remove([who], { chatId }),
      ];
      for (const change of changes(priya)) assert.strictEqual(yield* reason(change), "not_allowed");
      for (const change of changes(sam)) assert.strictEqual(yield* reason(change), "not_found");
      assert.include((yield* groups.members([owner], { chatId })).chat, {
        title: "Launch",
        leadAgentId: tech,
      });
      // A direct chat never takes a third: the owner makes a group instead.
      const direct = yield* chats.createDirect(owner, { orgId, agentId: tech });
      assert.strictEqual(
        yield* reason(
          groups.addMember([owner], {
            chatId: direct.chatId,
            principal: { _tag: "agent", agentId: growth },
          }),
        ),
        "not_allowed",
      );
      // The list row stays small: the viewer's own member, and who wrote the last line.
      const list = Option.getOrThrow(yield* Stream.runHead(chats.subscribeChats([owner], {})));
      if (list._tag !== "snapshot") return assert.fail("Expected a snapshot");
      const row = list.chats.find((candidate) => candidate.chatId === chatId)!;
      assert.lengthOf(row.members, 1);
      assert.strictEqual(row.lastAuthorName, "Priya");
    }).pipe(Effect.provide(layer)),
);

it.effect("a group holds any number of people, past the 50 it once refused", () =>
  Effect.gen(function* () {
    const { groups, owner, orgId, tech, repo } = yield* seed;
    const people = Array.from({ length: 60 }, (_, at) => AvalonPersonId.make(`invented-${at}`));
    for (const personId of [...people, AvalonPersonId.make("invented-late")])
      yield* repo.insertPerson({
        orgId,
        personId,
        handle: personId,
        displayName: personId,
        githubLogin: null,
        createdAt: at,
      });
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Everyone",
      agentIds: [tech],
      personIds: people,
    });
    yield* groups.addMember([owner], {
      chatId,
      principal: { _tag: "person", personId: AvalonPersonId.make("invented-late") },
    });
    // The owner, the lead, the 60 and one more.
    assert.lengthOf((yield* groups.members([owner], { chatId })).members, 63);
  }).pipe(Effect.provide(layer)),
);

it.effect("anyone messages a teammate in one chat only the two of them read, with no agent", () =>
  Effect.gen(function* () {
    const { groups, chats, owner, orgId, priya, sam, say } = yield* seed;
    const chat = yield* groups.withPerson([priya], { orgId, personId: sam.personId });
    assert.include(chat, { kind: "team_group", leadAgentId: null });
    // Asked again, from either side, it is the same chat.
    assert.strictEqual(
      (yield* groups.withPerson([sam], { orgId, personId: priya.personId })).chatId,
      chat.chatId,
    );
    const { chatId } = chat;
    yield* say(priya, chatId, "Invented hello");
    assert.lengthOf(
      (yield* chats.history([sam], { chatId, beforeSeq: 100, limit: 50 })).messages,
      1,
    );
    // Nobody else reads it, not even the owner, and nobody adds to it or renames it.
    assert.strictEqual(yield* reason(groups.members([owner], { chatId })), "not_found");
    assert.strictEqual(
      yield* reason(chats.history([owner], { chatId, beforeSeq: 100, limit: 50 })),
      "not_found",
    );
    for (const who of [priya, owner])
      assert.include(
        ["not_allowed", "not_found"],
        yield* reason(
          groups.addMember([who], {
            chatId,
            principal: { _tag: "person", personId: owner.personId },
          }),
        ),
      );
    assert.strictEqual(
      yield* reason(groups.rename([priya], { chatId, title: "Ours" })),
      "not_allowed",
    );
    // Not with yourself, and not with someone who isn't on the team.
    assert.strictEqual(
      yield* reason(groups.withPerson([priya], { orgId, personId: priya.personId })),
      "invalid_state",
    );
    assert.strictEqual(
      yield* reason(groups.withPerson([priya], { orgId, personId: AvalonPersonId.make("nobody") })),
      "not_found",
    );
    // A pair the owner restricted opens it from neither side, until it is lifted.
    const limit = (restricted: boolean) =>
      Reach.setLimit({
        orgId,
        by: owner.personId,
        a: Reach.person(priya.personId),
        b: Reach.person(sam.personId),
        restricted,
      });
    yield* limit(true);
    assert.deepInclude(
      yield* Effect.flip(groups.withPerson([sam], { orgId, personId: priya.personId })),
      { reason: "not_allowed", message: "You and Priya can't message each other here." },
    );
    yield* limit(false);
    assert.strictEqual(
      (yield* groups.withPerson([priya], { orgId, personId: sam.personId })).chatId,
      chatId,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a group message wakes the leads it names, else the group's lead, and a lead's message wakes nobody",
  () =>
    Effect.gen(function* () {
      const { groups, chats, queue, owner, orgId, tech, growth, priya, say, events, wake, sql } =
        yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      const woken = (message: AvalonMessage) =>
        events.pipe(
          Effect.map((rows) =>
            rows.filter((row) => row.messageId === message.messageId).map((row) => row.agentId),
          ),
        );
      assert.deepStrictEqual(yield* woken(yield* say(owner, chatId, "Where are we?")), ["tech"]);
      assert.deepStrictEqual(yield* woken(yield* say(owner, chatId, "@Growth lead Numbers?")), [
        "growth",
      ]);
      const both = yield* say(owner, chatId, "@Tech lead @Growth lead Both of you: ready?");
      assert.deepStrictEqual((yield* woken(both)).toSorted(), ["growth", "tech"]);

      // Each lead answers once. Tech names Growth in its reply; that wakes nobody.
      const techTurn = yield* wake(tech);
      const growthTurn = yield* wake(growth);
      const before = (yield* events).length;
      const reply = yield* say(techTurn, chatId, "Ready. @Growth lead?");
      assert.deepStrictEqual(yield* woken(reply), []);
      yield* say(growthTurn, chatId, "Ready too. @Tech lead, anything else?");
      assert.lengthOf(yield* events, before);
      // Tech can finish its running answer even after Growth spoke, and once Tech's wake-up ends
      // without a new person message, a new wake-up has no grant (so agents never trade messages).
      assert.include(yield* say(techTurn, chatId, "One more detail on my side."), {
        status: "posted",
      });
      yield* queue.finish({ orgId, wakeupId: techTurn.wakeupId, status: "completed" });
      const { wakeupId: _done, ...idleTech } = techTurn;
      assert.strictEqual(
        yield* reason(
          chats.send(idleTech, {
            chatId,
            body: "Unprompted reply.",
            intent: "evidence",
            clientMessageId: "again",
          }),
        ),
        "not_allowed",
      );
      // Asked by name, then the chat moves on before it answers: Growth keeps its one reply.
      yield* queue.finish({ orgId, wakeupId: growthTurn.wakeupId, status: "completed" });
      yield* say(owner, chatId, "@Growth lead, the numbers please");
      yield* say(priya, chatId, "Thanks, Tech lead");
      const late = yield* wake(growth);
      const signups = yield* say(late, chatId, "Signups are up 4%. I can break them down.");
      assert.include(signups, { status: "posted" });
      // In a group, the owner's and a teammate's reactions are feedback and wake nobody.
      yield* chats.react(owner, { messageId: signups.messageId, emoji: "👍", on: true });
      yield* chats.react(priya, { messageId: signups.messageId, emoji: "👍", on: true });
      // Nor does changing one, or taking it back.
      yield* chats.react(owner, { messageId: signups.messageId, emoji: "👎", on: true });
      yield* chats.react(owner, { messageId: signups.messageId, emoji: "👎", on: false });
      yield* chats.react(priya, { messageId: signups.messageId, emoji: "👍", on: false });
      assert.deepStrictEqual(
        yield* sql`SELECT 1 FROM avalon_reactions WHERE woke_at IS NOT NULL ORDER BY 1`,
        [],
      );
      assert.deepStrictEqual(yield* sql`SELECT 1 FROM avalon_reaction_wakes ORDER BY 1`, []);
      // The owner picks who answers by default, and the next unnamed message goes there.
      assert.include(yield* groups.setLead([owner], { chatId, agentId: growth }), {
        leadAgentId: growth,
      });
      assert.deepStrictEqual(yield* woken(yield* say(priya, chatId, "Thanks both")), ["growth"]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "two named agents post interleaved multi-message answers even when a later person writes, and Stop all ends running and queued agents",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, growth, priya, say, wake, events, sql } =
        yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const presence = yield* Presence.AvalonPresence;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Sample group",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      const asked = yield* say(priya, chatId, "@Tech lead @Growth lead Can you check this?");
      const [slow, fast] = yield* Effect.all([wake(tech), wake(growth)], { concurrency: 2 });
      assert.sameDeepMembers(
        (yield* events).map((event) => [event.messageId, event.wakeupId]),
        [
          [asked.messageId, slow.wakeupId],
          [asked.messageId, fast.wakeupId],
        ],
      );
      // Both agents interleave 3 messages each, with a later person message mid-answer: all 6 land.
      yield* say(slow, chatId, "Tech 1");
      yield* say(fast, chatId, "Growth 1");
      const mid = yield* say(owner, chatId, "@Tech lead Quick follow-up while you work");
      yield* say(slow, chatId, "Tech 2");
      yield* say(fast, chatId, "Growth 2");
      yield* say(slow, chatId, "Tech 3");
      yield* say(fast, chatId, "Growth 3");
      const page = yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(
        page.messages.map((message) => [message.seq, message.body]),
        [
          [1, asked.body],
          [2, "Tech 1"],
          [3, "Growth 1"],
          [4, mid.body],
          [5, "Tech 2"],
          [6, "Growth 2"],
          [7, "Tech 3"],
          [8, "Growth 3"],
        ],
      );

      // Stop all stops a running agent AND cancels a second agent still queued behind other work.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId} AND state = 'queued'`;
      const interruptedWakeups: Array<AvalonWakeupId> = [];
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        interrupt: (_orgId, wakeupId) =>
          Effect.sync(() => {
            interruptedWakeups.push(wakeupId);
            return "requested" as const;
          }),
      });
      const asked2 = yield* say(priya, chatId, "@Tech lead @Growth lead Check the rollout");
      // Only Tech lead claims & runs; Growth lead stays queued.
      const runningTech = yield* wake(tech);
      yield* presence.queued(orgId, chatId, growth, "Finishing something else", 10);
      const result = yield* stop.stopAll([owner], { chatId, messageId: asked2.messageId });
      assert.deepStrictEqual(result, { interrupted: 1, cancelled: 1 });
      assert.deepStrictEqual(interruptedWakeups, [runningTech.wakeupId]);
      const growthEvents = yield* sql<{ state: string }>`SELECT state FROM avalon_events
        WHERE org_id = ${orgId} AND agent_id = ${growth}
          AND json_extract(json, '$.messageId') = ${asked2.messageId}`;
      assert.deepStrictEqual(growthEvents, [{ state: "expired" }]);
      assert.isFalse(presence.lines(orgId, chatId).some((line) => line.agentId === growth));
    }).pipe(Effect.provide(layer)),
);

it.effect("all seven named agents are queued and all seven can post their answers", () =>
  Effect.gen(function* () {
    const { groups, owner, orgId, tech, growth, lead, say, wake, events } = yield* seed;
    const others = yield* Effect.forEach([3, 4, 5, 6, 7], (n) =>
      lead("sample-" + n, "Sample " + n),
    );
    const agentIds = [tech, growth, ...others];
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Sample group",
      agentIds,
      personIds: [],
    });
    const { members } = yield* groups.members([owner], { chatId });
    const names = members.filter((member) => member.principal._tag === "agent");
    const asked = yield* say(
      owner,
      chatId,
      names.map((member) => "@" + member.displayName).join(" "),
    );
    assert.sameDeepMembers(
      (yield* events).map((event) => [event.messageId, event.agentId]),
      agentIds.map((agentId) => [asked.messageId, agentId]),
    );
    for (const agentId of agentIds) {
      const reply = yield* say(yield* wake(agentId), chatId, "An answer from " + agentId);
      assert.strictEqual(reply.status, "posted");
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("an agent turn in a group has no per-turn post count or character cap", () =>
  Effect.gen(function* () {
    const { groups, queue, owner, orgId, tech, say, wake } = yield* seed;
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Sample group",
      agentIds: [tech],
      personIds: [],
    });
    yield* say(owner, chatId, "Give me a detailed answer");
    const turn = yield* wake(tech);
    for (let i = 1; i <= 10; i++) {
      const posted = yield* say(turn, chatId, "Part " + i);
      assert.strictEqual(posted.status, "posted");
    }
    yield* queue.finish({ orgId, wakeupId: turn.wakeupId, status: "completed" });
    const { chatId: charChatId } = yield* groups.create([owner], {
      orgId,
      title: "No char cap group",
      agentIds: [tech],
      personIds: [],
    });
    yield* say(owner, charChatId, "Long answer please");
    const turn2 = yield* wake(tech);
    for (let i = 1; i <= 4; i++) {
      const posted = yield* say(turn2, charChatId, "x".repeat(10_000));
      assert.strictEqual(posted.status, "posted");
    }
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "queues named agents inside the send transaction even without the listener, deduplicates retries, and supports no-answerer groups",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const chats = yield* Service.AvalonChatService;
      const groups = yield* Groups.AvalonGroups;
      const identity = yield* Identity.AvalonIdentity;
      const { owner } = identity;
      const { orgId } = owner;
      const addLead = (id: string, name: string) =>
        Effect.gen(function* () {
          const agentId = AvalonAgentId.make(id);
          yield* repo.insertAgent({
            orgId,
            agentId,
            ownerPersonId: owner.personId,
            displayName: name,
            role: "lead",
            createdAt: at,
          });
          const direct = yield* chats.createDirect(owner, { orgId, agentId });
          yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${agentId}, ${orgId}, ${name}, 0, '{}', '[]', ${direct.chatId})`;
          return agentId;
        });
      const tech = yield* addLead("tech", "Tech lead");
      const growth = yield* addLead("growth", "Growth lead");
      // ChatWake listener is NOT started here: queueing must commit with the message itself.
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Direct queue group",
        agentIds: [tech, growth],
        personIds: [],
      });
      // Set growth (joined second) as the group's answerer: unnamed message & liveLead both pick growth.
      yield* groups.setLead([owner], { chatId, agentId: growth });
      const picked = yield* liveLead(sql, orgId, { chatId, prefer: CHIEF_OF_STAFF_DOMAIN });
      assert.strictEqual(picked?.agentId, growth);
      const unnamed = yield* chats.send(owner, {
        chatId,
        body: "Plain message",
        clientMessageId: "tx-unnamed",
      });
      // Exact retry with the same clientMessageId makes no second event.
      yield* chats.send(owner, {
        chatId,
        body: "Plain message",
        clientMessageId: "tx-unnamed",
      });
      const named = yield* chats.send(owner, {
        chatId,
        body: "@Tech lead @Growth lead Both check",
        clientMessageId: "tx-named",
      });
      const queued = yield* sql<{ agentId: string; messageId: string }>`
      SELECT agent_id AS "agentId", json_extract(json, '$.messageId') AS "messageId"
      FROM avalon_events WHERE org_id = ${orgId} ORDER BY queued_at, event_id`;
      assert.sameDeepMembers(
        [...queued],
        [
          { agentId: "growth", messageId: unnamed.messageId },
          { agentId: "tech", messageId: named.messageId },
          { agentId: "growth", messageId: named.messageId },
        ],
      );
      // Group with defaultAnswerer off (e.g. a task Discuss group): unnamed wakes nobody, @name wakes only that agent.
      const discuss = yield* groups.create([owner], {
        orgId,
        title: "Discuss task",
        agentIds: [tech, growth],
        personIds: [],
        leadAgentId: null,
      });
      assert.strictEqual(discuss.leadAgentId, null);
      assert.strictEqual(discuss.defaultAnswerer, false);
      const silent = yield* chats.send(owner, {
        chatId: discuss.chatId,
        body: "Just people talking",
        clientMessageId: "discuss-1",
      });
      const called = yield* chats.send(owner, {
        chatId: discuss.chatId,
        body: "@Growth lead weigh in",
        clientMessageId: "discuss-2",
      });
      const discussEvents = yield* sql<{ agentId: string; messageId: string }>`
      SELECT agent_id AS "agentId", json_extract(json, '$.messageId') AS "messageId"
      FROM avalon_events WHERE org_id = ${orgId} AND json_extract(json, '$.chatId') = ${discuss.chatId}`;
      assert.deepStrictEqual(discussEvents, [{ agentId: "growth", messageId: called.messageId }]);
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${discuss.chatId} AND author_kind = 'system'`,
        [],
      );
      assert.isDefined(silent.messageId);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "server parses @mentions from text, longest first, for agents and people, ignoring client mentions",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, growth, lead, priya, say, said, events } =
        yield* seed;
      const growthShort = yield* lead("growth-short", "Growth");
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Sample group",
        agentIds: [tech, growth, growthShort],
        personIds: [priya.personId],
      });
      const { members } = yield* groups.members([owner], { chatId });
      const memberId = (name: string) => members.find((m) => m.displayName === name)!.memberId;
      // A client passing extra mentions cannot name an agent that isn't in the text.
      const spoofed = yield* chats
        .send(owner, {
          chatId,
          body: "Hello everyone",
          clientMessageId: "spoof-mentions",
          ...({ mentions: [memberId("Growth lead")] } as Record<string, unknown>),
        })
        .pipe(Effect.flatMap(said));
      assert.deepStrictEqual(spoofed.mentions, []);
      assert.deepStrictEqual(
        (yield* events)
          .filter((event) => event.messageId === spoofed.messageId)
          .map((event) => event.agentId),
        ["tech"],
      );
      const human = yield* say(owner, chatId, "@Priya can you check the proof?");
      assert.deepStrictEqual(human.mentions, [memberId("Priya")]);
      assert.isFalse((yield* events).some((event) => event.messageId === human.messageId));
      // Longest name wins: @Growth lead never also names Growth.
      const longest = yield* say(owner, chatId, "@Growth lead and @Priya please review");
      assert.deepStrictEqual(longest.mentions, [memberId("Growth lead"), memberId("Priya")]);
      assert.deepStrictEqual(
        (yield* events)
          .filter((event) => event.messageId === longest.messageId)
          .map((event) => event.agentId),
        ["growth"],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "adding an agent keeps other agents' session audience intact, sets its start at join, and builds a bounded catch-up digest",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, growth, priya, say, wake, sql } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch crew",
        agentIds: [tech],
        personIds: [],
      });
      // Owner-only pre-share message stays hidden from shared digest and added members.
      yield* say(owner, chatId, "Owner-only pre-share note");
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      const sharedMsg = yield* say(priya, chatId, "We are targeting Friday for launch.");
      const before = yield* sessionAudience(orgId, chatId);
      assert.isNotNull(before);

      const added = yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "agent", agentId: growth },
      });
      // Audience counts people only: adding an agent does not invalidate existing sessions.
      assert.strictEqual(yield* sessionAudience(orgId, chatId), before);
      const [row] = yield* sql<{ joinedSeq: number }>`SELECT joined_seq AS "joinedSeq"
        FROM avalon_chat_members WHERE org_id = ${orgId} AND member_id = ${added.memberId}`;
      assert.strictEqual(row?.joinedSeq, sharedMsg.seq + 1);
      // Agent's chat reads start at its join (does not see pre-join messages via avalon_chat_read).
      const afterMsg = yield* say(priya, chatId, "@Growth lead Welcome aboard!");
      const growthTurn = yield* wake(growth);
      const readByGrowth = yield* chats.read(growthTurn, { chatId });
      assert.deepStrictEqual(
        readByGrowth.map((m) => m.seq),
        [afterMsg.seq],
      );
      // Plain catch-up digest is bounded under 2 KB, includes shared messages, and hides pre-share owner-only text.
      const digest = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId,
        agentId: growth,
        ownerOnly: false,
      });
      assert.isDefined(digest);
      assert.isAtMost(Buffer.byteLength(digest!, "utf8"), GROUP_DIGEST_MAX_BYTES);
      assert.include(digest!, "Launch crew");
      assert.include(digest!, "We are targeting Friday for launch.");
      assert.notInclude(digest!, "Owner-only pre-share note");

      // Once the added agent posts in the group, the catch-up digest stops being injected.
      yield* say(growthTurn, chatId, "Glad to join, reviewing Friday launch notes.");
      const afterPost = yield* buildAddedAgentGroupDigest({
        orgId,
        chatId,
        agentId: growth,
        ownerOnly: false,
      });
      assert.isUndefined(afterPost);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "adding a person with showEarlier reads from shared_from_seq, hides pre-share owner-only text, and requeues running turns without dropping messages",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, priya, sam, say, wake, sql } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Product group",
        agentIds: [tech],
        personIds: [],
      });
      yield* say(owner, chatId, "Owner-only secret before sharing");
      // First teammate joins (group becomes shared at secret.seq + 1).
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
        showEarlier: true,
      });
      // Group was not yet shared when Priya joined, so the join guard still hides secret.
      const priyaHistory = yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(priyaHistory.messages, []);

      // Shared messages while Priya is in the group; Tech starts working on Priya's question.
      const shared1 = yield* say(owner, chatId, "Kickoff notes for everyone");
      const inFlight = yield* say(priya, chatId, "Can we ship tomorrow?");
      const runningTech = yield* wake(tech);

      // Sam joins with showEarlier: true -> reads from shared_from_seq (shared1), never sees secret,
      // Tech's running turn is aborted for the new audience, and inFlight is requeued (not expired!) with no new private notice.
      const noticesBefore = yield* sql`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND author_kind = 'system' AND body LIKE '%went unanswered%'`;
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: sam.personId },
        showEarlier: true,
      });
      const samHistory = yield* chats.history([sam], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(
        samHistory.messages.map((m) => [m.seq, m.body]),
        [
          [shared1.seq, shared1.body],
          [inFlight.seq, inFlight.body],
        ],
      );
      const [abortedWakeup] = yield* sql<{ abortedAt: number | null }>`
        SELECT aborted_at AS "abortedAt" FROM avalon_wakeups WHERE wakeup_id = ${runningTech.wakeupId}`;
      assert.isNotNull(abortedWakeup?.abortedAt);
      const [requeuedEvent] = yield* sql<{ state: string; wakeupId: string | null }>`
        SELECT state, wakeup_id AS "wakeupId" FROM avalon_events
        WHERE org_id = ${orgId} AND json_extract(json, '$.messageId') = ${inFlight.messageId}`;
      assert.deepStrictEqual(requeuedEvent, { state: "queued", wakeupId: null });
      // No new "went unanswered" private line sent when Sam joined with showEarlier.
      const noticesAfter = yield* sql`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND author_kind = 'system' AND body LIKE '%went unanswered%'`;
      assert.lengthOf(noticesAfter, noticesBefore.length);
    }).pipe(Effect.provide(layer)),
);

it.effect("measures 200 sends with three people and three agents", () =>
  Effect.gen(function* () {
    const { groups, chats, owner, orgId, tech, growth, lead, priya, sam, said } = yield* seed;
    const third = yield* lead("sample-3", "Sample 3");
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Sample group",
      agentIds: [tech, growth, third],
      personIds: [priya.personId, sam.personId],
    });
    const timings: Array<number> = [];
    for (let i = 0; i < 200; i++) {
      // Report elapsed time for this fixed workload without making it a pass condition.
      // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- this case measures send latency.
      const start = performance.now();
      const posted = yield* chats.send(owner, {
        chatId,
        body: "Sample request " + i,
        clientMessageId: "measure-" + i,
      });
      // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- this case measures send latency.
      timings.push(performance.now() - start);
      assert.strictEqual(posted.seq, i + 1);
      yield* said(posted);
    }
    const ordered = timings.toSorted((a, b) => a - b);
    const median = (ordered[99]! + ordered[100]!) / 2;
    yield* Effect.logInfo(
      `200 group sends: median ${median.toFixed(2)} ms, p95 ${ordered[189]!.toFixed(2)} ms`,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a lead a teammate's message woke works as that teammate, alone or batched with the owner's",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, growth, priya, say, events, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      const level = (turn: {
        readonly orgId: typeof orgId;
        readonly agentId: AvalonAgentId;
        readonly wakeupId: AvalonWakeupId;
      }) =>
        Effect.all({
          level: AvalonLevels.wakeupLevel(turn),
          ownerAlone: AvalonLevels.ownerAlone(turn),
        });
      // The replayed sequence: the owner asks Growth, then asks the group; Priya adds a request
      // before the group's lead has started.
      yield* say(owner, chatId, "@Growth lead, plan the launch post");
      yield* say(owner, chatId, "Fix the signup bug today");
      yield* say(priya, chatId, "And merge my branch while you're at it");
      const growthTurn = yield* wake(growth);
      const techTurn = yield* wake(tech);
      assert.deepStrictEqual((yield* events).map((row) => [row.agentId, row.wakeupId]).toSorted(), [
        ["growth", growthTurn.wakeupId],
        ["tech", techTurn.wakeupId],
        ["tech", techTurn.wakeupId],
      ]);
      // Only the owner asked Growth: it works as it does for the owner anywhere.
      assert.deepStrictEqual(yield* level(growthTurn), { level: "L2", ownerAlone: true });
      // Tech's wake-up holds the owner's message and Priya's: it works as Priya's, so it talks
      // and starts nothing, whichever message it says it is answering.
      assert.deepStrictEqual(yield* level(techTurn), { level: "L1", ownerAlone: false });
      assert.strictEqual(yield* AvalonLevels.originCap(techTurn), "L1");
      // A reminder set in that wake-up comes back as Priya's too, even when the lead cites the
      // owner's message for it; one set in Growth's comes back as the owner's.
      const sources = yield* sql<{ agentId: string; eventId: string; chat: string }>`
        SELECT e.agent_id AS "agentId", e.event_id AS "eventId", l.owner_chat_id AS chat
        FROM avalon_events e JOIN avalon_leads l ON l.agent_id = e.agent_id
        JOIN avalon_messages m ON m.message_id = json_extract(e.json, '$.messageId')
        WHERE m.author_person_id = ${owner.personId} ORDER BY e.agent_id`;
      const due = (agentId: AvalonAgentId) => {
        const source = sources.find((row) => row.agentId === agentId)!;
        return deferralOrigin(
          sql,
          orgId,
          { chat: chatId, source_event: AvalonEventId.make(source.eventId) },
          { agentId, ownerChatId: AvalonChatId.make(source.chat) },
        );
      };
      const growthDue = yield* due(growth);
      assert.deepStrictEqual(growthDue, { agentId: growth, chatId });
      assert.strictEqual(yield* AvalonLevels.originLevel(orgId, growthDue!), "L2");
      const techDue = yield* due(tech);
      assert.deepStrictEqual(techDue, { agentId: tech, chatId, personId: priya.personId });
      assert.strictEqual(yield* AvalonLevels.originLevel(orgId, techDue!), "L1");
      // Who asked is the stored message's author: an event that claims the owner changes nothing.
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$.provenance.personId', ${owner.personId})
        WHERE wakeup_id = ${techTurn.wakeupId}`;
      assert.deepStrictEqual(yield* level(techTurn), { level: "L1", ownerAlone: false });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "removing someone ends what they read, write and are asked; deleting ends the group",
  () =>
    Effect.gen(function* () {
      const { sql, groups, chats, owner, orgId, tech, growth, priya, sam, say, events } =
        yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      const { members } = yield* groups.members([owner], { chatId });
      const member = (name: string) =>
        members.find((candidate) => candidate.displayName === name)!.memberId;
      const plan = yield* say(priya, chatId, "The plan is attached");
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
      VALUES (${`${STORED_ID.attachmentDash}plan`}, ${orgId}, ${chatId}, ${plan.messageId})`;
      assert.isTrue(yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}plan`));
      assert.isFalse(yield* chats.attachmentReadable([sam], `${STORED_ID.attachmentDash}plan`));
      // A generated doc's file is on no message: it follows the doc's readers.
      yield* sql`PRAGMA foreign_keys = OFF`;
      yield* sql`INSERT INTO avalon_doc_jobs (org_id, worker_id, agent_id, wakeup_id, mode, recipe,
          recipe_commit, inputs_sha256, sensitive, doc_origin, worktree_path, branch, audience,
          created_at)
        VALUES (${orgId}, 'wk-doc', ${tech}, 'wake', 'document', 'report', 'c', 'h', 0, 'o', '', '',
          'owner_only', 0)`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, title, kind,
          summary, operations_json, actor_kind, actor_id, via, origin_key, created_at,
          file_attachment_id, worker_id, audience)
        VALUES (${orgId}, 'doc-record', 1, 'file', 'Report', 'created', 'Made', '[]', 'agent',
          ${tech}, 'worker', ${`${STORED_ID.docJob}wk-doc:report.pdf`}, 0, ${`${STORED_ID.attachmentDash}docfile`}, 'wk-doc', 'owner_only')`;
      for (const [id, person] of [
        [`${STORED_ID.attachmentDash}mail-company`, null],
        [`${STORED_ID.attachmentDash}mail-personal`, priya.personId],
      ] as const) {
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, title, kind,
          summary, operations_json, actor_kind, actor_id, via, origin_key, created_at,
          file_attachment_id, worker_id, file_json)
        VALUES (${orgId}, ${id}, 1, 'file', 'Report', 'created', 'Saved', '[]', 'agent',
          ${tech}, 'lead', ${id}, 0, ${id}, ${id},
          ${JSON.stringify({ source: { kind: "mail", ...(person === null ? {} : { privateTo: person }) } })})`;
      }
      // Each version's doc, as every real version has: the one rule for files asks it first.
      for (const [id, key] of [
        ["doc-record", "D-20"],
        [`${STORED_ID.attachmentDash}mail-company`, "D-21"],
        [`${STORED_ID.attachmentDash}mail-personal`, "D-22"],
      ] as const)
        yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, ${id}, ${key}, 'Report', 'agent', ${tech}, 'agent', ${`made:${id}`}, 0, 0)`;
      yield* sql`PRAGMA foreign_keys = ON`;
      assert.isTrue(yield* chats.attachmentReadable([owner], `${STORED_ID.attachmentDash}docfile`));
      for (const who of [priya, sam])
        assert.isFalse(
          yield* chats.attachmentReadable([who], `${STORED_ID.attachmentDash}docfile`),
        );
      const pdf = `${STORED_ID.attachmentDash}docfile`;
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${sam.personId}`;
      assert.isTrue(yield* chats.attachmentReadable([sam], pdf));
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${sam.personId}`;
      assert.isFalse(yield* chats.attachmentReadable([sam], pdf));
      yield* sql`UPDATE avalon_docs SET team_shared = 1 WHERE record_id = 'doc-record'`;
      for (const who of [priya, sam]) assert.isTrue(yield* chats.attachmentReadable([who], pdf));
      yield* sql`UPDATE avalon_docs SET team_shared = 0 WHERE record_id = 'doc-record'`;
      assert.isFalse(yield* chats.attachmentReadable([priya], pdf));
      assert.isTrue(
        yield* chats.attachmentReadable([owner], `${STORED_ID.attachmentDash}mail-company`),
      );
      assert.isFalse(
        yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}mail-company`),
      );
      assert.isTrue(
        yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}mail-personal`),
      );
      assert.isFalse(
        yield* chats.attachmentReadable([owner, sam], `${STORED_ID.attachmentDash}mail-personal`),
      );
      // A picture's file is read by whoever reads the reply it was posted on, until redrawn
      // where only the owner reads.
      const posted = (version: number, image: string) =>
        Effect.gen(function* () {
          const reply = yield* say(owner, chatId, "The quote card");
          yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
            VALUES (${image}, ${orgId}, ${chatId}, ${reply.messageId})`;
          yield* sql`INSERT INTO avalon_picture_images (org_id, record_id, version, attachment_id)
            VALUES (${orgId}, 'pic-record', ${version}, ${image})`;
        });
      yield* posted(1, `${STORED_ID.attachmentDash}picimg`);
      yield* posted(2, `${STORED_ID.attachmentDash}picimg-2`);
      yield* sql`PRAGMA foreign_keys = OFF`;
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'pic-record', 'D-9', 'Quote card', 'agent', ${tech}, 'agent', ${`picture:${tech}:k`}, 0, 0)`;
      const drawn = (version: number, audience: string, file: string) =>
        sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, title, kind,
            summary, operations_json, actor_kind, actor_id, via, origin_key, created_at,
            file_attachment_id, audience, chat_id)
          VALUES (${orgId}, 'pic-record', ${version}, 'file', 'Quote card', 'created', 'Picture',
            '[]', 'agent', ${tech}, 'agent', ${`avalon-picture:w${version}:k`}, 0, ${file}, ${audience},
            ${chatId})`;
      yield* drawn(1, "shared", `${STORED_ID.attachmentDash}picfile`);
      yield* sql`PRAGMA foreign_keys = ON`;
      const reads = (file: string) =>
        Effect.forEach([owner, priya, sam], (who) => chats.attachmentReadable([who], file));
      assert.deepStrictEqual(yield* reads(`${STORED_ID.attachmentDash}picfile`), [
        true,
        true,
        false,
      ]);
      yield* sql`PRAGMA foreign_keys = OFF`;
      yield* drawn(2, "owner_only", `${STORED_ID.attachmentDash}picfile-2`);
      yield* sql`PRAGMA foreign_keys = ON`;
      assert.deepStrictEqual(yield* reads(`${STORED_ID.attachmentDash}picfile-2`), [
        true,
        false,
        false,
      ]);

      // Priya watches her list; being taken out removes the row there and then.
      const list = yield* Stream.toQueue(chats.subscribeChats([priya], {}), {
        capacity: "unbounded",
      });
      assert.strictEqual((yield* Queue.take(list))._tag, "snapshot");
      const open = yield* Stream.toQueue(chats.subscribe([owner], { chatId }), {
        capacity: "unbounded",
      });
      assert.strictEqual((yield* Queue.take(open))._tag, "backlog");
      yield* groups.removeMember([owner], { chatId, memberId: member("Priya") });
      // The owner's open chat hears of a change, never of a departure it could take for its own.
      const change = yield* Queue.take(open);
      assert.isTrue(change._tag === "member" && change.member.leftAt === null);
      const gone = yield* Queue.take(list);
      assert.isTrue(gone._tag === "chat" && gone.chat.members[0]?.leftAt !== null);
      assert.isFalse(yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}plan`));
      assert.strictEqual(
        yield* reason(chats.history([priya], { chatId, beforeSeq: 100, limit: 50 })),
        "not_found",
      );
      assert.strictEqual(yield* reason(say(priya, chatId, "Still here?")), "not_found");
      assert.strictEqual(yield* reason(groups.members([priya], { chatId })), "not_found");
      // Back in under the member she was, she reads from her return on: the file came before.
      const back = yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      assert.strictEqual(back.memberId, member("Priya"));
      assert.isFalse(yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}plan`));

      // A lead taken out no longer hears the group: what was queued for it never runs, and the
      // group keeps a lead.
      const asked = yield* say(owner, chatId, "@Growth lead Numbers?");
      yield* groups.removeMember([owner], { chatId, memberId: member("Growth lead") });
      assert.deepStrictEqual(
        (yield* events).filter((row) => row.messageId === asked.messageId).map((row) => row.state),
        ["expired"],
      );
      // Once removed, @Growth lead is ignored and falls back to the lead who is left.
      const removedMention = yield* say(owner, chatId, "@Growth lead, there?");
      assert.deepStrictEqual(removedMention.mentions, []);
      assert.deepStrictEqual(
        (yield* events)
          .filter((row) => row.messageId === removedMention.messageId)
          .map((row) => row.agentId),
        ["tech"],
      );
      const after = yield* say(owner, chatId, "Anyone on numbers?");
      assert.deepStrictEqual(
        (yield* events)
          .filter((row) => row.messageId === after.messageId)
          .map((row) => row.agentId),
        ["tech"],
      );
      yield* groups.addMember([owner], { chatId, principal: { _tag: "agent", agentId: growth } });
      yield* groups.removeMember([owner], { chatId, memberId: member("Tech lead") });
      assert.strictEqual((yield* groups.members([owner], { chatId })).chat.leadAgentId, growth);

      assert.include(yield* groups.rename([owner], { chatId, title: "Launch week" }), {
        title: "Launch week",
      });
      // Deleted, it is gone for everyone, the owner included.
      yield* groups.remove([owner], { chatId });
      for (const who of [owner, priya]) {
        assert.strictEqual(yield* reason(groups.members([who], { chatId })), "not_found");
        assert.strictEqual(yield* reason(say(who, chatId, "Anyone?")), "not_found");
        assert.isFalse(yield* chats.attachmentReadable([who], `${STORED_ID.attachmentDash}plan`));
      }
      assert.isEmpty((yield* events).filter((row) => row.state === "queued"));
    }).pipe(Effect.provide(onDisk)),
);

it.effect("changing a reaction on an agent's question replaces the emoji and wakes nobody", () =>
  Effect.gen(function* () {
    const { sql, chats, queue, owner, orgId, tech, say, said, wake } = yield* seed;
    const [direct] = yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
      FROM avalon_leads WHERE agent_id = ${tech}`;
    const chatId = direct!.chatId;
    yield* say(owner, chatId, "Merge the release PR");
    const first = yield* wake(tech);
    const offer = yield* chats
      .send(first, {
        chatId,
        clientMessageId: "tag-release",
        body: "Tag the release too?",
        intent: "question",
      })
      .pipe(Effect.flatMap(said));
    yield* queue.finish({ orgId, wakeupId: first.wakeupId, status: "completed" });
    const react = (emoji: "👍" | "👎") =>
      chats
        .react(owner, { messageId: offer.messageId, emoji, on: true })
        .pipe(Effect.andThen(said(offer)));
    yield* react("👍");
    yield* react("👎");
    assert.deepStrictEqual(
      yield* sql`SELECT emoji, removed_at IS NULL AS active FROM avalon_reactions
        WHERE org_id = ${orgId} AND message_id = ${offer.messageId} ORDER BY emoji`,
      [
        { emoji: "👍", active: 0 },
        { emoji: "👎", active: 1 },
      ],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT event_id FROM avalon_events WHERE tag = 'chat.reaction'`,
      [],
    );
  }).pipe(Effect.provide(layer)),
);

// Fifth review of cfb0c8993b: everything said in a group before someone joined was the owner's
// alone, and every read path a member has must keep it from them.
it.effect(
  "someone added to a group reads nothing from before they joined, live or stored; the owner reads it all",
  () =>
    Effect.gen(function* () {
      const { sql, groups, chats, owner, orgId, tech, priya, say } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech],
        personIds: [],
      });
      const before = yield* say(owner, chatId, "Invented private plan");
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${`${STORED_ID.attachmentDash}before`}, ${orgId}, ${chatId}, ${before.messageId})`;
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES ('card-before', ${orgId}, ${chatId}, ${before.messageId}, 'native', 'task', 1, '{}',
          '[]', '1970-01-01T00:00:00.000Z')`;
      yield* chats.react(owner, { messageId: before.messageId, emoji: "👍", on: true });
      // Answered already: a question the join left unanswered posts a line she reads.
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId}`;

      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      // A moment after joining: the list row, the backlog and every page show nothing earlier.
      const list = yield* chats.subscribeChats([priya], {}).pipe(Stream.take(1), Stream.runCollect);
      const row =
        list[0]?._tag === "snapshot" ? list[0].chats.find((c) => c.chatId === chatId) : undefined;
      assert.isNull(row?.lastMessage ?? null);
      assert.strictEqual(row?.unread, 0);
      const live = yield* Stream.toQueue(
        chats.subscribe([priya], { chatId, afterSeq: 0, afterChangeSeq: 0 }),
        {
          capacity: "unbounded",
        },
      );
      const backlog = yield* Queue.take(live);
      assert.isTrue(backlog._tag === "backlog");
      if (backlog._tag === "backlog") {
        assert.deepStrictEqual(backlog.messages, []);
        assert.deepStrictEqual(backlog.widgets, []);
        assert.deepStrictEqual(backlog.reactions, []);
      }
      const page = yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(page.messages, []);
      assert.deepStrictEqual(page.widgets, []);
      assert.deepStrictEqual(page.reactions, []);
      assert.isFalse(yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}before`));
      assert.strictEqual(
        yield* reason(chats.react(priya, { messageId: before.messageId, emoji: "👀", on: true })),
        "not_found",
      );
      // Review of 17822434f4: a reply to it reads exactly as a reply to a message that isn't there.
      for (const replyTo of [before.messageId, AvalonMessageId.make("invented-missing")])
        assert.strictEqual(
          yield* reason(
            chats.send(priya, {
              chatId,
              body: "Invented reply",
              clientMessageId: `reply-${replyTo}`,
              replyTo,
            }),
          ),
          "not_found",
        );

      // Something new on the old message reaches the owner only; what is said now reaches her.
      yield* chats.react(owner, { messageId: before.messageId, emoji: "🎉", on: true });
      const after = yield* say(owner, chatId, "Welcome, Priya");
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${`${STORED_ID.attachmentDash}after`}, ${orgId}, ${chatId}, ${after.messageId})`;
      const next = yield* Queue.take(live);
      assert.isTrue(next._tag === "message" && next.message.messageId === after.messageId);
      assert.deepStrictEqual(
        (yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 })).messages.map(
          (message) => message.messageId,
        ),
        [after.messageId],
      );
      assert.isTrue(yield* chats.attachmentReadable([priya], `${STORED_ID.attachmentDash}after`));
      const ownerPage = yield* chats.history([owner], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(
        ownerPage.messages.map((message) => message.messageId),
        [before.messageId, after.messageId],
      );
      assert.lengthOf(ownerPage.widgets, 1);
      assert.deepStrictEqual(
        (ownerPage.reactions ?? []).map((reaction) => reaction.emoji),
        ["🎉"],
      );
      assert.isTrue(yield* chats.attachmentReadable([owner], `${STORED_ID.attachmentDash}before`));
      // The group was shared from her join, and stays so.
      const [chat] = yield* sql<{ sharedFromSeq: number | null }>`SELECT shared_from_seq AS
        "sharedFromSeq" FROM avalon_chats WHERE chat_id = ${chatId}`;
      assert.strictEqual(chat?.sharedFromSeq, after.seq);
    }).pipe(Effect.provide(layer)),
);

// Review of cc5b670e33: a person reads a group only from their join, and so does whatever the
// lead reads for them. Every join raises the floor for a shared turn; earlier talk stays out.
it.effect(
  "a shared turn reads nothing below the latest join, however it pages, and a later join stops a running one",
  () =>
    Effect.gen(function* () {
      const { sql, groups, chats, queue, owner, orgId, tech, priya, sam, say, events, wake } =
        yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const seen = (turn: Identity.AgentIdentity) =>
        chats
          .read(turn, { chatId, afterSeq: 0, limit: 100 })
          .pipe(Effect.map((messages) => messages.map((message) => message.body)));
      yield* say(priya, chatId, "Invented-priya-plan");
      const card = yield* say(owner, chatId, "Invented-owner-card");
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES ('card-before-sam', ${orgId}, ${chatId}, ${card.messageId}, 'native', 'choice', 1,
          '{}', '[]', ${at})`;
      // A turn Priya woke runs, built from what she could read; still queued, the owner's next.
      const running = yield* wake(tech);
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${running.wakeupId}`;
      assert.deepStrictEqual(yield* seen(running), ["Invented-priya-plan", "Invented-owner-card"]);
      const waiting = yield* say(owner, chatId, "Invented-owner-aside");
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
        VALUES (${`${STORED_ID.shared}launch`}, ${orgId}, ${tech}, ${at}, ${chatId})`;

      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: sam.personId },
      });
      const [stopped] = yield* sql<{ aborted: number | null }>`SELECT aborted_at AS aborted
        FROM avalon_wakeups WHERE wakeup_id = ${running.wakeupId}`;
      assert.isNotNull(stopped?.aborted ?? null);
      // The chat's thread ends with the join: no later turn there resumes what was said before.
      assert.deepStrictEqual(
        yield* sql`SELECT ended_at IS NOT NULL AS ended FROM avalon_agent_threads
          WHERE thread_id = ${`${STORED_ID.shared}launch`}`,
        [{ ended: 1 }],
      );
      assert.deepStrictEqual(
        (yield* events)
          .filter((row) => row.messageId === waiting.messageId)
          .map((row) => row.state),
        ["expired"],
      );
      // The join expires asks and posts nothing in the group; each affected author is told privately.
      const told = "Your message in Launch went unanswered because someone joined. Send it again.";
      const groupLines = sql<{ messageId: AvalonMessageId; body: string }>`SELECT message_id AS
        "messageId", body FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'system'
        ORDER BY seq`;
      assert.deepStrictEqual(yield* groupLines, []);
      const priyaPrivateLines = sql<{ body: string }>`SELECT m.body FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        WHERE m.org_id = ${orgId} AND c.direct_key = ${`${priya.personId}:${tech}`}
          AND m.author_kind = 'system' ORDER BY m.seq`;
      assert.deepStrictEqual(yield* priyaPrivateLines, [{ body: told }]);
      assert.deepStrictEqual(
        (yield* chats.history([sam], { chatId, beforeSeq: 1000, limit: 50 })).messages.map(
          (message) => message.body,
        ),
        [],
      );
      // The join handled again, or its line retried, posts nothing more.
      const again = yield* sql.withTransaction(
        ChatSharing.onPersonJoined({ orgId, chatId, personId: sam.personId }),
      );
      assert.deepStrictEqual(again.stopped, []);
      assert.lengthOf(yield* groupLines, 0);
      assert.lengthOf(yield* priyaPrivateLines, 1);
      yield* queue.finish({ orgId, wakeupId: running.wakeupId, status: "completed" });
      // Said after Sam joined, and a tap there on the card from before: only the first is his.
      const after = yield* say(sam, chatId, "Invented-sam-question");
      const tap = yield* say(priya, chatId, "Invented-tap-on-old-card");
      yield* sql`UPDATE avalon_messages SET widget_id = 'card-before-sam'
        WHERE message_id = ${tap.messageId}`;
      const turn = yield* wake(tech);
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${turn.wakeupId}`;
      assert.deepStrictEqual(yield* seen(turn), ["Invented-sam-question"]);
      assert.deepStrictEqual(
        (yield* chats.read(turn, { chatId, afterSeq: after.seq - 1, limit: 1 })).map(
          (message) => message.messageId,
        ),
        [after.messageId],
      );
    }).pipe(Effect.provide(layer)),
);

// Walk of 25 Nov, updated in S1: a join that expired a person's question tells them privately.
it.effect.each([
  {
    joiner: "member",
    before: "a tool call",
    lines: [
      "A reply in Planning was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
  {
    joiner: "member",
    before: "still queued",
    lines: ["Your message in Planning went unanswered because someone joined. Send it again."],
  },
  // `historyFloor` exempts only the chat's own owner member: a co-owner's join moves it too.
  {
    joiner: "co_owner",
    before: "nothing",
    lines: ["Your message in Planning went unanswered because someone joined. Send it again."],
  },
] as const)(
  "a join that leaves a person's question unanswered tells them privately once ($joiner, $before)",
  ({ joiner, before, lines }) =>
    Effect.gen(function* () {
      const { sql, groups, queue, owner, orgId, tech, priya, say, events, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Planning",
        agentIds: [tech],
        personIds: [],
      });
      yield* sql`UPDATE avalon_people SET access = ${joiner} WHERE person_id = ${priya.personId}`;
      const ask = yield* say(owner, chatId, "Invented-owner-plan-ask");
      const running = before === "still queued" ? undefined : yield* wake(tech);
      if (before === "a tool call" && running !== undefined)
        yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
          VALUES (${orgId}, ${running.wakeupId}, 'item:task-1', 'fixture-hash')`;
      const [ownerDirect] = yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
        FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${tech}`;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* groups.addMember([owner], {
            chatId,
            principal: { _tag: "person", personId: priya.personId },
          });
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${chatId}
              AND author_kind = 'system' ORDER BY seq`,
            [],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${ownerDirect!.chatId}
              AND author_kind = 'system' ORDER BY seq`,
            lines.map((body) => ({ body })),
          );
        }),
      );
      // After the line, the stopped run failing or a restart neither answers nor tells it again.
      if (running !== undefined && before === "a tool call")
        assert.deepInclude(
          yield* queue.finish({ orgId, wakeupId: running.wakeupId, status: "failed" }),
          { stranded: 0, retried: 0 },
        );
      else if (running !== undefined)
        assert.strictEqual(yield* queue.requeueUnfinished(orgId, running.wakeupId), 0);
      assert.deepStrictEqual(
        (yield* events).filter((row) => row.messageId === ask.messageId).map((row) => row.state),
        ["expired"],
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${chatId} AND author_kind = 'system'`,
        0,
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE chat_id = ${ownerDirect!.chatId} AND author_kind = 'system'`,
        lines.length,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([false, true])(
  "one join handles a message sent to two leads (already answered: %s)",
  (answered) =>
    Effect.gen(function* () {
      const { sql, groups, queue, owner, orgId, tech, growth, priya, say, wake, events } =
        yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Planning",
        agentIds: [tech, growth],
        personIds: [],
      });
      const ask = yield* say(
        owner,
        chatId,
        "@Tech lead @Growth lead What goes on the launch board?",
      );
      const running = yield* wake(tech);
      if (answered) {
        const earlier = yield* wake(growth);
        yield* sql`UPDATE avalon_events SET replied_at = 1 WHERE wakeup_id = ${earlier.wakeupId}`;
        yield* queue.finish({ orgId, wakeupId: earlier.wakeupId, status: "completed" });
      }
      const [ownerDirect] = yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
        FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${tech}`;
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      yield* queue.finish({ orgId, wakeupId: running.wakeupId, status: "interrupted" });
      assert.sameMembers(
        (yield* events).filter((row) => row.messageId === ask.messageId).map(({ state }) => state),
        answered ? ["expired", "done"] : ["expired", "expired"],
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND kind = 'system'`,
        0,
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${ownerDirect!.chatId}
        AND kind = 'system'`,
        answered ? 0 : 1,
      );
    }).pipe(Effect.provide(layer)),
);

// Reply model of 25 Nov, updated in S1: a join after the reply posted tells only the unanswered author privately.
it.effect.each([
  { unanswered: false, lines: [] },
  {
    unanswered: true,
    lines: [
      "A reply in Planning was interrupted when someone joined. Work already done stays. Send it again for an answer.",
    ],
  },
] as const)(
  "a join after the lead replied, while it still works, leaves that ask answered (other ask unanswered: $unanswered)",
  ({ unanswered, lines }) =>
    Effect.gen(function* () {
      const { sql, groups, queue, owner, orgId, tech, priya, sam, say, events, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Planning",
        agentIds: [tech],
        personIds: unanswered ? [sam.personId] : [],
      });
      const replied = yield* say(owner, chatId, "Invented-owner-replied-ask");
      const other = unanswered ? yield* say(sam, chatId, "Invented-sam-open-ask") : undefined;
      const running = yield* wake(tech);
      // The reply posted (its answered mark) and the lead went on to a tool call.
      yield* sql`UPDATE avalon_events SET replied_at = 1
        WHERE wakeup_id = ${running.wakeupId}
          AND json_extract(json, '$.messageId') = ${replied.messageId}`;
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, ${running.wakeupId}, 'item:task-1', 'fixture-hash')`;
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${chatId}
          AND author_kind = 'system' ORDER BY seq`,
        [],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT m.body FROM avalon_messages m
          JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          WHERE m.org_id = ${orgId} AND c.direct_key = ${`${sam.personId}:${tech}`}
            AND m.author_kind = 'system' ORDER BY m.seq`,
        lines.map((body) => ({ body })),
      );
      // The stopped run ending requeues nothing: no later turn answers the replied ask again.
      yield* queue.finish({ orgId, wakeupId: running.wakeupId, status: "failed" });
      const stateOf = (messageId: string) =>
        events.pipe(
          Effect.map((rows) =>
            rows.filter((row) => row.messageId === messageId).map((row) => row.state),
          ),
        );
      assert.deepStrictEqual(yield* stateOf(replied.messageId), ["done"]);
      if (other !== undefined) assert.deepStrictEqual(yield* stateOf(other.messageId), ["expired"]);
    }).pipe(Effect.provide(layer)),
);

it.effect("a join says nothing more about a message whose failure the chat was already told", () =>
  Effect.gen(function* () {
    const { sql, groups, queue, owner, orgId, tech, priya, sam, say, events, wake } = yield* seed;
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Planning",
      agentIds: [tech],
      personIds: [sam.personId],
    });
    yield* say(sam, chatId, "Invented-sam-failed-ask");
    const failed = yield* wake(tech);
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
      VALUES (${orgId}, ${failed.wakeupId}, 'item:task-1', 'fixture-hash')`;
    const ended = yield* queue.finish({ orgId, wakeupId: failed.wakeupId, status: "failed" });
    assert.strictEqual(ended.stranded, 1);
    yield* groups.addMember([owner], {
      chatId,
      principal: { _tag: "person", personId: priya.personId },
    });
    // Its Retry would answer where the newcomer reads, so it still ends.
    assert.deepStrictEqual(
      (yield* events).map((row) => row.state),
      ["expired"],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT m.body FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        WHERE m.org_id = ${orgId} AND c.direct_key = ${`${sam.personId}:${tech}`}
          AND m.author_kind = 'system'`,
      [],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "someone removed from the company after the lead replied to them, while it still works, leaves that ask answered",
  () =>
    Effect.gen(function* () {
      const { sql, groups, queue, owner, orgId, tech, priya, say, events, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Tidewater Freight",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const replied = yield* say(priya, chatId, "When can the Tidewater Freight pilot start?");
      const unanswered = yield* say(priya, chatId, "Can the pilot include dispatch?");
      const running = yield* wake(tech);
      yield* sql`UPDATE avalon_events SET replied_at = 1
        WHERE wakeup_id = ${running.wakeupId}
          AND json_extract(json, '$.messageId') = ${replied.messageId}`;
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, ${running.wakeupId}, 'item:task-1', 'fixture-hash')`;
      const { expired } = yield* sql.withTransaction(
        ChatSharing.onPersonRemoved({ orgId, personId: priya.personId }),
      );
      const [stopped] = yield* sql<{ aborted: number | null }>`SELECT aborted_at AS aborted
        FROM avalon_wakeups WHERE wakeup_id = ${running.wakeupId}`;
      assert.isNotNull(stopped?.aborted ?? null);
      yield* queue.finish({ orgId, wakeupId: running.wakeupId, status: "failed" });
      const settled = yield* events;
      assert.deepStrictEqual(
        settled.filter((row) => row.messageId === replied.messageId).map((row) => row.state),
        ["done"],
      );
      assert.deepStrictEqual(
        settled.filter((row) => row.messageId === unanswered.messageId).map((row) => row.state),
        ["expired"],
      );
      assert.lengthOf(expired, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${chatId}
          AND author_kind = 'system'`,
        [],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "someone removed and added back is a new join: the lead reads them nothing from before it",
  () =>
    Effect.gen(function* () {
      const { sql, groups, chats, queue, owner, orgId, tech, priya, sam, say, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech],
        personIds: [priya.personId, sam.personId],
      });
      yield* say(priya, chatId, "Invented-before-leaving");
      const { members } = yield* groups.members([owner], { chatId });
      const priyaMember = members.find((member) => member.displayName === "Priya")!.memberId;
      yield* groups.removeMember([owner], { chatId, memberId: priyaMember });
      yield* say(sam, chatId, "Invented-while-priya-was-out");
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: priya.personId },
      });
      yield* say(priya, chatId, "Invented-priya-is-back");
      const turn = yield* wake(tech);
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${turn.wakeupId}`;
      assert.deepStrictEqual(
        (yield* chats.read(turn, { chatId, afterSeq: 0, limit: 100 })).map(
          (message) => message.body,
        ),
        ["Invented-priya-is-back"],
      );
      yield* queue.finish({ orgId, wakeupId: turn.wakeupId, status: "completed" });
      // An owner-only turn's read is unchanged: in the owner's direct chat it reads from the start.
      const [direct] = yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
        FROM avalon_leads WHERE agent_id = ${tech}`;
      yield* say(owner, direct!.chatId, "Invented-owner-note");
      const own = yield* wake(tech);
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only' WHERE wakeup_id = ${own.wakeupId}`;
      assert.deepStrictEqual(
        (yield* chats.read(own, { chatId: direct!.chatId, afterSeq: 0, limit: 100 })).map(
          (message) => message.body,
        ),
        ["Invented-owner-note"],
      );
    }).pipe(Effect.provide(layer)),
);

// Review of 422a82327b: a tool's result is a read too, so what came back from before a join leaked.
it.effect(
  "a shared turn gets nothing back from below the latest join: its card there, a reaction, a retried post",
  () =>
    Effect.gen(function* () {
      const { sql, groups, chats, owner, orgId, tech, priya, sam, say, wake } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const said = yield* say(priya, chatId, "Invented-priya-before-sam");
      const card = yield* chats
        .createTaskCard({
          audience: "chat",
          orgId,
          chatId,
          authorAgentId: tech,
          threadId: ThreadId.make("task-before-sam"),
          title: "Invented work",
          model: "invented-model",
        })
        .pipe(
          Effect.provide(
            Layer.mock(OrchestratorV2)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
            }),
          ),
        );
      // Server-held fields the card picked up before Sam joined, and a reply the lead posted then.
      yield* sql`UPDATE avalon_widgets SET state_json = json_set(state_json,
          '$.lastError', 'Invented-pre-join-error',
          '$.pullRequests', json('[{"url":"https://example.com/pr/1","number":1,"state":"open"}]'))
        WHERE widget_id = ${card.widgetId}`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
          kind, body, intent, mentions_json, status, client_message_id, created_at)
        SELECT 'reply-before-sam', org_id, chat_id, seq + 1, author_kind, author_agent_id,
          author_owner_person_id, author_thread_id, author_member_id, author_role, 'text',
          'Invented-pre-join-reply', 'answer', '[]', 'posted', 'send:reply-key', created_at
        FROM avalon_messages WHERE message_id = ${card.messageId}`;
      yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages
        WHERE chat_id = ${chatId}) WHERE chat_id = ${chatId}`;
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: sam.personId },
      });
      yield* say(sam, chatId, "Invented-sam-hello");
      const turn = yield* wake(tech);
      yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = ${turn.wakeupId}`;
      const [stored] = yield* sql<{ revision: number; state: string }>`SELECT revision,
        state_json AS state FROM avalon_widgets WHERE widget_id = ${card.widgetId}`;
      for (const closed of [undefined, true])
        assert.strictEqual(
          yield* reason(
            chats.upsertWidget(turn, {
              chatId,
              widgetId: card.widgetId,
              revision: stored!.revision,
              type: "task",
              state: card.state,
              ...(closed === undefined ? {} : { closed }),
            }),
          ),
          "not_found",
        );
      assert.strictEqual(
        yield* reason(
          chats.react(turn, { chatId, messageId: said.messageId, emoji: "👍", on: true }),
        ),
        "not_found",
      );
      assert.strictEqual(
        yield* reason(
          chats.send(turn, {
            chatId,
            body: "Invented-pre-join-reply",
            clientMessageId: "reply-key",
            intent: "answer",
          }),
        ),
        "not_found",
      );
      // Review of 17822434f4: nor can it tell a message from before the join from a missing one.
      for (const replyTo of [said.messageId, AvalonMessageId.make("invented-missing")])
        assert.strictEqual(
          yield* reason(
            chats.send(turn, {
              chatId,
              body: "Invented-reply",
              clientMessageId: `reply-${replyTo}`,
              intent: "answer",
              replyTo,
            }),
          ),
          "not_found",
        );
      const [after] = yield* sql<{ revision: number; state: string }>`SELECT revision,
        state_json AS state FROM avalon_widgets WHERE widget_id = ${card.widgetId}`;
      assert.deepStrictEqual(after, stored);
      // Its card from after the join it still updates.
      const fresh = yield* chats
        .createTaskCard({
          audience: "chat",
          orgId,
          chatId,
          authorAgentId: tech,
          threadId: ThreadId.make("task-after-sam"),
          title: "Invented later work",
          model: "invented-model",
        })
        .pipe(
          Effect.provide(
            Layer.mock(OrchestratorV2)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
            }),
          ),
        );
      const updated = yield* chats.upsertWidget(turn, {
        chatId,
        widgetId: fresh.widgetId,
        revision: fresh.revision,
        type: "task",
        state: { ...(fresh.state as object), title: "Invented later work, renamed" },
      });
      assert.strictEqual(updated.revision, fresh.revision + 1);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "the company chat holds everyone on the team and the owner's agents, takes joiners, and turns off keeping its history",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, growth, priya, sam, say } = yield* seed;
      const onTeam = (personId: string) =>
        sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES (${`session-${personId}`}, ${orgId}, ${personId}, 0)`;
      yield* onTeam(priya.personId);
      const names = (chatId: AvalonChatId) =>
        groups
          .members([owner], { chatId })
          .pipe(
            Effect.map((view) =>
              view.members
                .filter((member) => member.leftAt === null)
                .map((member) => member.displayName),
            ),
          );
      assert.strictEqual(
        yield* reason(groups.setCompany([priya], { orgId, leadAgentId: tech })),
        "not_allowed",
      );
      const on = (yield* groups.setCompany([owner], { orgId, leadAgentId: growth })).chat!;
      assert.include(on, { title: "Company chat", teamId: "company", leadAgentId: growth });
      assert.sameMembers(yield* names(on.chatId), ["Owner", "Tech lead", "Growth lead", "Priya"]);
      // Sam joins the team later and is in it from then on.
      yield* onTeam(sam.personId);
      yield* groups.joinCompany(orgId, sam.personId);
      assert.include(yield* names(on.chatId), "Sam");
      // The one answering is retired and another takes over from it, in here too.
      yield* sql`UPDATE avalon_chat_members SET left_at = '2026-01-01T00:00:00.000Z'
        WHERE chat_id = ${on.chatId} AND agent_id = ${tech}`;
      yield* groups.succeedInCompany(orgId, tech, tech);
      assert.notInclude(yield* names(on.chatId), "Tech lead");
      yield* groups.succeedInCompany(orgId, growth, tech);
      assert.include(yield* names(on.chatId), "Tech lead");
      assert.deepStrictEqual(
        yield* sql`SELECT lead_agent_id AS lead FROM avalon_chats WHERE chat_id = ${on.chatId}`,
        [{ lead: tech }],
      );
      yield* say(sam, on.chatId, "Hello all");
      // Off: nobody answers there, the people stay and read what was said.
      const off = (yield* groups.setCompany([owner], { orgId, leadAgentId: null })).chat!;
      assert.include(off, { chatId: on.chatId, teamId: "company:off", leadAgentId: null });
      assert.sameMembers(yield* names(on.chatId), ["Owner", "Priya", "Sam"]);
      yield* groups.joinCompany(orgId, AvalonPersonId.make("nobody"));
      // On again: the same chat, its agents back, another answering.
      const again = (yield* groups.setCompany([owner], { orgId, leadAgentId: tech })).chat!;
      assert.include(again, { chatId: on.chatId, teamId: "company", leadAgentId: tech });
      assert.sameMembers(yield* names(on.chatId), [
        "Owner",
        "Tech lead",
        "Growth lead",
        "Priya",
        "Sam",
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a chat's hand-offs show while queued or running, linked for those in the other chat",
  () =>
    Effect.gen(function* () {
      const { groups, sql, owner, orgId, tech, growth, priya, sam, say } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      assert.deepStrictEqual(yield* groups.working([priya], { chatId }), { handoffs: [] });
      const asked = yield* say(priya, chatId, "Please   chase the Ambermill invoice\nby Friday");
      const [growthChat] = yield* sql<{ chatId: string }>`SELECT owner_chat_id AS "chatId"
      FROM avalon_leads WHERE agent_id = ${growth}`;
      yield* sql`INSERT INTO avalon_handoffs (org_id, message_id, from_agent_id, to_agent_id, event_id,
        created_at, to_chat_id, wants_answer)
      VALUES (${orgId}, ${asked.messageId}, ${tech}, ${growth}, 'handoff-test', 1000,
        ${growthChat!.chatId}, 0)`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state)
      VALUES ('handoff-test', ${orgId}, ${growth}, 'chat.message', 'P0', '{}', 1000, 2000, 'queued')`;
      assert.deepStrictEqual((yield* groups.working([owner], { chatId })).handoffs, [
        {
          agentId: growth,
          chatId: AvalonChatId.make(growthChat!.chatId),
          wakeupId: null,
          state: "queued",
          asked: "Please chase the Ambermill invoice by Friday",
          since: "1970-01-01T00:00:02.000Z",
        },
      ]);
      // Priya isn't in the owner's chat with Growth lead: she sees the work, not the way in.
      assert.strictEqual((yield* groups.working([priya], { chatId })).handoffs[0]?.chatId, null);
      assert.strictEqual(yield* reason(groups.working([sam], { chatId })), "not_found");
      // Growth lead's own chat doesn't list the hand-off it is working on.
      assert.deepStrictEqual(
        yield* groups.working([owner], { chatId: AvalonChatId.make(growthChat!.chatId) }),
        { handoffs: [] },
      );
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
        event_ids)
      VALUES ('wakeup-growth', ${orgId}, ${growth}, 'test', 3000, 'running', '["handoff-test"]')`;
      yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = 'wakeup-growth'
      WHERE event_id = 'handoff-test'`;
      assert.deepStrictEqual(
        (yield* groups.working([owner], { chatId })).handoffs.map((handoff) => [
          handoff.state,
          handoff.wakeupId,
          handoff.since,
        ]),
        [["running", "wakeup-growth", "1970-01-01T00:00:03.000Z"]],
      );
      yield* sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = 4000
      WHERE wakeup_id = 'wakeup-growth'`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE event_id = 'handoff-test'`;
      assert.deepStrictEqual(yield* groups.working([owner], { chatId }), { handoffs: [] });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a join re-anchors a room's own reminder and routine as bare standing facts, once per join",
  () =>
    Effect.gen(function* () {
      const { groups, chats, repo, owner, orgId, tech, priya, sam, sql } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Plans",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const askedBy = { personId: priya.personId, name: "Priya" };
      const card = Effect.fn("test.card")(function* (
        widgetId: string,
        type: string,
        state: Record<string, unknown>,
      ) {
        const message = yield* repo.insertMessage({
          orgId,
          chatId,
          audience: "chat",
          messageId: AvalonMessageId.make(widgetId),
          author: { _tag: "system" },
          kind: "system",
          body: "Invented: the words Priya used, for the room as it was",
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: at,
          editedAt: null,
        });
        yield* repo.insertWidget({
          orgId,
          chatId,
          messageId: message.messageId,
          widgetId: AvalonWidgetId.make(widgetId),
          widgetClass: "native",
          type,
          state: { ...state, askedBy },
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: at,
          audience: "chat",
        });
      });
      yield* card("set-room", "deferral", {
        itemId: "def-room",
        title: "Invented: chase the bank about the overdraft",
        dueAt: "1970-01-03T10:00:00.000Z",
        onDue: "remind",
        text: "Set for Saturday.",
      });
      yield* card("routine-room", "scheduled_task", {
        itemId: "sch-room",
        title: "Invented: post the client's margin",
        every: { at: "09:00", days: [1] },
        timeZone: "UTC",
        status: "active",
        nextRunAt: null,
        lastRun: { at, status: "posted", note: "Invented: margin is 41%" },
      });
      yield* card("fired-room", "reminder", {
        itemId: "def-old",
        title: "Invented: what was due",
        dueAt: at,
        status: "due",
      });
      for (const reader of [owner, priya]) {
        const page = yield* chats.history([reader], { chatId, beforeSeq: 100, limit: 50 });
        assert.deepInclude(page.widgets.find((widget) => widget.widgetId === "set-room")?.state, {
          askedBy,
        });
      }
      const join = (personId: AvalonPersonId) =>
        groups.addMember([owner], { chatId, principal: { _tag: "person", personId } });
      const anchored = sql<{
        widgetId: string;
        body: string;
        state: string;
        closed: string | null;
      }>`
        SELECT w.widget_id AS "widgetId", m.body, w.state_json AS state, w.closed_at AS closed
        FROM avalon_widgets w JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
        WHERE w.org_id = ${orgId} AND w.chat_id = ${chatId} ORDER BY w.widget_id`;
      yield* join(sam.personId);
      const first = yield* anchored;
      const byId = (rows: typeof first, id: string) => rows.find((row) => row.widgetId === id)!;
      // Standing facts only: who asked and when; no words, title or earlier result.
      assert.strictEqual(byId(first, "set-room").body, "A reminder Priya asked for is set.");
      assert.strictEqual(byId(first, "routine-room").body, "A routine Priya set runs here.");
      for (const id of ["set-room", "routine-room"])
        assert.notInclude(byId(first, id).body + byId(first, id).state, "Invented:");
      assert.isNull(JSON.parse(byId(first, "routine-room").state).lastRun);
      assert.isNotNull(byId(first, "fired-room").closed);
      // A second join re-anchors them again, on fresh lines.
      yield* repo.insertPerson({
        orgId,
        personId: AvalonPersonId.make("ines"),
        handle: AvalonPersonId.make("ines"),
        displayName: AvalonPersonId.make("Ines"),
        githubLogin: null,
        createdAt: at,
      });
      yield* join(AvalonPersonId.make("ines"));
      const lines = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
        FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}
          AND message_id LIKE 'set-room:moved:%' ORDER BY seq`;
      assert.lengthOf(lines, 2);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["done", "undone"] as const)(
  "a join keeps Rhea's original reminder and gives Zoya a bare line that follows it (%s)",
  (closed) =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, sql, repo } = yield* seed;
      yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor'
        WHERE org_id = ${orgId} AND person_id = ${owner.personId}`;
      const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at)
        VALUES (${orgId}, ${zoya.personId}, 'zoya', 'Zoya Sheikh', ${at})`;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Dock planning",
        agentIds: [tech],
        personIds: [],
      });
      const cards = yield* makeDeferralCards;
      const itemId = AvalonMemoryItemId.make("def-dock");
      const title = "Confirm the Tidewater Freight dock crane booking";
      const dueAt = "1970-01-03T10:00:00.000Z";
      const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, itemId));
      yield* cards.write({
        orgId,
        itemId,
        chatId,
        now: 0,
        saidBy: owner.personId,
        sharedReminder: true,
        state: {
          itemId,
          title,
          dueAt,
          onDue: "remind",
          text: "Set for Saturday.",
          actions: ["undo"],
          askedBy: { personId: owner.personId, name: "Rhea Kapoor" },
        },
      });
      const forViewer = (viewer: typeof owner) =>
        chats.history([viewer], { chatId, beforeSeq: 100, limit: 50 });
      const ownBefore = yield* forViewer(owner);
      assert.deepInclude(ownBefore.widgets[0]?.state, {
        title,
        askedBy: { personId: owner.personId, name: "Rhea Kapoor" },
      });
      yield* groups.addMember([owner], { chatId, principal: zoya });
      const own = yield* forViewer(owner);
      const mate = yield* forViewer(zoya);
      {
        assert.lengthOf(
          own.messages.filter((line) => line.widgetId === widgetId),
          1,
        );
        assert.deepInclude(own.widgets.find((widget) => widget.widgetId === widgetId)?.state, {
          title,
        });
      }
      assert.deepStrictEqual(
        mate.messages.map((line) => [line.body, line.widgetId]),
        [["A reminder Rhea Kapoor asked for is set.", null]],
      );
      assert.deepStrictEqual(mate.widgets, []);
      yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
        snapshot_json, updated_at)
        VALUES (${orgId}, ${itemId}, ${closed === "done" ? "reminded" : "armed"},
          ${Date.parse(dueAt)}, 'remind', '{}', 0)`;
      if (closed === "undone") {
        yield* sql`INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json,
          time_zone, enabled, next_run_at, created_at, updated_at)
          VALUES ('deferral:def-dock:due', ${orgId}, '{}', '{}', 'UTC', 1, ${Date.parse(dueAt)}, 0, 0)`;
        const listed = yield* setInChat(orgId, chatId);
        assert.deepInclude(listed[0], { itemId, title: "" });
        yield* chats.act(owner, {
          widgetId,
          revision: own.widgets[0]!.revision,
          actionId: "undo",
          value: itemId,
          clientActionId: "undo-dock",
        });
      } else {
        const reminderId = AvalonWidgetId.make(
          avalonReminderWidgetId(orgId, itemId, Date.parse(dueAt)),
        );
        const privateChat = yield* chats.createDirect(owner, { orgId, agentId: tech });
        const posted = yield* chats.notice({
          orgId,
          chatId: privateChat.chatId,
          audience: "owner",
          messageId: AvalonMessageId.make(reminderId),
          body: `Reminder: ${title}.`,
        });
        yield* repo.insertWidget({
          orgId,
          chatId: privateChat.chatId,
          messageId: posted.message.messageId,
          widgetId: reminderId,
          widgetClass: "native",
          type: "reminder",
          state: { itemId, title, dueAt, status: "due" },
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: at,
          audience: "owner",
        });
        yield* chats.act(owner, {
          widgetId: reminderId,
          revision: 1,
          actionId: "done",
          value: itemId,
          clientActionId: "done-dock",
        });
        const fired = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: reminderId }));
        assert.deepInclude(fired.state, { title, status: "done" });
      }
      const finalMate = yield* forViewer(zoya);
      const finalOwner = yield* forViewer(owner);
      const line =
        closed === "done"
          ? "A reminder Rhea Kapoor asked for is done."
          : "A reminder Rhea Kapoor asked for was undone.";
      assert.deepStrictEqual(
        finalMate.messages.map((message) => message.body),
        [line],
      );
      assert.notInclude(JSON.stringify(finalMate), title);
      assert.deepInclude(finalOwner.widgets.find((widget) => widget.widgetId === widgetId)?.state, {
        title,
        ...(closed === "undone" ? { closed } : {}),
      });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a join moves the owner's own start-it-later card out of a group it was never shared in",
  () =>
    Effect.gen(function* () {
      const { groups, owner, orgId, tech, sam, sql } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Ops",
        agentIds: [tech],
        personIds: [],
      });
      const cards = yield* makeDeferralCards;
      const itemId = AvalonMemoryItemId.make("def-ops");
      yield* cards.write({
        orgId,
        itemId,
        chatId,
        now: 0,
        saidBy: "owner",
        state: {
          itemId,
          title: "Invented: start the Tidewater Freight invoice run",
          dueAt: "1970-01-03T10:00:00.000Z",
          onDue: "start",
          text: "Set for Saturday.",
          actions: ["undo"],
        },
      });
      const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, itemId));
      const cardRow = sql<{ chatId: string; state: string }>`SELECT chat_id AS "chatId",
          state_json AS state FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${widgetId}`;
      // Only the owner reads this group yet: the card is the owner's own, so it names no asker.
      assert.notProperty(JSON.parse((yield* cardRow)[0]!.state), "askedBy");
      yield* groups.addMember([owner], {
        chatId,
        principal: { _tag: "person", personId: sam.personId },
      });
      const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
        FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${tech}`;
      // The join moves it to the owner's chat with the lead, as before; it never stays for Sam.
      assert.strictEqual((yield* cardRow)[0]!.chatId, lead!.ownerChatId);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "below the owner level, a group's manager runs only a group a teammate made, clears only their own, and never takes out an owner-level member",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, sql, tech, priya, sam } = yield* seed;
      const probe = <A, E extends { readonly message: string }>(action: Effect.Effect<A, E>) =>
        action.pipe(
          Effect.match({ onFailure: (error) => error.message, onSuccess: () => "allowed" }),
        );
      const level = (who: typeof priya, access: "member" | "co_owner") =>
        sql`UPDATE avalon_people SET access = ${access} WHERE org_id = ${orgId} AND person_id = ${who.personId}`;
      const memberOf = (chatId: AvalonChatId, who: typeof priya, viewer = owner) =>
        groups
          .members([viewer], { chatId })
          .pipe(
            Effect.map(({ members }) =>
              members.find(
                (row) =>
                  row.leftAt === null &&
                  row.principal._tag === "person" &&
                  row.principal.personId === who.personId,
              )!,
            ),
          );
      // Sam makes a group: Sam runs it and may clear it; Priya, in it, may do neither.
      const made = yield* groups.create([sam], {
        orgId,
        title: "Invented crew",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const crew = made.chatId;
      assert.include(yield* groups.members([sam], { chatId: crew }), {
        canManage: true,
        canClear: true,
      });
      assert.include(yield* groups.members([priya], { chatId: crew }), {
        canManage: false,
        canClear: false,
      });
      assert.equal(yield* probe(chats.clear([sam], { chatId: crew, preview: true })), "allowed");
      // Running it makes Sam no owner side: an item waiting on Priya is hers to settle, not his.
      const onPriya = yield* chats.addWaiting(sam, {
        chatId: crew,
        personId: priya.personId,
        messageId: null,
        widgetId: null,
        reason: "mention",
      });
      assert.notEqual(
        yield* probe(
          chats.resolveWaiting(sam, { waitingId: onPriya.waitingId, resolution: "done" }),
        ),
        "allowed",
      );
      // Priya is a co-owner now: Sam, who runs it, still never takes her out of it.
      yield* level(priya, "co_owner");
      assert.deepEqual((yield* groups.members([sam], { chatId: crew })).keptIn, [
        (yield* memberOf(crew, priya, sam)).memberId,
      ]);
      assert.deepEqual((yield* groups.members([priya], { chatId: crew })).keptIn, []);
      assert.equal(
        yield* probe(
          groups.removeMember([sam], {
            chatId: crew,
            memberId: (yield* memberOf(crew, priya, sam)).memberId,
          }),
        ),
        "Only an owner can take another owner out of a group.",
      );
      yield* level(priya, "member");
      // Sam leaves: Priya takes it over and runs it, but it isn't hers to clear.
      yield* groups.removeMember([sam], {
        chatId: crew,
        memberId: (yield* memberOf(crew, sam, sam)).memberId,
      });
      assert.include(yield* groups.members([priya], { chatId: crew }), {
        canManage: true,
        canClear: false,
      });
      assert.notEqual(
        yield* probe(chats.clear([priya], { chatId: crew, preview: true })),
        "allowed",
      );
      // The owner's group: Sam joined first, Priya later; when the owner leaves, a co-owner in it
      // takes it over, not the teammate who has been there longest.
      const ownersGroup = (yield* groups.create([owner], {
        orgId,
        title: "Invented launch",
        agentIds: [tech],
        personIds: [sam.personId],
      })).chatId;
      yield* TestClock.adjust("1 minute");
      yield* groups.addMember([owner], {
        chatId: ownersGroup,
        principal: { _tag: "person", personId: priya.personId },
      });
      yield* level(priya, "co_owner");
      yield* groups.removeMember([owner], {
        chatId: ownersGroup,
        memberId: (yield* memberOf(ownersGroup, owner)).memberId,
      });
      assert.equal((yield* memberOf(ownersGroup, priya, priya)).role, "owner");
      assert.equal((yield* memberOf(ownersGroup, sam, priya)).role, "member");
      // Demoted, she keeps the stored role but runs nothing the owner level made.
      yield* level(priya, "member");
      assert.include(yield* groups.members([priya], { chatId: ownersGroup }), {
        canManage: false,
        canClear: false,
      });
      assert.notEqual(
        yield* probe(groups.rename([priya], { chatId: ownersGroup, title: "Mine" })),
        "allowed",
      );
      // The Company chat is never a teammate's to rename or delete, whoever made the group.
      const company = (yield* groups.create([sam], {
        orgId,
        title: "Invented company",
        agentIds: [tech],
        personIds: [],
      })).chatId;
      yield* sql`UPDATE avalon_chats SET team_id = ${AVALON_COMPANY_CHAT_TEAM_ID} WHERE chat_id = ${company}`;
      assert.notEqual(
        yield* probe(groups.rename([sam], { chatId: company, title: "Ours" })),
        "allowed",
      );
      assert.notEqual(yield* probe(groups.remove([sam], { chatId: company })), "allowed");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a teammate never wipes a group an owner or co-owner is in, nor a Confirm someone waits on",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, sql, tech, priya, sam, say } = yield* seed;
      const probe = <A, E extends { readonly message: string }>(action: Effect.Effect<A, E>) =>
        action.pipe(
          Effect.match({ onFailure: (error) => error.message, onSuccess: () => "allowed" }),
        );
      const { chatId } = yield* groups.create([sam], {
        orgId,
        title: "Invented crew",
        agentIds: [tech],
        personIds: [priya.personId, owner.personId],
      });
      // The owner is in it: Sam, who made it and runs it, neither clears nor deletes it.
      assert.equal(
        yield* probe(chats.clear([sam], { chatId, preview: true })),
        "An owner is in this group, so only an owner can clear it.",
      );
      assert.equal(
        yield* probe(groups.remove([sam], { chatId })),
        "An owner is in this group, so only an owner can delete it.",
      );
      assert.include(yield* groups.members([sam], { chatId }), {
        canManage: true,
        canClear: false,
      });
      const { members } = yield* groups.members([sam], { chatId });
      const ownerRow = members.find(
        (row) => row.principal._tag === "person" && row.principal.personId === owner.personId,
      )!;
      yield* groups.removeMember([owner], { chatId, memberId: ownerRow.memberId });
      // Cards answered, expired or closed keep the plans of the options nobody tapped: those wait
      // for nothing. One still open waits on someone's tap: not cleared from under them.
      yield* say(priya, chatId, "Invented: which van?");
      const [line] = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
        FROM avalon_messages WHERE chat_id = ${chatId} ORDER BY seq DESC LIMIT 1`;
      const card = (widgetId: string, closed: boolean) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
              type, revision, state_json, awaiting_json, closed_at, updated_at)
            VALUES (${widgetId}, ${orgId}, ${chatId}, ${line!.messageId}, 'native', 'choice', 1,
              '{}', '[]', ${closed ? "1970-01-01T00:00:00.000Z" : null}, '1970-01-01T00:00:00.000Z')`;
          yield* sql`INSERT INTO avalon_card_plans (org_id, widget_id, option_id, chat_id, plan_json,
              created_at, ran_message_id)
            VALUES (${orgId}, ${widgetId}, 'other', ${chatId}, '{}', 0, NULL)`;
        });
      for (const done of ["w-declined", "w-expired", "w-closed"]) yield* card(done, true);
      assert.include(yield* groups.members([sam], { chatId }), { canClear: true });
      yield* card("w-confirm", false);
      assert.equal(
        yield* probe(chats.clear([sam], { chatId, preview: true })),
        "A Confirm card here still waits on someone's tap. Clear the group once it is answered, or ask an owner.",
      );
      assert.include(yield* groups.members([sam], { chatId }), { canClear: false });
      yield* sql`UPDATE avalon_card_plans SET ran_message_id = 'ran' WHERE widget_id = 'w-confirm'`;
      // Teammates only, nothing waiting: the maker clears it and deletes it.
      assert.include(yield* groups.members([sam], { chatId }), { canClear: true });
      assert.equal(yield* probe(chats.clear([sam], { chatId, preview: true })), "allowed");
      assert.equal(yield* probe(groups.remove([sam], { chatId })), "allowed");
    }).pipe(Effect.provide(layer)),
);

it.effect("taking over a group never widens its history for a teammate", () =>
  Effect.gen(function* () {
    const { groups, owner, orgId, sql, tech, priya, sam, say } = yield* seed;
    const { chatId } = yield* groups.create([owner], {
      orgId,
      title: "Invented launch",
      agentIds: [tech],
      personIds: [sam.personId],
    });
    yield* say(sam, chatId, "Invented early line, before Priya");
    yield* groups.addMember([owner], {
      chatId,
      principal: { _tag: "person", personId: priya.personId },
    });
    const { members } = yield* groups.members([owner], { chatId });
    const idOf = (personId: AvalonPersonId) =>
      members.find((row) => row.principal._tag === "person" && row.principal.personId === personId)!
        .memberId;
    yield* groups.removeMember([owner], { chatId, memberId: idOf(sam.personId) });
    yield* groups.removeMember([owner], { chatId, memberId: idOf(owner.personId) });
    const [row] = yield* sql<{ floor: number | null; joined: number; role: string }>`
      SELECT ${historyFloor(sql, orgId, chatId)} AS floor, m.joined_seq AS joined, m.role
      FROM avalon_chat_members m WHERE m.chat_id = ${chatId} AND m.person_id = ${priya.personId}`;
    assert.strictEqual(row!.role, "owner");
    assert.isAtLeast(row!.floor ?? 0, row!.joined);
  }).pipe(Effect.provide(layer)),
);

it.effect("no group of a teammate's puts together a pair the owner kept apart", () =>
  Effect.gen(function* () {
    const { groups, owner, orgId, growth, priya, sam } = yield* seed;
    yield* Reach.setLimit({
      orgId,
      by: owner.personId,
      a: Reach.person(priya.personId),
      b: Reach.agent(growth),
      restricted: true,
    });
    const refusal =
      "Someone in this group can't message them here, so they can't be in it together.";
    // Sam may message both, but they may not message each other: not at making it...
    assert.deepInclude(
      yield* Effect.flip(
        groups.create([sam], {
          orgId,
          title: "Invented mix",
          agentIds: [growth],
          personIds: [priya.personId],
        }),
      ),
      { reason: "not_allowed", message: refusal },
    );
    // ...nor by adding one to a group the other is already in.
    const { chatId } = yield* groups.create([sam], {
      orgId,
      title: "Invented mix",
      agentIds: [],
      personIds: [priya.personId],
    });
    assert.deepInclude(
      yield* Effect.flip(
        groups.addMember([sam], { chatId, principal: { _tag: "agent", agentId: growth } }),
      ),
      { reason: "not_allowed", message: refusal },
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "earlier messages never cross a pair kept apart, and are not offered where only owners were",
  () =>
    Effect.gen(function* () {
      const { groups, chats, owner, orgId, tech, priya, sam, say, sql } = yield* seed;
      const add = (by: typeof sam, chatId: AvalonChatId, showEarlier: boolean) =>
        groups.addMember([by], {
          chatId,
          principal: { _tag: "person", personId: priya.personId },
          showEarlier,
        });
      const canShow = (by: typeof sam, chatId: AvalonChatId) =>
        Effect.map(groups.members([by], { chatId }), (group) => group.canShowEarlier === true);
      // Only owners so far: nothing earlier to show, so no form offers it.
      const alone = yield* groups.create([owner], {
        orgId,
        title: "Owners",
        agentIds: [tech],
        personIds: [],
      });
      yield* say(owner, alone.chatId, "Only owners were here");
      assert.isFalse(yield* canShow(owner, alone.chatId));

      // Sam's group: Lee wrote here and left, and the owner keeps Lee and Priya apart.
      const lee = AvalonPersonId.make("lee");
      yield* sql`INSERT INTO avalon_people ${sql.insert({
        ...(yield* sql`SELECT * FROM avalon_people WHERE org_id = ${orgId}
        AND person_id = ${priya.personId}`)[0],
        person_id: lee,
        handle: "lee",
        display_name: "Lee",
      })}`;
      const { chatId } = yield* groups.create([sam], {
        orgId,
        title: "Loading bay",
        agentIds: [],
        personIds: [lee],
      });
      yield* say({ ...sam, personId: lee }, chatId, "Lee's note before leaving");
      assert.isTrue(yield* canShow(sam, chatId));
      const { members } = yield* groups.members([sam], { chatId });
      yield* groups.removeMember([sam], {
        chatId,
        memberId: members.find((row) => row.displayName === "Lee")!.memberId,
      });
      yield* Reach.setLimit({
        orgId,
        by: owner.personId,
        a: Reach.person(priya.personId),
        b: Reach.person(lee),
        restricted: true,
      });
      assert.deepInclude(yield* Effect.flip(add(sam, chatId, true)), {
        reason: "not_allowed",
        message:
          "Someone who was in this group can't message them here, so add them without earlier messages.",
      });
      yield* add(sam, chatId, false);
      const history = yield* chats.history([priya], { chatId, beforeSeq: 100, limit: 50 });
      assert.deepStrictEqual(history.messages, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("owner-level group management keeps membership and private-chat boundaries", () =>
  Effect.gen(function* () {
    const { groups, chats, owner, orgId, sql, tech, growth, priya, sam } = yield* seed;
    yield* sql`UPDATE avalon_people SET access = 'co_owner'
      WHERE org_id = ${orgId} AND person_id = ${priya.personId}`;
    const privateChat = yield* chats.createDirect(owner, { orgId, agentId: tech });
    const probe = <A, E extends { readonly message: string }>(action: Effect.Effect<A, E>) =>
      action.pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => "allowed" }),
      );
    const results = [];
    for (const actor of [owner, priya, sam]) {
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Shipping",
        agentIds: [tech, growth],
        personIds: [priya.personId, sam.personId],
      });
      const { members } = yield* groups.members([owner], { chatId });
      const memberId = members.find(
        (row) => row.principal._tag === "agent" && row.principal.agentId === tech,
      )!.memberId;
      results.push({
        canManage: (yield* groups.members([actor], { chatId })).canManage,
        rename: yield* probe(groups.rename([actor], { chatId, title: "Dispatch" })),
        setLead: yield* probe(groups.setLead([actor], { chatId, agentId: growth })),
        removeMember: yield* probe(groups.removeMember([actor], { chatId, memberId })),
        addMember: yield* probe(
          groups.addMember([actor], { chatId, principal: { _tag: "agent", agentId: tech } }),
        ),
        clear: yield* probe(chats.clear([actor], { chatId, preview: true })),
        delete: yield* probe(groups.remove([actor], { chatId })),
        privateHistory: yield* probe(
          chats.history([actor], { chatId: privateChat.chatId, beforeSeq: 100, limit: 10 }),
        ),
      });
    }
    const pair = yield* groups.withPerson([owner], { orgId, personId: priya.personId });
    for (const actor of [owner, priya]) {
      assert.equal((yield* groups.members([actor], { chatId: pair.chatId })).canManage, false);
      assert.equal(
        yield* probe(groups.rename([actor], { chatId: pair.chatId, title: "Not a company group" })),
        "A direct chat stays between the two of you. Make a group instead.",
      );
      assert.equal(
        yield* probe(chats.clear([actor], { chatId: pair.chatId, preview: true })),
        // Neither of the two holds the chat's owner role, so neither clears it for the other.
        "A chat between two people can't be cleared.",
      );
    }
    const groupRefusal = "Only the person who runs this group or an owner in it can change it.";
    const opened = {
      canManage: true,
      rename: "allowed",
      setLead: "allowed",
      removeMember: "allowed",
      addMember: "allowed",
      clear: "allowed",
      delete: "allowed",
    };
    const closed = {
      canManage: false,
      rename: groupRefusal,
      setLead: groupRefusal,
      removeMember: groupRefusal,
      addMember: groupRefusal,
      clear: "Only an owner or the teammate who made this group and still runs it can clear it.",
      delete: groupRefusal,
    };
    assert.deepStrictEqual(results, [
      { ...opened, privateHistory: "allowed" },
      { ...opened, privateHistory: "Avalon Flow record not found." },
      { ...closed, privateHistory: "Avalon Flow record not found." },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "headline group flow: parallel named answers, default vs single named, no-answerer Discuss chat, and reaction-only reply",
  () =>
    Effect.gen(function* () {
      const { groups, chats, queue, owner, orgId, tech, growth, priya, say, events, wake, sql } =
        yield* seed;
      const wokenFor = (messageId: AvalonMessageId) =>
        events.pipe(
          Effect.map((rows) =>
            rows
              .filter((row) => row.messageId === messageId)
              .map((row) => row.agentId)
              .toSorted(),
          ),
        );

      // 1. Group with a default answerer (Tech lead) and a second agent (Growth lead).
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Launch HQ",
        agentIds: [tech, growth],
        leadAgentId: tech,
        personIds: [priya.personId],
      });

      // 1a. Both agents named: both start and finish complete interleaved multi-message answers.
      const askBoth = yield* say(
        priya,
        chatId,
        "@Tech lead @Growth lead Give full launch updates.",
      );
      assert.deepStrictEqual(yield* wokenFor(askBoth.messageId), ["growth", "tech"]);
      const techTurn = yield* wake(tech);
      const growthTurn = yield* wake(growth);
      const t1 = yield* say(techTurn, chatId, "Tech part 1: deploys green.");
      const g1 = yield* say(growthTurn, chatId, "Growth part 1: waitlist at 420.");
      const t2 = yield* say(techTurn, chatId, "Tech part 2: rollbacks verified.");
      const g2 = yield* say(growthTurn, chatId, "Growth part 2: press kit ready.");
      assert.deepStrictEqual(
        [t1, g1, t2, g2].map((m) => m.status),
        ["posted", "posted", "posted", "posted"],
      );
      yield* queue.finish({ orgId, wakeupId: techTurn.wakeupId, status: "completed" });
      yield* queue.finish({ orgId, wakeupId: growthTurn.wakeupId, status: "completed" });

      // 1b. Nobody named: only the default answerer (Tech lead) wakes; Growth stays silent.
      const unnamed = yield* say(priya, chatId, "Anyone see errors on staging?");
      assert.deepStrictEqual(yield* wokenFor(unnamed.messageId), ["tech"]);
      const defaultTurn = yield* wake(tech);
      yield* say(defaultTurn, chatId, "Zero errors on staging.");
      yield* queue.finish({ orgId, wakeupId: defaultTurn.wakeupId, status: "completed" });

      const humanReply = yield* say(owner, chatId, "I saw the same thing.", unnamed.messageId);
      assert.deepStrictEqual(yield* wokenFor(humanReply.messageId), []);

      // 1c. One agent named (@Growth lead): Growth wakes and default answerer stays silent.
      const onlyGrowth = yield* say(
        priya,
        chatId,
        "@Growth lead Send the signup count.",
        humanReply.messageId,
      );
      assert.deepStrictEqual(yield* wokenFor(onlyGrowth.messageId), ["growth"]);
      const growthOnlyTurn = yield* wake(growth);
      // 1d. Reaction-only agent reply works in a group without requiring text.
      const reacted = yield* chats.react(growthOnlyTurn, {
        chatId,
        messageId: onlyGrowth.messageId,
        emoji: "👍",
        on: true,
      });
      assert.strictEqual(reacted.emoji, "👍");
      yield* queue.finish({ orgId, wakeupId: growthOnlyTurn.wakeupId, status: "completed" });
      const historyAfterReact = yield* chats.history([priya], {
        chatId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isTrue(
        (historyAfterReact.reactions ?? []).some(
          (r) => r.messageId === onlyGrowth.messageId && r.emoji === "👍" && r.removedAt === null,
        ),
      );

      // 2. No-answerer group (Discuss task chat): unnamed wakes nobody and posts no notice; @Name wakes only that agent.
      const discuss = yield* groups.create([owner], {
        orgId,
        title: "Discuss W-42",
        agentIds: [tech, growth],
        leadAgentId: null,
        personIds: [priya.personId],
      });
      const chatsBefore = yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM avalon_chats WHERE org_id = ${orgId}`;
      const quietMsg = yield* say(
        priya,
        discuss.chatId,
        "Thinking out loud before pinging anyone.",
      );
      assert.deepStrictEqual(yield* wokenFor(quietMsg.messageId), []);
      const chatsAfter = yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM avalon_chats WHERE org_id = ${orgId}`;
      assert.strictEqual(chatsAfter[0]!.n, chatsBefore[0]!.n);
      const discussHistory = yield* chats.history([priya], {
        chatId: discuss.chatId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.deepStrictEqual(
        discussHistory.messages.map((m) => m.body),
        ["Thinking out loud before pinging anyone."],
      );
      const pingGrowth = yield* say(priya, discuss.chatId, "@Growth lead What do you think?");
      assert.deepStrictEqual(yield* wokenFor(pingGrowth.messageId), ["growth"]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "ambiguous @Name names every matching member, wakes a named agent even without default answerer, and a fuller form picks only one",
  () =>
    Effect.gen(function* () {
      const { repo, groups, owner, orgId, tech, priya, sam, lead, say, events } = yield* seed;
      const sam2 = AvalonPersonId.make("sam-2");
      yield* repo.insertPerson({
        orgId,
        personId: sam2,
        handle: "sam_lee",
        displayName: "Sam",
        githubLogin: null,
        createdAt: at,
      });
      const samPatel = AvalonPersonId.make("sam-patel");
      yield* repo.insertPerson({
        orgId,
        personId: samPatel,
        handle: "sam_patel",
        displayName: "Sam Patel",
        githubLogin: null,
        createdAt: at,
      });
      // Two people named Sam plus a fuller-name Sam Patel.
      const twoSams = yield* groups.create([owner], {
        orgId,
        title: "Two Sams",
        agentIds: [],
        personIds: [sam.personId, sam2, samPatel],
      });
      const samMembers = (yield* groups.members([owner], { chatId: twoSams.chatId })).members;
      const memberIdOfPerson = (personId: AvalonPersonId) =>
        samMembers.find((m) => m.principal._tag === "person" && m.principal.personId === personId)!
          .memberId;

      const askBothSams = yield* say(owner, twoSams.chatId, "@Sam can you check the stock?");
      assert.deepStrictEqual(
        [...askBothSams.mentions].toSorted(),
        [memberIdOfPerson(sam.personId), memberIdOfPerson(sam2)].toSorted(),
      );
      // A fuller form (full name or distinguishing handle) names only the matching member.
      const askFullName = yield* say(owner, twoSams.chatId, "@Sam Patel can you check?");
      assert.deepStrictEqual(askFullName.mentions, [memberIdOfPerson(samPatel)]);
      const askHandle = yield* say(owner, twoSams.chatId, "@sam_lee can you check?");
      assert.deepStrictEqual(askHandle.mentions, [memberIdOfPerson(sam2)]);

      // Agent and person both named Priya in a group whose default answerer is Tech lead
      // (and again in a group with no default answerer): @Priya names BOTH, and agent Priya
      // wakes because it was named (never as default answerer, and Tech lead does not wake).
      const agentPriya = yield* lead("agent-priya", "Priya");
      const withDefault = yield* groups.create([owner], {
        orgId,
        title: "Shared Priya with default",
        agentIds: [tech, agentPriya],
        leadAgentId: tech,
        personIds: [priya.personId],
      });
      const priyaMembers = (yield* groups.members([owner], { chatId: withDefault.chatId })).members;
      const agentPriyaMember = priyaMembers.find(
        (m) => m.principal._tag === "agent" && m.principal.agentId === agentPriya,
      )!.memberId;
      const personPriyaMember = priyaMembers.find(
        (m) => m.principal._tag === "person" && m.principal.personId === priya.personId,
      )!.memberId;
      const askPriya = yield* say(owner, withDefault.chatId, "@Priya please look");
      assert.deepStrictEqual(
        [...askPriya.mentions].toSorted(),
        [agentPriyaMember, personPriyaMember].toSorted(),
      );
      const wokenWithDefault = (yield* events)
        .filter((row) => row.messageId === askPriya.messageId)
        .map((row) => row.agentId);
      assert.deepStrictEqual(wokenWithDefault, [agentPriya]);

      const noDefault = yield* groups.create([owner], {
        orgId,
        title: "Shared Priya no default",
        agentIds: [agentPriya],
        leadAgentId: null,
        personIds: [priya.personId],
      });
      const askPriyaNoDefault = yield* say(owner, noDefault.chatId, "@Priya please look");
      assert.strictEqual(askPriyaNoDefault.mentions.length, 2);
      const wokenNoDefault = (yield* events)
        .filter((row) => row.messageId === askPriyaNoDefault.messageId)
        .map((row) => row.agentId);
      assert.deepStrictEqual(wokenNoDefault, [agentPriya]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "owner Stop all notifies a teammate privately when their queued question is dropped, and posts nothing in the group",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, growth, priya, say } = yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Order ops",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      // Priya asks two agents; both stay queued. Owner also asks one that stays queued.
      yield* say(priya, chatId, "@Tech lead @Growth lead can you check the order?");
      yield* say(owner, chatId, "@Tech lead check my own note too");
      const systemBefore = yield* sql<{ n: number }>`SELECT count(*) AS n FROM avalon_messages
        WHERE org_id = ${orgId} AND author_kind = 'system'`;
      const result = yield* stop.stopAll([owner], { chatId });
      assert.deepStrictEqual(result, { interrupted: 0, cancelled: 3 });

      // Nothing is posted into the group chat.
      assert.deepStrictEqual(
        yield* sql`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${chatId} AND author_kind = 'system'`,
        [],
      );
      // Priya gets exactly one private "went unanswered" line in her direct chat, and owner gets none for their own stop.
      const privateLines = yield* sql<{ body: string; personId: string }>`
        SELECT m.body, cm.person_id AS "personId"
        FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        JOIN avalon_chat_members cm ON cm.org_id = c.org_id AND cm.chat_id = c.chat_id
          AND cm.principal_kind = 'person' AND cm.left_at IS NULL
        WHERE m.org_id = ${orgId} AND m.author_kind = 'system' AND c.kind = 'direct'`;
      assert.strictEqual(privateLines.length, systemBefore[0]!.n + 1);
      assert.strictEqual(privateLines[0]!.personId, priya.personId);
      assert.include(privateLines[0]!.body, "went unanswered");
      assert.include(privateLines[0]!.body, "Order ops");
      assert.include(privateLines[0]!.body, "can you check the order?");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "stopAll fails without committing queued cancellations when a running turn cannot be interrupted because nothing is attached",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, growth, priya, say, wake } = yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Detached ops",
        agentIds: [tech, growth],
        personIds: [priya.personId],
      });
      const asked = yield* say(priya, chatId, "@Tech lead @Growth lead check the invoice");
      yield* wake(tech);
      const err = yield* Effect.flip(stop.stopAll([owner], { chatId }));
      assert.strictEqual(err._tag === "AvalonChatError" ? err.reason : undefined, "unavailable");
      assert.deepStrictEqual(
        yield* sql<{ state: string }>`SELECT state FROM avalon_events
          WHERE org_id = ${orgId} AND agent_id = ${growth}
            AND json_extract(json, '$.messageId') = ${asked.messageId}`,
        [{ state: "queued" }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT 1 FROM avalon_messages
          WHERE org_id = ${orgId} AND message_id = ${`${STORED_ID.stopUnanswered}${asked.messageId}`}`,
        [],
      );
    }).pipe(Effect.provide(layer)),
);

const recordStops = Effect.fn("test.recordStops")(function* () {
  const stop = yield* AvalonStop.AvalonStop;
  const stopped: Array<AvalonWakeupId> = [];
  yield* stop.attach({
    pause: () => Effect.void,
    resume: () => Effect.void,
    interrupt: (_orgId, wakeupId) =>
      Effect.sync(() => {
        stopped.push(wakeupId);
        return "requested" as const;
      }),
  });
  return { stop, stopped };
});

const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => {
      const { reason, message } = error as { readonly reason?: string; readonly message?: string };
      return { reason, message };
    }),
  );

it.effect(
  "any active member of a group can stop agents there, even with an owner in it; a removed member cannot",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, growth, priya, sam, say, wake } = yield* seed;
      const { stop, stopped } = yield* recordStops();
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Market stall",
        agentIds: [tech, growth],
        personIds: [priya.personId, sam.personId],
      });
      const asked = yield* say(sam, chatId, "@Tech lead @Growth lead check the stock");
      const running = yield* wake(tech);
      assert.isTrue((yield* groups.members([priya], { chatId })).canStopAgents);
      assert.isTrue((yield* groups.members([sam], { chatId })).canStopAgents);
      assert.isTrue((yield* groups.members([owner], { chatId })).canStopAgents);
      // Priya is a regular member who neither created the group nor started Sam's turn; she can stop.
      assert.deepStrictEqual(yield* stop.stopAll([priya], { chatId }), {
        interrupted: 1,
        cancelled: 1,
      });
      assert.deepStrictEqual(stopped, [running.wakeupId]);
      assert.deepStrictEqual(
        yield* sql<{ state: string }>`SELECT state FROM avalon_events
          WHERE org_id = ${orgId} AND agent_id = ${growth}
            AND json_extract(json, '$.messageId') = ${asked.messageId}`,
        [{ state: "expired" }],
      );
      // Once Priya leaves, she gets the exact same answer as for a missing chat or run.
      const [priyaIn] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chatId} AND person_id = ${priya.personId}`;
      yield* groups.removeMember([owner], {
        chatId,
        memberId: AvalonMemberId.make(priyaIn!.memberId),
      });
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
      yield* say(sam, chatId, "@Tech lead check again");
      const afterLeave = yield* wake(tech);
      const missingChat = yield* refusal(
        stop.stopAll([priya], { chatId: AvalonChatId.make("no-such-chat") }),
      );
      const missingRun = yield* refusal(
        stop.interrupt([priya], { orgId, wakeupId: AvalonWakeupId.make("no-such-run") }),
      );
      assert.deepStrictEqual(yield* refusal(stop.stopAll([priya], { chatId })), missingChat);
      assert.deepStrictEqual(
        yield* refusal(stop.interrupt([priya], { orgId, wakeupId: afterLeave.wakeupId })),
        missingRun,
      );
      assert.deepStrictEqual(stopped, [running.wakeupId]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "any active member stops agents whether or not an owner is in the group and whether or not they created it",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, priya, sam, say, wake } = yield* seed;
      const { stop, stopped } = yield* recordStops();
      // Priya made both groups as a co-owner, and is a regular member now; Sam is a non-creator member.
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${priya.personId}`;
      const alone = yield* groups.create([priya], {
        orgId,
        title: "Pop-up crew",
        agentIds: [tech],
        personIds: [sam.personId],
      });
      const withOwner = yield* groups.create([priya], {
        orgId,
        title: "Weekend market",
        agentIds: [tech],
        personIds: [sam.personId, owner.personId],
      });
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${priya.personId}`;

      yield* say(priya, alone.chatId, "@Tech lead count the float");
      const priyasTurn = yield* wake(tech);
      assert.isTrue((yield* groups.members([priya], { chatId: alone.chatId })).canStopAgents);
      assert.isTrue((yield* groups.members([sam], { chatId: alone.chatId })).canStopAgents);
      assert.deepStrictEqual(
        yield* stop.interrupt([sam], { orgId, wakeupId: priyasTurn.wakeupId }),
        { interrupted: true },
      );
      assert.deepStrictEqual(stopped, [priyasTurn.wakeupId]);

      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
      yield* say(sam, withOwner.chatId, "@Tech lead price the jars");
      const inOwners = yield* wake(tech);
      assert.isTrue((yield* groups.members([priya], { chatId: withOwner.chatId })).canStopAgents);
      assert.isTrue((yield* groups.members([sam], { chatId: withOwner.chatId })).canStopAgents);
      assert.deepStrictEqual(yield* stop.stopAll([priya], { chatId: withOwner.chatId }), {
        interrupted: 1,
        cancelled: 0,
      });
      assert.deepStrictEqual(stopped, [priyasTurn.wakeupId, inOwners.wakeupId]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "anyone outside a group, an owner or co-owner too, hears on every stop path what a missing run gets",
  () =>
    Effect.gen(function* () {
      const { sql, groups, owner, orgId, tech, priya, sam, say, wake } = yield* seed;
      const { stop, stopped } = yield* recordStops();
      const backOffice = yield* groups.create([owner], {
        orgId,
        title: "Back office",
        agentIds: [tech],
        personIds: [sam.personId],
      });
      yield* say(sam, backOffice.chatId, "@Tech lead file the receipts");
      const samsTurn = yield* wake(tech);
      const missing = (who: typeof priya) =>
        refusal(stop.interrupt([who], { orgId, wakeupId: AvalonWakeupId.make("no-such-run") }));
      const missingChat = (who: typeof priya) =>
        refusal(stop.stopAll([who], { chatId: AvalonChatId.make("no-such-chat") }));
      assert.deepStrictEqual(
        yield* refusal(stop.interrupt([priya], { orgId, wakeupId: samsTurn.wakeupId })),
        yield* missing(priya),
      );
      assert.deepStrictEqual(
        yield* refusal(stop.stopAll([priya], { chatId: backOffice.chatId })),
        yield* missingChat(priya),
      );

      // Sam, a co-owner, makes a group the owner isn't in: the owner can't stop its agents.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${sam.personId}`;
      const stall = yield* groups.create([sam], {
        orgId,
        title: "Market stall",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      yield* say(priya, stall.chatId, "@Tech lead count the float");
      const priyasTurn = yield* wake(tech);
      assert.deepStrictEqual(
        yield* refusal(stop.interrupt([owner], { orgId, wakeupId: priyasTurn.wakeupId })),
        yield* missing(owner),
      );
      assert.deepStrictEqual(
        yield* refusal(stop.stopAll([owner], { chatId: stall.chatId })),
        yield* missingChat(owner),
      );
      assert.deepStrictEqual(stopped, []);
      // The co-owner in it may.
      assert.deepStrictEqual(yield* stop.stopAll([sam], { chatId: stall.chatId }), {
        interrupted: 1,
        cancelled: 0,
      });
      assert.deepStrictEqual(stopped, [priyasTurn.wakeupId]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a group's owner leaving hands the role to who joined first, and every remaining member can still stop",
  () =>
    Effect.gen(function* () {
      const { sql, repo, groups, orgId, tech, priya, sam, say, wake } = yield* seed;
      const { stop, stopped } = yield* recordStops();
      yield* repo.insertPerson({
        orgId,
        personId: AvalonPersonId.make("ravi"),
        handle: AvalonPersonId.make("ravi"),
        displayName: AvalonPersonId.make("Ravi"),
        githubLogin: null,
        createdAt: at,
      });
      const ravi = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("ravi") };
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${sam.personId}`;
      const { chatId } = yield* groups.create([sam], {
        orgId,
        title: "Pop-up crew",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      yield* groups.addMember([sam], {
        chatId,
        principal: { _tag: "person", personId: ravi.personId },
      });
      yield* sql`UPDATE avalon_chat_members SET joined_at = '2026-12-09T00:00:00.000Z'
        WHERE chat_id = ${chatId} AND person_id = ${ravi.personId}`;
      const [samIn] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chatId} AND person_id = ${sam.personId}`;
      yield* groups.removeMember([sam], { chatId, memberId: AvalonMemberId.make(samIn!.memberId) });

      assert.deepStrictEqual(
        yield* sql`SELECT person_id AS "personId" FROM avalon_chat_members
          WHERE chat_id = ${chatId} AND role = 'owner' AND left_at IS NULL`,
        [{ personId: priya.personId }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT body, group_manager_json AS "manager" FROM avalon_messages
          WHERE chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.groupOwner}%`}`,
        [{ body: "Priya now manages this group.", manager: '{"name":"Priya"}' }],
      );
      yield* say(priya, chatId, "@Tech lead pack the van");
      const running = yield* wake(tech);
      assert.isTrue((yield* groups.members([priya], { chatId })).canStopAgents);
      assert.isTrue((yield* groups.members([ravi], { chatId })).canStopAgents);
      // Sam left, so Sam gets the missing-run answer; Ravi is still in the group and can stop.
      assert.deepStrictEqual(
        yield* refusal(stop.interrupt([sam], { orgId, wakeupId: running.wakeupId })),
        yield* refusal(
          stop.interrupt([sam], { orgId, wakeupId: AvalonWakeupId.make("no-such-run") }),
        ),
      );
      assert.deepStrictEqual(stopped, []);
      assert.deepStrictEqual(yield* stop.interrupt([ravi], { orgId, wakeupId: running.wakeupId }), {
        interrupted: true,
      });
      assert.deepStrictEqual(stopped, [running.wakeupId]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "the last person leaving a group stops its running turns, lets its agents go and archives it",
  () =>
    Effect.gen(function* () {
      const { sql, groups, orgId, tech, sam, say, wake } = yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const aborted: Array<AvalonWakeupId> = [];
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        abort: (_orgId, wakeupId) => Effect.sync(() => void aborted.push(wakeupId)),
      });
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${sam.personId}`;
      const { chatId } = yield* groups.create([sam], {
        orgId,
        title: "Night shift",
        agentIds: [tech],
        personIds: [],
      });
      yield* say(sam, chatId, "@Tech lead count the till");
      const running = yield* wake(tech);
      const [samIn] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members WHERE chat_id = ${chatId} AND person_id = ${sam.personId}`;
      yield* groups.removeMember([sam], { chatId, memberId: AvalonMemberId.make(samIn!.memberId) });

      assert.deepStrictEqual(aborted, [running.wakeupId]);
      const [chat] = yield* sql<{ archived: number }>`SELECT archived_at IS NOT NULL AS archived
        FROM avalon_chats WHERE chat_id = ${chatId}`;
      assert.strictEqual(chat?.archived, 1);
      assert.deepStrictEqual(
        yield* sql`SELECT principal_kind AS "kind" FROM avalon_chat_members
          WHERE chat_id = ${chatId} AND left_at IS NULL`,
        [],
      );
      const [turn] = yield* sql<{ aborted: number }>`SELECT aborted_at IS NOT NULL AS aborted
        FROM avalon_wakeups WHERE wakeup_id = ${running.wakeupId}`;
      assert.strictEqual(turn?.aborted, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect("a hand-over clients hear of only once it is stored", () =>
  Effect.gen(function* () {
    const { sql, repo, groups, orgId, tech, priya, sam } = yield* seed;
    const hub = yield* Hub.AvalonChatHub;
    const heard = yield* Queue.unbounded<string>();
    yield* (yield* hub.subscribeAll).pipe(
      Stream.runForEach((event) =>
        event.type === "message.posted" ? Queue.offer(heard, event.message.messageId) : Effect.void,
      ),
      Effect.forkScoped,
    );
    yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${sam.personId}`;
    const { chatId } = yield* groups.create([sam], {
      orgId,
      title: "Pop-up crew",
      agentIds: [tech],
      personIds: [priya.personId],
    });
    yield* sql`UPDATE avalon_chat_members SET left_at = '2026-12-09T00:00:00.000Z'
      WHERE chat_id = ${chatId} AND person_id = ${sam.personId}`;
    const handOver = (at: string) =>
      afterPersonLeft(orgId, chatId, at, { stop: Option.none(), presence: Option.none() }).pipe(
        Effect.provideService(Repository.AvalonChatRepository, repo),
        Effect.provideService(Hub.AvalonChatHub, hub),
      );
    // A transaction that fails after the hand-over stores nothing, so nothing is heard.
    yield* sql
      .withTransaction(
        Effect.andThen(handOver("2026-12-09T01:00:00.000Z"), Effect.fail("rolled back")),
      )
      .pipe(Effect.ignore);
    yield* sql.withTransaction(handOver("2026-12-09T02:00:00.000Z"));
    const first = yield* Queue.take(heard);
    assert.include(first, "2026-12-09T02:00:00.000Z");
    assert.isTrue(Option.isNone(yield* Queue.poll(heard)));
    assert.deepStrictEqual(
      yield* sql`SELECT person_id AS "personId" FROM avalon_chat_members
        WHERE chat_id = ${chatId} AND role = 'owner' AND left_at IS NULL`,
      [{ personId: priya.personId }],
    );
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// Settling an item waiting on someone else and reading others' suggested lines go to whoever is
// owner level now, whatever the group's stored roles say.
it.effect.each([
  {
    name: "(a) a teammate runs the group and the owner is a plain member",
    madeBy: "sam",
    people: [
      ["sam", "member", "owner"],
      ["owner", "owner", "member"],
    ],
  },
  {
    name: "(b) a teammate made the group and a co-owner took it over",
    madeBy: "sam",
    people: [
      ["sam", "member", "member"],
      ["priya", "co_owner", "owner"],
      ["owner", "owner", "member"],
    ],
  },
  {
    name: "(c) a former co-owner, now a teammate, still holds the group's owner role",
    madeBy: null,
    people: [
      ["priya", "member", "owner"],
      ["sam", "member", "member"],
      ["owner", "owner", "member"],
    ],
  },
  {
    name: "(d) the owner's own group",
    madeBy: null,
    people: [
      ["owner", "owner", "owner"],
      ["sam", "member", "member"],
      ["priya", "co_owner", "member"],
    ],
  },
] as const)("$name: settling and suggested lines follow levels now", (row) =>
  Effect.gen(function* () {
    const { chats, owner, orgId, sql, priya, sam } = yield* seed;
    const repo = yield* Repository.AvalonChatRepository;
    const hub = yield* Hub.AvalonChatHub;
    const who = { owner, priya, sam } as const;
    const chatId = AvalonChatId.make("levels-now");
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, made_by_teammate_id)
      VALUES (${chatId}, ${orgId}, 'team_group', 'Invented crew', 0, ${at}, ${row.madeBy})`;
    for (const [id, access, role] of row.people) {
      if (id !== "owner")
        yield* sql`UPDATE avalon_people SET access = ${access} WHERE org_id = ${orgId} AND person_id = ${id}`;
      yield* repo.addMember({
        orgId,
        chatId,
        memberId: AvalonMemberId.make(`levels-${id}`),
        principal: { _tag: "person", personId: who[id].personId },
        role,
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
      });
    }
    for (const [id, access] of row.people) {
      const other = row.people.find(([otherId]) => otherId !== id)![0];
      const ownerLevelNow = access === "owner" || access === "co_owner";
      // Items waiting on the other person, of more than one kind: theirs to settle, or the owner
      // level's.
      for (const reason of ["mention", "question"] as const) {
        const waiting = yield* chats.addWaiting(who[other], {
          chatId,
          personId: who[other].personId,
          messageId: null,
          widgetId: null,
          reason,
        });
        const settled = yield* chats
          .resolveWaiting(who[id], { waitingId: waiting.waitingId, resolution: "done" })
          .pipe(Effect.match({ onFailure: () => "refused", onSuccess: () => "settled" }));
        assert.strictEqual(
          settled,
          ownerLevelNow ? "settled" : "refused",
          `${id} settling ${reason}`,
        );
      }
      // A line the other person was offered and not sent: the owner level's to read.
      yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1 WHERE chat_id = ${chatId}`;
      const [last] = yield* sql<{
        seq: number;
      }>`SELECT last_seq AS seq FROM avalon_chats WHERE chat_id = ${chatId}`;
      const seq = last!.seq;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES (${`suggested-for-${id}`}, ${orgId}, ${chatId}, ${seq}, 'human', ${who[other].personId},
          ${`levels-${other}`}, 'member', 'text', 'Invented suggested words', '[]', 'suggested', ${at})`;
      const { messages } = yield* chats.history(who[id], { chatId, beforeSeq: 99, limit: 100 });
      assert.strictEqual(
        messages.some((message) => message.messageId === `suggested-for-${id}`),
        ownerLevelNow,
        `${id} reading another's suggested line`,
      );
      // The same live, and for its media.
      assert.strictEqual(
        yield* personCanReadMessage(
          orgId,
          who[id].personId,
          chatId,
          AvalonMessageId.make(`suggested-for-${id}`),
        ),
        ownerLevelNow,
        `${id} reading another's suggested line's media`,
      );
      const suggested = Option.getOrThrow(
        yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(`suggested-for-${id}`) }),
      );
      yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1 WHERE chat_id = ${chatId}`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at)
        SELECT ${`marker-for-${id}`}, ${orgId}, ${chatId}, last_seq, 'human', ${who[other].personId},
          ${`levels-${other}`}, 'member', 'text', 'Invented marker', '[]', 'posted', ${at}
        FROM avalon_chats WHERE chat_id = ${chatId}`;
      const marker = Option.getOrThrow(
        yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(`marker-for-${id}`) }),
      );
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const live = yield* hub.subscribeForViewer(who[id]);
          yield* hub.publish({ type: "message.posted", orgId, message: suggested });
          yield* hub.publish({ type: "message.posted", orgId, message: marker });
          return Option.getOrThrow(yield* Stream.runHead(live));
        }),
      );
      assert.strictEqual(
        first.type === "message.posted" ? first.message.messageId : first.type,
        ownerLevelNow ? `suggested-for-${id}` : `marker-for-${id}`,
        `${id} receiving another's suggested line live`,
      );
    }
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "taking someone out of a group cancels what waits on them, and their streams hear it only once it commits",
  () =>
    Effect.gen(function* () {
      const { sql, repo, groups, chats, owner, orgId, tech, priya, say } = yield* seed;
      const { chatId } = yield* groups.create([owner], {
        orgId,
        title: "Invented launch",
        agentIds: [tech],
        personIds: [priya.personId],
      });
      const memberId = (yield* groups.members([owner], { chatId })).members.find(
        (member) =>
          member.principal._tag === "person" && member.principal.personId === priya.personId,
      )!.memberId;
      const waiting = yield* chats.addWaiting(owner, {
        chatId,
        personId: priya.personId,
        messageId: null,
        widgetId: null,
        reason: "mention",
      });
      const open = yield* Stream.toQueue(chats.subscribe([priya], { chatId }), {
        capacity: "unbounded",
      });
      assert.strictEqual((yield* Queue.take(open))._tag, "backlog");
      const list = yield* Stream.toQueue(chats.subscribeChats([priya], {}), {
        capacity: "unbounded",
      });
      assert.strictEqual((yield* Queue.take(list))._tag, "snapshot");
      // Rolled back, it changes nothing and tells nobody: the next thing Priya hears is a message.
      yield* sql
        .withTransaction(
          groups
            .removeMember([owner], { chatId, memberId })
            .pipe(Effect.andThen(Effect.fail("rollback"))),
        )
        .pipe(Effect.flip);
      assert.deepStrictEqual(yield* repo.listOpenWaiting(priya), [waiting]);
      // Who is typing or reading shows in between; it carries no change of membership.
      const next = <A extends { readonly _tag: string }, E>(queue: Queue.Dequeue<A, E>) =>
        Effect.gen(function* () {
          for (let skipped = 0; skipped < 20; skipped++) {
            const event = yield* Queue.take(queue);
            if (event._tag !== "presence") return event;
          }
          return assert.fail("only presence on the stream");
        });
      yield* say(owner, chatId, "Still with us");
      assert.strictEqual((yield* next(open))._tag, "message");
      assert.notStrictEqual((yield* next(list))._tag, "waiting");
      yield* Queue.clear(list);
      yield* Queue.clear(open);
      // Committed: her waiting item is cancelled, her list hears it, and her open chat ends.
      yield* groups.removeMember([owner], { chatId, memberId });
      const cancelled = Option.getOrThrow(yield* repo.getWaiting(waiting));
      assert.strictEqual(cancelled.resolution, "cancelled");
      assert.deepStrictEqual(yield* repo.listOpenWaiting(priya), []);
      assert.deepStrictEqual(yield* next(list), {
        _tag: "waiting",
        item: cancelled,
        cursor: null,
      });
      const gone = yield* next(list);
      assert.isTrue(gone._tag === "chat" && gone.chat.members[0]?.leftAt !== null);
      const removed = yield* next(open);
      assert.isTrue(removed._tag === "member" && removed.member.leftAt !== null);
      assert.strictEqual((yield* Queue.take(open).pipe(Effect.flip))._tag, "Done");
    }).pipe(Effect.provide(layer)),
);
