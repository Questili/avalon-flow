import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinAgentId, KinChatError, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import * as ConnectionSecrets from "../connections/ConnectionSecrets.ts";
import * as OAuthVault from "../connections/OAuthVault.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ActionGateway from "./ActionGateway.ts";
import * as Operations from "./Operations.ts";
import type { OperationCaller } from "./Operations.ts";

const orgId = KinOrgId.make("org_gateway");
const ownerId = KinPersonId.make("rhea");
const agentId = KinAgentId.make("chief");
const at = "2026-12-01T09:00:00.000Z";

const testLayer = ActionGateway.layer.pipe(
  Layer.provideMerge(Operations.layer),
  Layer.provideMerge(OAuthVault.layer),
  Layer.provideMerge(ConnectionSecrets.layer),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-gateway-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);

const seed = Effect.fn("ActionGatewayTest.seed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner')`;
  yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url_host,
      auth, reach, state, created_at, updated_at)
    VALUES (${orgId}, 'conn_mail', 'google', 'Mail', 'builtin', '', 'oauth', 'closed', 'active',
      0, 0)`;
});

const memberId = KinPersonId.make("zoya");
const seedMember = Effect.fn("ActionGatewayTest.seedMember")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${memberId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
});

const agent: OperationCaller = {
  orgId,
  actor: { kind: "agent", agentId, personId: ownerId },
  via: "turn:wake-1",
};
const tap: OperationCaller = {
  orgId,
  actor: { kind: "person", personId: ownerId },
  via: "card:wid-1",
  tappedBy: ownerId,
};

type Mail = { readonly connectionId: string; readonly to: string; readonly body: string };
const mail: Mail = { connectionId: "conn_mail", to: "orders@example.test", body: "Invoice 42" };

/** A mail send (held by its mark) and an outside call held by choice, each counting its runs. */
const actions = (runs: Ref.Ref<number>) => ({
  send: {
    name: "mail.send",
    connectionOf: (payload: Mail) => payload.connectionId,
    execute: (payload: Mail) =>
      Effect.yieldNow.pipe(
        Effect.andThen(Ref.update(runs, (n) => n + 1)),
        Effect.as(`sent to ${payload.to}`),
      ),
  } satisfies ActionGateway.GatewayAction<Mail, string>,
  call: {
    name: "connection.call",
    operation: "mcp:conn_mail/archive",
    connectionOf: (payload: Mail) => payload.connectionId,
    forceHold: () => true,
    execute: (payload: Mail) =>
      Effect.yieldNow.pipe(
        Effect.andThen(Ref.update(runs, (n) => n + 1)),
        Effect.as(`archived ${payload.to}`),
      ),
  } satisfies ActionGateway.GatewayAction<Mail, string>,
});

const rowOf = Effect.fn("ActionGatewayTest.rowOf")(function* (opId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ status: string; tappedBy: string | null; error: string | null }>`
    SELECT status, tapped_by AS "tappedBy", error FROM kin_operations
    WHERE org_id = ${orgId} AND op_id = ${opId}`;
  return row;
});

const hashOf = ActionGateway.payloadHashOf;

const auditCount = Effect.fn("ActionGatewayTest.auditCount")(function* (opId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kin_audit
    WHERE org_id = ${orgId} AND entry_json LIKE ${`%${opId}%`}`;
  return row?.n ?? 0;
});

const heldOf = <A>(outcome: ActionGateway.ProposeOutcome<A>) => {
  assert.strictEqual(outcome._tag, "held");
  return outcome as Extract<ActionGateway.ProposeOutcome<A>, { _tag: "held" }>;
};

