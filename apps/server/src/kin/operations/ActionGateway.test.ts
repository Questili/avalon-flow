import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinAgentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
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
      assert.strictEqual(held.payloadHash, ActionGateway.payloadHashOf(mail));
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
          expectedPayloadHash: ActionGateway.payloadHashOf(tampered),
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

  it.prop(
    "a payload's hash ignores key order and changes with any value",
    [
      Arbitrary.schema(
        Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
      ),
      Arbitrary.schema(Schema.String),
    ],
    ([payload, extra]) => {
      const reversed = Object.fromEntries(Object.entries(payload).toReversed());
      assert.strictEqual(
        ActionGateway.payloadHashOf(reversed),
        ActionGateway.payloadHashOf(payload),
      );
      for (const key of Object.keys(payload)) {
        if (payload[key] === extra) continue;
        assert.notStrictEqual(
          ActionGateway.payloadHashOf({ ...payload, [key]: extra }),
          ActionGateway.payloadHashOf(payload),
        );
      }
    },
  );
});
