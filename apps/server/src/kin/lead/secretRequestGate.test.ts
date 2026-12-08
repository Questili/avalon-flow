import { assert, it } from "@effect/vitest";
import { KIN_TEAM_ROOM_TEAM_ID, KinChatId, KinMemberId, ThreadId } from "@t3tools/contracts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";

import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import {
  askTurn,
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
import { visibleOnKinEndpoint, workerToolScope } from "./AgentSession.ts";
import { SHARED_THREAD_PREFIX } from "./Audience.ts";
import { BILLS_THREAD_PREFIX } from "./billsOnly.ts";
import { REVIEW_THREAD_PREFIX } from "./outsideReview.ts";
import { TRIAGE_THREAD_PREFIX } from "./outsideTriage.ts";
import { OUTSIDE_TOOLS } from "./OutsideContent.ts";
import {
  SECRET_REF_REFUSAL,
  SECRET_REQUEST_REFUSAL,
  secretAddressee,
  toolRefusal,
} from "./SharedTools.ts";

const ask = {
  label: "GST portal password",
  reason: "To file this month's return.",
  delivery: "file",
};

it.effect("T3's secret card may be asked in the owner's own chat with the agent", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("own-chat", direct.chatId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), undefined);
    const login = {
      ...ask,
      delivery: undefined,
      fields: [{ name: "password", label: "Password" }],
    };
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", login), undefined);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a company agent's secret goes to a file: no company tool can spend a one-use reference",
  () =>
    Effect.gen(function* () {
      const { direct } = yield* seed();
      const turn = yield* askTurn("own-chat-ref", direct.chatId, rhea);
      for (const delivery of [undefined, "secretRef"])
        assert.strictEqual(
          yield* toolRefusal(turn, "request_secret", { ...ask, delivery }),
          SECRET_REF_REFUSAL,
        );
    }).pipe(Effect.provide(layer)),
);

it.effect("T3's secret card is refused in a group, even when the owner is the one asking", () =>
  Effect.gen(function* () {
    yield* seed();
    const turn = yield* askTurn("group-chat", groupId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { who: "a co-owner", person: meera },
  { who: "a member", person: zoya },
] as const)(
  "asked of $who in their own chat with the agent, on a turn they started",
  ({ person }) =>
    Effect.gen(function* () {
      yield* seed();
      const theirs = yield* (yield* KinChatService).createDirect(person, { orgId, agentId });
      const turn = yield* askTurn(`own-${person.personId}`, theirs.chatId, person);
      assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), undefined);
      assert.strictEqual(yield* secretAddressee(turn), person.personId);
      // Their own chat runs on a shared thread, which lists the card and no other T3 tool.
      const shared = ThreadId.make(`${SHARED_THREAD_PREFIX}finance:${person.personId}`);
      assert.isTrue(yield* visibleOnKinEndpoint("request_secret", shared));
      assert.isFalse(yield* visibleOnKinEndpoint("delegate_task", shared));
      assert.isFalse(yield* visibleOnKinEndpoint("t3_thread_send", shared));
      for (const place of [REVIEW_THREAD_PREFIX, BILLS_THREAD_PREFIX, TRIAGE_THREAD_PREFIX])
        assert.isFalse(yield* visibleOnKinEndpoint("request_secret", ThreadId.make(`${place}x`)));
    }).pipe(Effect.provide(layer)),
);

it.effect("refused when the turn also carries someone else's message", () =>
  Effect.gen(function* () {
    yield* seed();
    const theirs = yield* (yield* KinChatService).createDirect(zoya, { orgId, agentId });
    const turn = yield* askTurn("zoya-and-more", theirs.chatId, zoya);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_events (org_id, event_id, agent_id, wakeup_id, tag, json, priority,
        received_at, queued_at, state)
      SELECT org_id, 'another-' || event_id, agent_id, wakeup_id, tag,
        json_set(json, '$.provenance.personId', ${arjun.personId}), priority, received_at,
        queued_at, state
      FROM kin_events WHERE org_id = ${orgId} AND wakeup_id = ${turn.wakeupId}`;
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
    assert.isUndefined(yield* secretAddressee(turn));
  }).pipe(Effect.provide(layer)),
);

it("outside turns never list T3's secret card", () => {
  assert.strictEqual(OUTSIDE_TOOLS.request_secret, "refused");
});

/** A group with the owner as its only person, as a company chat before teammates join. */
const ownerOnlyGroup = Effect.fn("test.ownerOnlyGroup")(function* (
  chatId: string,
  teamId: string | null,
) {
  const repo = yield* KinChatRepository;
  const id = KinChatId.make(chatId);
  yield* repo.createChat({
    orgId,
    chatId: id,
    kind: "team_group",
    title: chatId,
    teamId,
    directKey: null,
    lastMessageAt: null,
    createdAt: at,
    archivedAt: null,
  });
  for (const principal of [rhea, { _tag: "agent", agentId } as const])
    yield* repo.addMember({
      orgId,
      chatId: id,
      memberId: KinMemberId.make(`${chatId}:${principal._tag === "person" ? "rhea" : agentId}`),
      principal,
      role: principal._tag === "person" ? "owner" : "member",
      joinedAt: at,
      leftAt: null,
      mutedUntil: null,
    });
  return id;
});

it.effect.each([
  { chatId: "company-chat", teamId: null, where: "a group" },
  { chatId: "team-room-chat", teamId: KIN_TEAM_ROOM_TEAM_ID, where: "the Team room" },
] as const)("refused in $where even when the owner is its only person", ({ chatId, teamId }) =>
  Effect.gen(function* () {
    yield* seed();
    const id = yield* ownerOnlyGroup(chatId, teamId);
    const turn = yield* askTurn(`turn-${chatId}`, id, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("refused in a scheduled run, with no one there to answer", () =>
  Effect.gen(function* () {
    yield* seed();
    // A routine's run answers in the owner's chat, but no message of theirs started it.
    const turn = yield* askTurn("morning-routine", KinChatId.make("unused"));
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("refused for a message a key or coding agent sent as the owner", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("key-sent", direct.chatId, rhea);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_event_outside (org_id, event_id, outside_from)
      SELECT org_id, event_id, 'coding agent' FROM kin_events
      WHERE org_id = ${orgId} AND wakeup_id = ${turn.wakeupId}`;
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it("a delegated task never gets T3's secret card", () => {
  assert.strictEqual(workerToolScope("request_secret"), "none");
});

it("a refusal says what is safe: never a question card, and the owner messages directly", () => {
  // "Ask them there" sent agents to kin_ask, whose card shows the answer to the chat.
  assert.include(SECRET_REQUEST_REFUSAL, "kin_ask card");
  assert.include(SECRET_REQUEST_REFUSAL, "message you directly");
  assert.notInclude(SECRET_REQUEST_REFUSAL, "Ask them there");
});