describe("ActionGateway", () => {
  it.effect("holds an agent's mail, and runs it once on the owner's tap", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const { send } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      assert.strictEqual(held.payloadHash, yield* ActionGateway.payloadHashOf(mail));
      assert.strictEqual((yield* rowOf(held.opId))?.status, "held");
      assert.strictEqual(yield* Ref.get(runs), 0);

      const done = yield* gateway.confirm(tap, send, {
        opId: held.opId,
        payload: mail,
        expectedPayloadHash: held.payloadHash,
      });
      assert.deepStrictEqual(done, {
        _tag: "done",
        opId: held.opId,
        value: "sent to orders@example.test",
      });
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "ok",
        tappedBy: ownerId,
        error: null,
      });

      const again = yield* gateway.confirm(tap, send, {
        opId: held.opId,
        payload: mail,
        expectedPayloadHash: held.payloadHash,
      });
      assert.deepStrictEqual(again, {
        _tag: "settled",
        opId: held.opId,
        status: "ok",
        error: null,
      });
      assert.strictEqual(yield* Ref.get(runs), 1);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("refuses a payload changed between propose and confirm, and leaves it held", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const { send } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      const tampered = { ...mail, to: "attacker@example.test" };

      const swapped = yield* gateway
        .confirm(tap, send, {
          opId: held.opId,
          payload: tampered,
          expectedPayloadHash: held.payloadHash,
        })
        .pipe(Effect.flip);
      assert.strictEqual(swapped._tag === "KinChatError" && swapped.reason, "invalid_state");
      const rehashed = yield* gateway
        .confirm(tap, send, {
          opId: held.opId,
          payload: tampered,
          expectedPayloadHash: yield* ActionGateway.payloadHashOf(tampered),
        })
        .pipe(Effect.flip);
      assert.strictEqual(rehashed._tag === "KinChatError" && rehashed.reason, "invalid_state");
      const unshown = yield* gateway
        .confirm(tap, send, { opId: held.opId, payload: mail, expectedPayloadHash: "0".repeat(64) })
        .pipe(Effect.flip);
      assert.strictEqual(unshown._tag === "KinChatError" && unshown.reason, "invalid_state");

      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "held",
        tappedBy: null,
        error: null,
      });
      assert.strictEqual(yield* Ref.get(runs), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "refuses before running when the connection signed in again (SentFromShownAccount)",
    () =>
      Effect.gen(function* () {
        yield* seed();
        const sql = yield* SqlClient.SqlClient;
        const runs = yield* Ref.make(0);
        const gateway = yield* ActionGateway.ActionGateway;
        for (const action of Object.values(actions(runs))) {
          const held = heldOf(yield* gateway.propose(agent, action, mail));
          yield* sql`UPDATE kin_connections SET sign_in_gen = sign_in_gen + 1
          WHERE org_id = ${orgId} AND connection_id = 'conn_mail'`;
          const drifted = yield* gateway
            .confirm(tap, action, {
              opId: held.opId,
              payload: mail,
              expectedPayloadHash: held.payloadHash,
            })
            .pipe(Effect.flip);
          assert.strictEqual(drifted._tag === "KinChatError" && drifted.reason, "invalid_state");
          assert.strictEqual((yield* rowOf(held.opId))?.status, "refused");
        }
        // A revoke is a bump too.
        const { send } = actions(runs);
        const held = heldOf(yield* gateway.propose(agent, send, mail));
        yield* (yield* OAuthVault.OAuthVault).revoke(orgId, "conn_mail");
        const revoked = yield* gateway
          .confirm(tap, send, {
            opId: held.opId,
            payload: mail,
            expectedPayloadHash: held.payloadHash,
          })
          .pipe(Effect.flip);
        assert.strictEqual(revoked._tag === "KinChatError" && revoked.reason, "invalid_state");
        assert.strictEqual(yield* Ref.get(runs), 0);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("never lets an agent, a key, or a tap for someone else confirm", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const { send } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      const input = { opId: held.opId, payload: mail, expectedPayloadHash: held.payloadHash };
      const forged: ReadonlyArray<OperationCaller> = [
        agent,
        { ...agent, tappedBy: ownerId },
        { ...tap, via: "key:sess-1" },
        { ...tap, tappedBy: KinPersonId.make("zoya") },
        { ...tap, tappedBy: undefined },
      ];
      for (const caller of forged) {
        const refused = yield* gateway.confirm(caller, send, input).pipe(Effect.flip);
        assert.strictEqual(refused._tag === "KinChatError" && refused.reason, "not_allowed");
      }
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "held",
        tappedBy: null,
        error: null,
      });
      assert.strictEqual(yield* Ref.get(runs), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a cancelled proposal can never be confirmed", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const gateway = yield* ActionGateway.ActionGateway;
      for (const action of Object.values(actions(runs))) {
        const held = heldOf(yield* gateway.propose(agent, action, mail));
        yield* gateway.cancel(tap, action, { opId: held.opId });
        const after = yield* gateway.confirm(tap, action, {
          opId: held.opId,
          payload: mail,
          expectedPayloadHash: held.payloadHash,
        });
        assert.deepStrictEqual(after, {
          _tag: "settled",
          opId: held.opId,
          status: "refused",
          error: "Cancelled.",
        });
        // Cancelling again is a no-op, not a reopening.
        yield* gateway.cancel(tap, action, { opId: held.opId });
        assert.strictEqual((yield* rowOf(held.opId))?.status, "refused");
      }
      assert.strictEqual(yield* Ref.get(runs), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("runs an outside call held by choice once, and seals its row", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const { call } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, call, mail));
      const done = yield* gateway.confirm(tap, call, {
        opId: held.opId,
        payload: mail,
        expectedPayloadHash: held.payloadHash,
      });
      assert.strictEqual(done._tag, "done");
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "ok",
        tappedBy: ownerId,
        error: null,
      });
      assert.strictEqual(yield* Ref.get(runs), 1);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a confirmed mail leaves outside any write transaction, and still settles once", () =>
    Effect.gen(function* () {
      yield* seed();
      const sql = yield* SqlClient.SqlClient;
      const inTransaction = yield* Ref.make<ReadonlyArray<boolean>>([]);
      const send = {
        ...actions(yield* Ref.make(0)).send,
        execute: (payload: Mail) =>
          Effect.serviceOption(sql.transactionService).pipe(
            Effect.flatMap((open) =>
              Ref.update(inTransaction, (all) => [...all, open._tag === "Some"]),
            ),
            Effect.as(`sent to ${payload.to}`),
          ),
      } satisfies ActionGateway.GatewayAction<Mail, string>;
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      yield* gateway.confirm(tap, send, {
        opId: held.opId,
        payload: mail,
        expectedPayloadHash: held.payloadHash,
      });
      // A person's own tap runs at once, through the same door.
      yield* gateway.propose(tap, send, mail);
      assert.deepStrictEqual(yield* Ref.get(inTransaction), [false, false]);
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "ok",
        tappedBy: ownerId,
        error: null,
      });
      assert.strictEqual(yield* auditCount(held.opId), 1);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect.prop(
    "any number of concurrent confirms runs the action at most once",
    [
      Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 12 }))),
      Arbitrary.schema(Schema.Boolean),
    ],
    ([confirms, outside]) =>
      Effect.gen(function* () {
        yield* seed();
        const runs = yield* Ref.make(0);
        const action = outside ? actions(runs).call : actions(runs).send;
        const gateway = yield* ActionGateway.ActionGateway;
        const held = heldOf(yield* gateway.propose(agent, action, mail));
        const input = { opId: held.opId, payload: mail, expectedPayloadHash: held.payloadHash };
        const outcomes = yield* Effect.all(
          Array.from({ length: confirms }, () => gateway.confirm(tap, action, input)),
          { concurrency: "unbounded" },
        );
        assert.strictEqual(yield* Ref.get(runs), 1);
        assert.strictEqual(outcomes.filter((one) => one._tag === "done").length, 1);
        assert.strictEqual((yield* rowOf(held.opId))?.status, "ok");
      }).pipe(Effect.provide(testLayer)),
    { arbitrary: { runs: 12 } },
  );

  it.effect("a held write of Avalon Flow's own runs in one transaction, and settles once", () =>
    Effect.gen(function* () {
      yield* seed();
      const sql = yield* SqlClient.SqlClient;
      const gateway = yield* ActionGateway.ActionGateway;
      const endings = [
        { execute: Effect.succeed("updated"), status: "ok", error: null },
        {
          execute: Effect.fail(
            new KinChatError({ reason: "unavailable", message: "Work is down." }),
          ),
          status: "error",
          error: "Work is down.",
        },
        {
          execute: Effect.die(new Error("boom")),
          status: "error",
          error: "Something went wrong while it ran.",
        },
      ] as const;
      for (const ending of endings) {
        const inTransaction = yield* Ref.make<ReadonlyArray<boolean>>([]);
        const update: ActionGateway.GatewayAction<Mail, string, KinChatError> = {
          name: "work.update",
          forceHold: () => true,
          execute: () =>
            Effect.serviceOption(sql.transactionService).pipe(
              Effect.flatMap((open) =>
                Ref.update(inTransaction, (all) => [...all, open._tag === "Some"]),
              ),
              Effect.andThen(ending.execute),
            ),
        };
        const held = heldOf(yield* gateway.propose(agent, update, mail));
        yield* gateway
          .confirm(tap, update, {
            opId: held.opId,
            payload: mail,
            expectedPayloadHash: held.payloadHash,
          })
          .pipe(Effect.exit);
        assert.deepStrictEqual(yield* Ref.get(inTransaction), [true]);
        assert.deepStrictEqual(yield* rowOf(held.opId), {
          status: ending.status,
          tappedBy: ownerId,
          error: ending.error,
        });
        assert.strictEqual(yield* auditCount(held.opId), 1);
      }
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a coding-agent key claiming a tap still only proposes", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const gateway = yield* ActionGateway.ActionGateway;
      for (const action of Object.values(actions(runs))) {
        const keyTap: OperationCaller = { ...tap, via: "key:sess-1" };
        const held = heldOf(yield* gateway.propose(keyTap, action, mail));
        assert.strictEqual((yield* rowOf(held.opId))?.status, "held");
        // An `opId` on the proposer never reaches a held row either.
        const second = heldOf(yield* gateway.propose({ ...keyTap, opId: held.opId }, action, mail));
        assert.notStrictEqual(second.opId, held.opId);
        assert.deepStrictEqual(yield* rowOf(held.opId), {
          status: "held",
          tappedBy: null,
          error: null,
        });
      }
      assert.strictEqual(yield* Ref.get(runs), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("settles and audits a confirm whose action fails, dies or is interrupted", () =>
    Effect.gen(function* () {
      yield* seed();
      const gateway = yield* ActionGateway.ActionGateway;
      const endings = [
        {
          execute: () =>
            Effect.fail(new KinChatError({ reason: "unavailable", message: "Mail is down." })),
          error: "Mail is down.",
        },
        {
          execute: () => Effect.die(new Error("boom")),
          error: "Something went wrong while it ran.",
        },
      ];
      for (const transactional of [true, false]) {
        for (const ending of endings) {
          const action: ActionGateway.GatewayAction<Mail, string, KinChatError> = {
            ...(transactional
              ? { name: "work.update" }
              : { name: "connection.call", operation: "mcp:conn_mail/archive" }),
            connectionOf: (payload: Mail) => payload.connectionId,
            forceHold: () => true,
            execute: ending.execute,
          };
          const held = heldOf(yield* gateway.propose(agent, action, mail));
          yield* gateway
            .confirm(tap, action, {
              opId: held.opId,
              payload: mail,
              expectedPayloadHash: held.payloadHash,
            })
            .pipe(Effect.exit);
          assert.deepStrictEqual(yield* rowOf(held.opId), {
            status: "error",
            tappedBy: ownerId,
            error: ending.error,
          });
          assert.isAbove(yield* auditCount(held.opId), 0);
        }
      }

      const started = yield* Deferred.make<void>();
      const stuck: ActionGateway.GatewayAction<Mail, string> = {
        name: "connection.call",
        operation: "mcp:conn_mail/archive",
        connectionOf: (payload: Mail) => payload.connectionId,
        forceHold: () => true,
        execute: () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
      };
      const held = heldOf(yield* gateway.propose(agent, stuck, mail));
      const fiber = yield* gateway
        .confirm(tap, stuck, {
          opId: held.opId,
          payload: mail,
          expectedPayloadHash: held.payloadHash,
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "error",
        tappedBy: ownerId,
        error: "Stopped before it finished.",
      });
      assert.isAbove(yield* auditCount(held.opId), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a member may neither confirm nor cancel, and leaves the card held", () =>
    Effect.gen(function* () {
      yield* seed();
      yield* seedMember();
      const sql = yield* SqlClient.SqlClient;
      const runs = yield* Ref.make(0);
      const { send } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      const member: OperationCaller = {
        orgId,
        actor: { kind: "person", personId: memberId },
        via: "card:wid-2",
        tappedBy: memberId,
      };
      const confirmed = yield* gateway
        .confirm(member, send, {
          opId: held.opId,
          payload: mail,
          expectedPayloadHash: held.payloadHash,
        })
        .pipe(Effect.flip);
      assert.strictEqual(confirmed._tag === "KinChatError" && confirmed.reason, "not_allowed");
      const cancelled = yield* gateway.cancel(member, send, { opId: held.opId }).pipe(Effect.flip);
      assert.strictEqual(cancelled._tag === "KinChatError" && cancelled.reason, "not_allowed");
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "held",
        tappedBy: null,
        error: null,
      });
      const [refusals] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kin_operations
        WHERE org_id = ${orgId} AND actor_id = ${memberId} AND status = 'refused'`;
      assert.strictEqual(refusals?.n, 2);
      assert.strictEqual(yield* Ref.get(runs), 0);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("only a person's own tap cancels a card", () =>
    Effect.gen(function* () {
      yield* seed();
      const runs = yield* Ref.make(0);
      const { send } = actions(runs);
      const gateway = yield* ActionGateway.ActionGateway;
      const held = heldOf(yield* gateway.propose(agent, send, mail));
      for (const caller of [
        agent,
        { ...agent, tappedBy: ownerId },
        { ...tap, via: "key:sess-1" },
        { ...tap, tappedBy: undefined },
        { orgId, actor: { kind: "system" }, via: "scheduler" } satisfies OperationCaller,
      ]) {
        const refused = yield* gateway.cancel(caller, send, { opId: held.opId }).pipe(Effect.flip);
        assert.strictEqual(refused._tag === "KinChatError" && refused.reason, "not_allowed");
      }
      assert.deepStrictEqual(yield* rowOf(held.opId), {
        status: "held",
        tappedBy: null,
        error: null,
      });
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("canonical hashing keeps what JSON keeps and refuses what it would lose", () =>
    Effect.gen(function* () {
      // oxlint-disable-next-line effecttsgo/global-date-in-effect -- a payload may carry a plain Date
      const at = new Date("2026-12-01T09:00:00.000Z");
      assert.strictEqual(yield* hashOf({ at }), yield* hashOf({ at: "2026-12-01T09:00:00.000Z" }));
      assert.notStrictEqual(yield* hashOf({ at }), yield* hashOf({ at: {} }));
      const url = new URL("https://example.test/a");
      assert.strictEqual(yield* hashOf({ url }), yield* hashOf({ url: url.href }));
      assert.strictEqual(
        yield* hashOf({ a: { c: 1, b: [1, { y: 2, x: 1 }] }, z: undefined }),
        yield* hashOf({ a: { b: [1, { x: 1, y: 2 }], c: 1 } }),
      );
      assert.notStrictEqual(yield* hashOf([null]), yield* hashOf([0]));
      const shared = { k: 1 };
      assert.strictEqual(yield* hashOf([shared, shared]), yield* hashOf([{ k: 1 }, { k: 1 }]));
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      for (const bad of [
        new Map([["a", 1]]),
        new Set([1]),
        /x/,
        10n,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        circular,
        [undefined],
        { f: () => 1 },
        { s: Symbol("s") },
        { nested: [new Map()] },
        undefined,
      ]) {
        const failed = yield* ActionGateway.payloadHashOf(bad).pipe(Effect.flip);
        assert.strictEqual(failed.reason, "invalid_state");
      }
    }),
  );

  it.effect.prop(
    "a payload's hash ignores key order and changes with any value",
    [
      Arbitrary.schema(
        Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
      ),
      Arbitrary.schema(Schema.String),
    ],
    ([payload, extra]) =>
      Effect.gen(function* () {
        const reversed = Object.fromEntries(Object.entries(payload).toReversed());
        const hash = yield* hashOf(payload);
        assert.strictEqual(yield* hashOf(reversed), hash);
        for (const key of Object.keys(payload)) {
          if (payload[key] === extra) continue;
          assert.notStrictEqual(yield* hashOf({ ...payload, [key]: extra }), hash);
        }
      }),
  );
});
