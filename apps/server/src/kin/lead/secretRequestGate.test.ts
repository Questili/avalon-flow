import { assert, it } from "@effect/vitest";
import { KIN_TEAM_ROOM_TEAM_ID, KinChatId, KinMemberId, ThreadId } from "@t3tools/contracts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";

import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { takenPrivateClientId } from "../chat/keySent.ts";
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
  PASTED_SECRET_REFUSAL,
  SECRET_REF_REFUSAL,
  SECRET_REQUEST_REFUSAL,
  secretAddressee,
  TEAMMATE_SECRET_REFUSAL,
  teammateSecretRefusal,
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
  "a raw one-use reference is refused: only kin_connection_key spends one, inside the server",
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

it.effect("asked of a co-owner in their own chat with the agent, on a turn they started", () =>
  Effect.gen(function* () {
    yield* seed();
    const theirs = yield* (yield* KinChatService).createDirect(meera, { orgId, agentId });
    const turn = yield* askTurn("own-meera", theirs.chatId, meera);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), undefined);
    assert.strictEqual(yield* secretAddressee(turn), meera.personId);
  }).pipe(Effect.provide(layer)),
);

it.effect("a teammate can only be asked while holding connections in her own direct chat", () =>
  Effect.gen(function* () {
    yield* seed();
    const theirs = yield* (yield* KinChatService).createDirect(zoya, { orgId, agentId });
    const turn = yield* askTurn("own-zoya", theirs.chatId, zoya);
    for (const delivery of ["file", "secretRef", undefined])
      assert.strictEqual(
        yield* toolRefusal(turn, "request_secret", { ...ask, delivery }),
        TEAMMATE_SECRET_REFUSAL,
      );
    assert.isUndefined(yield* secretAddressee(turn));
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, given_by, given_at)
      VALUES (${orgId}, ${zoya.personId}, 'connections', ${rhea.personId}, 1)`;
    assert.strictEqual(yield* secretAddressee(turn), zoya.personId);
    assert.isUndefined(yield* toolRefusal(turn, "request_secret", ask));
    yield* sql`DELETE FROM kin_handovers WHERE person_id = ${zoya.personId}`;
    assert.isUndefined(yield* secretAddressee(turn));
    const shared = ThreadId.make(`${SHARED_THREAD_PREFIX}finance:${zoya.personId}`);
    for (const name of ["request_secret", "delegate_task", "t3_thread_send"])
      assert.isFalse(yield* visibleOnKinEndpoint(name, shared), name);
    for (const place of [REVIEW_THREAD_PREFIX, BILLS_THREAD_PREFIX, TRIAGE_THREAD_PREFIX])
      assert.isFalse(yield* visibleOnKinEndpoint("request_secret", ThreadId.make(`${place}x`)));
  }).pipe(Effect.provide(layer)),
);

const zoyasKey = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url,
      url_host, auth, reach, state, created_at, updated_at, person_id)
    VALUES (${orgId}, 'zoya-shipbob', NULL, 'ShipBob (Zoya)', 'remote',
      'https://mcp.shipbob.example/mcp', 'mcp.shipbob.example', 'key', 'closed', 'active', 0, 0,
      ${zoya.personId})`;
});

it.effect("a member with a key connection of her own is pointed to kin_connection_key", () =>
  Effect.gen(function* () {
    yield* seed();
    yield* zoyasKey;
    const theirs = yield* (yield* KinChatService).createDirect(zoya, { orgId, agentId });
    const own = yield* askTurn("own-zoya-key", theirs.chatId, zoya);
    for (const delivery of ["file", "secretRef", undefined])
      assert.strictEqual(
        yield* toolRefusal(own, "request_secret", { ...ask, delivery }),
        teammateSecretRefusal(["ShipBob (Zoya)"]),
      );
    assert.include(teammateSecretRefusal(["ShipBob (Zoya)"]), "kin_connection_key");
    assert.strictEqual(
      yield* toolRefusal(own, "kin_connection_key", { connection: "ShipBob (Zoya)" }),
      undefined,
    );
    // Removed: she is told where to add one again, as before she had any.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_connections SET removed_at = 1 WHERE connection_id = 'zoya-shipbob'`;
    assert.strictEqual(yield* toolRefusal(own, "request_secret", ask), TEAMMATE_SECRET_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("where others read, her key connection's card can't be asked at all", () =>
  Effect.gen(function* () {
    yield* seed();
    yield* zoyasKey;
    const group = yield* askTurn("group-zoya-key", groupId, zoya);
    assert.isDefined(
      yield* toolRefusal(group, "kin_connection_key", { connection: "ShipBob (Zoya)" }),
    );
    assert.strictEqual(yield* toolRefusal(group, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("her own chat woken from a group names none of her connections", () =>
  Effect.gen(function* () {
    yield* seed();
    yield* zoyasKey;
    const theirs = yield* (yield* KinChatService).createDirect(zoya, { orgId, agentId });
    const handed = yield* askTurn("zoya-from-group", theirs.chatId, zoya);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_events SET json = json_set(json, '$.origin', json(${JSON.stringify({ chatId: groupId })}))
      WHERE wakeup_id = ${handed.wakeupId}`;
    assert.isDefined(
      yield* toolRefusal(handed, "kin_connection_key", { connection: "ShipBob (Zoya)" }),
    );
    assert.strictEqual(yield* toolRefusal(handed, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("refused when the turn also carries someone else's message", () =>
  Effect.gen(function* () {
    yield* seed();
    const theirs = yield* (yield* KinChatService).createDirect(meera, { orgId, agentId });
    const turn = yield* askTurn("meera-and-more", theirs.chatId, meera);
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

it.effect("a group's words Kin copied into the owner's own chat don't start a secret card", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    // `KinHandoff.takePrivate` posts the group message as theirs with this client id.
    const turn = yield* askTurn(takenPrivateClientId("group-message"), direct.chatId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
    assert.isUndefined(yield* secretAddressee(turn));
  }).pipe(Effect.provide(layer)),
);

it.effect("a value written in chat isn't put in a file on a company turn", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("pasted", direct.chatId, rhea);
    const refusal = yield* toolRefusal(turn, "request_secret", {
      label: "Token",
      reason: "x",
      value: "Typed-9",
    });
    assert.isString(refusal);
    assert.strictEqual(refusal, PASTED_SECRET_REFUSAL);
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
