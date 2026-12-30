import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AVALON_SECRET_REQUEST_CARD,
  type AvalonSecretRequestCardState,
} from "@t3tools/contracts/avalonSecretRequest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { chatOnlyRpcDecision } from "../../auth/chatOnlyConfig.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import {
  agentId,
  arjun,
  askTurn,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  threadId,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import { postCard, updateCard } from "./ownerCards.ts";
import { admitSecretAnswer } from "./secretAnswer.ts";

const session = (id: string, scopes: AuthenticatedSession["scopes"]): AuthenticatedSession => ({
  sessionId: AuthSessionId.make(id),
  subject: id,
  method: "browser-session-cookie",
  scopes,
});
const owner = session("rhea-session", AuthStandardClientScopes);
const member = session("zoya-session", [AuthAvalonChatScope]);
const another = session("arjun-session", [AuthAvalonChatScope]);
const people = new Map([
  [owner.sessionId, rhea],
  [member.sessionId, zoya],
  [another.sessionId, arjun],
]);

const item = TurnItemId.make("turn-item:secret-request:zoya");
const state: AvalonSecretRequestCardState = {
  type: "secret_request",
  threadId,
  id: item,
  label: "Courier portal password",
  reason: "To book the pickup.",
  delivery: "file",
  secretStatus: "pending",
  lifetime: "reply",
};

/** Zoya's card in her own chat with Finance, waiting on her, and the gate's view of the host. */
const zoyasCard = Effect.fn("test.zoyasCard")(function* () {
  yield* seed();
  const theirs = yield* (yield* AvalonChatService).createDirect(zoya, { orgId, agentId });
  const turn = yield* askTurn("zoya-asks", theirs.chatId, zoya);
  const sql = yield* SqlClient.SqlClient;
  // The turn runs on the agent's thread, which makes it a company thread.
  yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId} WHERE wakeup_id = ${turn.wakeupId}`;
  const widgetId = yield* postCard({
    orgId,
    chatId: theirs.chatId,
    agentId,
    widgetId: `${STORED_ID.secretRequest}${item}`,
    type: AVALON_SECRET_REQUEST_CARD,
    text: `Asked for: ${state.label}`,
    state,
    to: zoya.personId,
  });
  const identity = yield* AvalonIdentity;
  const services = Context.make(SqlClient.SqlClient, sql).pipe(
    Context.add(AvalonIdentity, {
      ...identity,
      resolve: (one: AuthenticatedSession) => {
        const person = people.get(one.sessionId);
        return Effect.succeed(person === undefined ? [] : [person]);
      },
    }),
  ) as unknown as Context.Context<Services>;
  const asHost = <A, E>(effect: Effect.Effect<A, E, AvalonServer>) =>
    effect.pipe(
      Effect.provideService(AvalonServer, {
        taskCardUpdater: Layer.empty,
        services: Option.some(services),
        subscribeForViewer: Option.none(),
      }),
    );
  const answer = (who: AuthenticatedSession, turnItemId = item, thread = threadId) =>
    asHost(admitSecretAnswer(who, { threadId: thread, turnItemId })).pipe(
      Effect.as("admitted" as const),
      Effect.catchTags({ SecretRequestError: (error) => Effect.succeed(error.message) }),
    );
  return { widgetId, answer };
});

it.effect("a member's card is answered from her own session, and nobody else's", () =>
  Effect.gen(function* () {
    const { answer } = yield* zoyasCard();
    const missing = yield* answer(owner, TurnItemId.make("turn-item:secret-request:none"));
    assert.notStrictEqual(missing, "admitted");
    assert.strictEqual(yield* answer(member), "admitted");
    // The owner's full session, and another teammate's, are told exactly what a missing card says.
    assert.strictEqual(yield* answer(owner), missing);
    assert.strictEqual(yield* answer(another), missing);
  }).pipe(Effect.provide(layer)),
);

it.effect("only she has it waiting: it lives in her chat alone and waits on no one else", () =>
  Effect.gen(function* () {
    const { widgetId } = yield* zoyasCard();
    const sql = yield* SqlClient.SqlClient;
    // Every list, count, push and preview of a card follows its chat's people and `awaiting`.
    const [card] = yield* sql<{ awaiting: string }>`SELECT awaiting_json AS awaiting
      FROM avalon_widgets WHERE widget_id = ${widgetId}`;
    assert.deepStrictEqual(JSON.parse(card!.awaiting), [zoya.personId]);
    const readers = yield* sql<{ personId: string }>`SELECT m.person_id AS "personId"
      FROM avalon_widgets g JOIN avalon_chat_members m ON m.org_id = g.org_id AND m.chat_id = g.chat_id
      WHERE g.widget_id = ${widgetId} AND m.principal_kind = 'person'`;
    assert.deepStrictEqual(readers, [{ personId: zoya.personId }]);
    const repo = yield* AvalonChatRepository;
    for (const person of [rhea, meera, arjun, zoya]) {
      const lists = yield* Effect.all([
        repo.listOpenWaiting({ orgId, personId: person.personId }),
        repo.listOwnersOpenWaiting({ orgId, personId: person.personId }),
      ]);
      assert.notInclude(JSON.stringify(lists), widgetId, person.personId);
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("an answered or ended card can't be answered again by anyone", () =>
  Effect.gen(function* () {
    const { widgetId, answer } = yield* zoyasCard();
    yield* updateCard(
      orgId,
      widgetId,
      { ...state, secretStatus: "saved" },
      true,
      undefined,
      "chat",
    );
    const missing = yield* answer(owner, TurnItemId.make("turn-item:secret-request:none"));
    assert.strictEqual(yield* answer(member), missing);
  }).pipe(Effect.provide(layer)),
);

it.effect("T3's own threads keep T3's rule: the owner answers, a chat-only session can't", () =>
  Effect.gen(function* () {
    const { answer } = yield* zoyasCard();
    const coding = ThreadId.make("coding-thread");
    assert.strictEqual(yield* answer(owner, item, coding), "admitted");
    assert.notStrictEqual(yield* answer(member, item, coding), "admitted");
  }).pipe(Effect.provide(layer)),
);

it("a chat-only session reaches the answer only with a typed value or a decline", () => {
  const typed = {
    threadId: "thread",
    turnItemId: "turn-item",
    answer: { type: "save", secret: "Invented-Pa55" },
  };
  const scopes = [AuthAvalonChatScope];
  const decide = (payload: unknown) =>
    chatOnlyRpcDecision(scopes, "orchestration:operate", WS_METHODS.secretsAnswerRequest, payload);
  assert.isTrue(decide(typed));
  assert.isTrue(decide({ ...typed, answer: { type: "decline" } }));
  assert.isFalse(
    decide({
      ...typed,
      answer: {
        type: "reference",
        reference: { provider: "onepassword", reference: "op://v/i/f" },
      },
    }),
  );
  // Sessions with other grants keep T3's scope check.
  assert.isUndefined(
    chatOnlyRpcDecision(
      AuthStandardClientScopes,
      "orchestration:operate",
      WS_METHODS.secretsAnswerRequest,
      typed,
    ),
  );
});
