import { assert, it } from "@effect/vitest";
import { type AvalonPersonId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_SECRET_REQUEST_CARD,
  type AvalonSecretRequestCardState,
} from "@t3tools/contracts/avalonSecretRequest";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ProjectId, SecretRef, type ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { SecretRequestError } from "@t3tools/contracts/secretRequest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { OrchestratorMcpService } from "../../mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { postCard } from "../chat/ownerCards.ts";
import {
  agentId,
  askTurn,
  groupId,
  layer,
  orgId,
  rhea,
  seed,
  threadId,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { askKeyOnCard, spendKeyRef } from "./keyCard.ts";
import { askedFor, markAsked } from "./keyCardUses.ts";

const VALUE = "phx_INVENTED_spent_once_41c9";

/** T3's store as `spendKeyRef` sees it: one saved ref per answered card, given out once. */
const store = () => {
  const saved = new Map<string, string>();
  const values = new Map<string, string>();
  const secrets = {
    savedRef: (input: { threadId: ThreadId; turnItemId: string }) =>
      Effect.sync(() =>
        Option.fromNullishOr(saved.get(`${input.threadId}\0${input.turnItemId}`)).pipe(
          Option.map((ref) => SecretRef.make(ref)),
        ),
      ),
    consume: (input: { ref: string }) =>
      Effect.suspend(() => {
        const value = values.get(input.ref);
        values.delete(input.ref);
        return value === undefined
          ? Effect.fail(new SecretRequestError({ reason: "consume_failed" }))
          : Effect.succeed(value);
      }),
  } as unknown as SecretRequests["Service"];
  const threads = {
    getThreadRecords: () => Effect.succeed({ thread: { projectId: ProjectId.make("p") } }),
  } as unknown as ThreadManagementService["Service"];
  const save = (item: string, ref: string) => {
    saved.set(`${threadId}\0${item}`, ref);
    values.set(ref, VALUE);
  };
  return { secrets, threads, save };
};

const card = Effect.fn("test.keyCard")(function* (
  item: string,
  chatId: string,
  wakeupId: string,
  to?: AvalonPersonId,
  connection = "ShipBob",
  connectionId = "conn-shipbob",
) {
  const state: AvalonSecretRequestCardState = {
    type: "secret_request",
    threadId,
    id: TurnItemId.make(item),
    label: `${connection} key`,
    reason: "It expired.",
    secretStatus: "saved",
    use: { kind: "connection_key", label: connection, connectionId },
  };
  yield* postCard({
    orgId,
    chatId,
    agentId,
    widgetId: `${STORED_ID.secretRequest}${item}`,
    type: AVALON_SECRET_REQUEST_CARD,
    text: `Asked for: ${state.label}`,
    state,
    sourceWakeupId: AvalonWakeupId.make(wakeupId),
    ...(to === undefined ? {} : { to }),
  });
});

it.effect(
  "a key card's ref is spent once, by the turn that asked, for its person and connection",
  () =>
    Effect.gen(function* () {
      const { direct } = yield* seed();
      const turn = yield* askTurn("rhea-asks", direct.chatId, rhea);
      const { secrets, threads, save } = store();
      yield* card("item-own", direct.chatId, turn.wakeupId);
      save("item-own", "ref-own");
      // Zoya's own chat and the team chat each hold a card of this turn too, with refs of their own.
      const zoyas = yield* (yield* AvalonChatService).createDirect(zoya, { orgId, agentId });
      yield* card("item-zoya", zoyas.chatId, turn.wakeupId, zoya.personId);
      save("item-zoya", "ref-zoya");
      yield* card("item-group", groupId, turn.wakeupId, zoya.personId);
      save("item-group", "ref-group");
      const spend = (ref: string, over: Partial<Parameters<typeof spendKeyRef>[0]> = {}) =>
        spendKeyRef({
          turn: { orgId, wakeupId: turn.wakeupId },
          person: rhea.personId,
          threadId,
          label: "ShipBob",
          connectionId: "conn-shipbob",
          ref,
          ...over,
        }).pipe(
          Effect.map(Redacted.value),
          Effect.catchTags({ AvalonChatError: (error) => Effect.succeed(error.message) }),
          Effect.provideService(SecretRequests, secrets),
          Effect.provideService(ThreadManagementService, threads),
        );
      const untied = /couldn't be tied to the card/;

      // Another turn, another person, another connection, or a ref no card of hers holds: refused,
      // and the value stays unspent.
      assert.match(yield* spend("ref-own", { turn: { orgId, wakeupId: "later-turn" } }), untied);
      assert.match(yield* spend("ref-own", { person: zoya.personId }), untied);
      assert.match(yield* spend("ref-own", { label: "Stripe" }), untied);
      assert.match(yield* spend("ref-own", { connectionId: "conn-other-shipbob" }), untied);
      assert.match(yield* spend("ref-zoya"), untied);
      assert.match(yield* spend("ref-group"), untied);

      assert.strictEqual(yield* spend("ref-own"), VALUE);
      assert.match(yield* spend("ref-own"), /used already or has expired/);
    }).pipe(Effect.provide(layer)),
);

it.effect("a key card's ref is spent only in a direct chat, on a turn that still runs", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const sql = yield* SqlClient.SqlClient;
    const turn = yield* askTurn("rhea-asks-alone", groupId, rhea);
    const { secrets, threads, save } = store();
    const spend = (ref: string, person = rhea.personId) =>
      spendKeyRef({
        turn: { orgId, wakeupId: turn.wakeupId },
        person,
        threadId,
        label: "ShipBob",
        connectionId: "conn-shipbob",
        ref,
      }).pipe(
        Effect.map(Redacted.value),
        Effect.catchTags({ AvalonChatError: (error) => Effect.succeed(error.message) }),
        Effect.provideService(SecretRequests, secrets),
        Effect.provideService(ThreadManagementService, threads),
      );
    const untied = /couldn't be tied to the card/;
    // A group that only one person still reads is still a group.
    yield* sql`UPDATE avalon_chat_members SET left_at = 1 WHERE org_id = ${orgId}
      AND chat_id = ${groupId} AND principal_kind = 'person' AND person_id <> ${zoya.personId}`;
    yield* card("item-group", groupId, turn.wakeupId, zoya.personId);
    save("item-group", "ref-group");
    assert.match(yield* spend("ref-group", zoya.personId), untied);
    // Its own chat, once the turn has ended or was aborted.
    yield* card("item-own", direct.chatId, turn.wakeupId);
    save("item-own", "ref-own");
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = ${turn.wakeupId}`;
    assert.match(yield* spend("ref-own"), untied);
    yield* sql`UPDATE avalon_wakeups SET status = 'running', aborted_at = 1
      WHERE wakeup_id = ${turn.wakeupId}`;
    assert.match(yield* spend("ref-own"), untied);
    yield* sql`UPDATE avalon_wakeups SET aborted_at = NULL WHERE wakeup_id = ${turn.wakeupId}`;
    assert.strictEqual(yield* spend("ref-own"), VALUE);
  }).pipe(Effect.provide(layer)),
);

it.effect("a key card keeps saying what it is for until its ref is spent", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("rhea-renews", direct.chatId, rhea);
    const { secrets, threads, save } = store();
    const atSpend: Array<unknown> = [];
    const spying = {
      ...secrets,
      consume: (input: { ref: string }) => {
        atSpend.push(askedFor(threadId, "ShipBob key")?.use);
        return secrets.consume(input as never);
      },
    } as unknown as SecretRequests["Service"];
    // T3 draws the card from its stream and saves the answer; the call returns once it is saved.
    const orchestrator = {
      requestSecret: () =>
        Effect.gen(function* () {
          yield* card("item-renew", direct.chatId, turn.wakeupId);
          save("item-renew", "ref-renew");
          return { status: "saved", secretRef: "ref-renew" };
        }),
    } as unknown as OrchestratorMcpService["Service"];
    const scope = { thread: { threadId } } as unknown as McpInvocationScope;
    const answer = yield* askKeyOnCard(scope, {
      turn,
      person: rhea.personId,
      label: "ShipBob",
      connectionId: "conn-shipbob",
      reason: "It expired.",
    }).pipe(
      Effect.provideService(OrchestratorMcpService, orchestrator),
      Effect.provideService(SecretRequests, spying),
      Effect.provideService(ThreadManagementService, threads),
    );
    assert.strictEqual(answer._tag === "value" ? Redacted.value(answer.key) : answer._tag, VALUE);
    assert.deepStrictEqual(atSpend, [
      { kind: "connection_key", label: "ShipBob", connectionId: "conn-shipbob" },
    ]);
    assert.isUndefined(askedFor(threadId, "ShipBob key"));
  }).pipe(Effect.provide(layer)),
);

it("a card asked twice at once keeps the later ask's use when the first lets go", () => {
  const first = markAsked(
    "thread-twice",
    "ShipBob key",
    {
      kind: "connection_key",
      label: "ShipBob",
      connectionId: "conn-a",
    },
    rhea.personId,
  );
  const second = markAsked(
    "thread-twice",
    "ShipBob key",
    {
      kind: "connection_key",
      label: "ShipBob",
      connectionId: "conn-b",
    },
    rhea.personId,
  );
  first();
  assert.strictEqual(askedFor("thread-twice", "ShipBob key")?.use.connectionId, "conn-b");
  second();
  assert.isUndefined(askedFor("thread-twice", "ShipBob key"));
});
