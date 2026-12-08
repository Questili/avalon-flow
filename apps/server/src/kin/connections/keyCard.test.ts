import { assert, it } from "@effect/vitest";
import {
  KIN_SECRET_REQUEST_CARD,
  type KinPersonId,
  KinWakeupId,
  ProjectId,
  type KinSecretRequestCardState,
  SecretRef,
  SecretRequestError,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { SecretRequests } from "../../secrets/SecretRequests.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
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
} from "../questions/KinAsks.testkit.ts";
import { spendKeyRef } from "./keyCard.ts";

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
  to?: KinPersonId,
  connection = "ShipBob",
) {
  const state: KinSecretRequestCardState = {
    type: "secret_request",
    threadId,
    id: TurnItemId.make(item),
    label: `${connection} key`,
    reason: "It expired.",
    secretStatus: "saved",
    use: { kind: "connection_key", label: connection },
  };
  yield* postCard({
    orgId,
    chatId,
    agentId,
    widgetId: `kin-secret-request:${item}`,
    type: KIN_SECRET_REQUEST_CARD,
    text: `Asked for: ${state.label}`,
    state,
    sourceWakeupId: KinWakeupId.make(wakeupId),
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
      const zoyas = yield* (yield* KinChatService).createDirect(zoya, { orgId, agentId });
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
          ref,
          ...over,
        }).pipe(
          Effect.map(Redacted.value),
          Effect.catchTags({ KinChatError: (error) => Effect.succeed(error.message) }),
          Effect.provideService(SecretRequests, secrets),
          Effect.provideService(ThreadManagementService, threads),
        );
      const untied = /couldn't be tied to the card/;

      // Another turn, another person, another connection, or a ref no card of hers holds: refused,
      // and the value stays unspent.
      assert.match(yield* spend("ref-own", { turn: { orgId, wakeupId: "later-turn" } }), untied);
      assert.match(yield* spend("ref-own", { person: zoya.personId }), untied);
      assert.match(yield* spend("ref-own", { label: "Stripe" }), untied);
      assert.match(yield* spend("ref-zoya"), untied);
      assert.match(yield* spend("ref-group"), untied);

      assert.strictEqual(yield* spend("ref-own"), VALUE);
      assert.match(yield* spend("ref-own"), /used already or has expired/);
    }).pipe(Effect.provide(layer)),
);
