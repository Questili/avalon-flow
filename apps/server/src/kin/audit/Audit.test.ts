import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  type KinAuditEntry,
  type KinAuditListInput,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import * as Kin from "../layer.ts";
import * as Operations from "../operations/Operations.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import K276BackfillConnectionCalls from "../persistence/migrations/K276_BackfillConnectionCalls.ts";
import { makeKinRetiredApprovalHandlers } from "../retiredApprovals.ts";
import { sha256Hex } from "../shortHash.ts";
import { KinAudit, kinAuditHash, layer as auditLayer } from "./Audit.ts";

const database = Layer.provideMerge(KinPersistence.layer, Sqlite.layerMemory);
const layer = Layer.mergeAll(auditLayer, Operations.layer).pipe(Layer.provideMerge(database));

const org = Schema.decodeSync(KinOrgId)("org_01");
const otherOrg = Schema.decodeSync(KinOrgId)("org_02");
const defaultOrg = Schema.decodeSync(KinOrgId)("kin-default");
const member = Schema.decodeSync(KinPersonId)("kin-default-member");
const ownerPerson = Schema.decodeSync(KinPersonId)("rhea");
const sessionId = AuthSessionId.make("phone-session");

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs (org_id, name, created_at) VALUES
    ('org_01', 'Kin', '2026-11-07T00:00:00.000Z'),
    ('org_02', 'Other', '2026-11-07T00:00:00.000Z')`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerPerson}, ${org}, 'rhea', 'Rhea', '2026-11-07T00:00:00.000Z', 'owner')`;
  return yield* KinAudit;
});

// Tests that read entries back expect none to be corrupt.
const listIntact = (audit: KinAudit["Service"], input: KinAuditListInput) =>
  audit.list(input).pipe(
    Effect.map((page) => ({
      ...page,
      entries: page.entries.filter((entry): entry is KinAuditEntry => !("corrupt" in entry)),
    })),
  );

// The append-only triggers refuse every edit; tamper cases drop them to play the attacker.
const allowTampering = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql`DROP TRIGGER kin_audit_no_update`;
    yield* sql`DROP TRIGGER kin_audit_no_delete`;
  });

// Five entries in org_01, so each tamper case has a row in the middle to break.
const seedChain = Effect.gen(function* () {
  const audit = yield* seed;
  for (const event of [
    "key_registered",
    "key_confirmed",
    "grant_rejected",
    "key_revoked",
    "credential_check_failed",
  ] as const) {
    yield* audit.append({ orgId: org, event, result: event });
  }
  return audit;
});

describe("KinAudit", () => {
  it.effect("the audit chain detects an edited row", () =>
    Effect.gen(function* () {
      const audit = yield* seedChain;
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
        ok: true,
        checked: 5,
        firstBadSeq: null,
      });

      // Editing the canonical entry, as someone hiding a failure would.
      yield* allowTampering(sql);
      yield* sql`UPDATE kin_audit SET entry_json = replace(entry_json, '"result":"grant_rejected"',
        '"result":"grant_accepted"') WHERE org_id = ${org} AND seq = 3`;
      assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
        ok: false,
        checked: 2,
        firstBadSeq: 3,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    {
      name: "an edited column",
      tamper: (sql: SqlClient.SqlClient) =>
        sql`UPDATE kin_audit SET event = 'grant_accepted' WHERE org_id = ${org} AND seq = 3`,
    },
    {
      name: "a rehashed edit",
      // The edited row's own hash is recomputed, so only the next row's prevHash gives it away.
      tamper: (sql: SqlClient.SqlClient) =>
        Effect.gen(function* () {
          const [row] = yield* sql<{ entry_json: string }>`
            SELECT entry_json FROM kin_audit WHERE org_id = ${org} AND seq = 3`;
          const { hash: _hash, ...unhashed } = JSON.parse(row!.entry_json);
          const edited = { ...unhashed, result: "grant_accepted" };
          const hash = kinAuditHash(edited);
          yield* sql`UPDATE kin_audit SET entry_json = ${stableStringify({ ...edited, hash })},
            hash = ${hash} WHERE org_id = ${org} AND seq = 3`;
        }),
      firstBadSeq: 4,
    },
    {
      name: "a deleted row",
      tamper: (sql: SqlClient.SqlClient) =>
        sql`DELETE FROM kin_audit WHERE org_id = ${org} AND seq = 3`,
    },
    {
      name: "reordered rows",
      tamper: (sql: SqlClient.SqlClient) =>
        Effect.gen(function* () {
          yield* sql`UPDATE kin_audit SET seq = 100 WHERE org_id = ${org} AND seq = 3`;
          yield* sql`UPDATE kin_audit SET seq = 3 WHERE org_id = ${org} AND seq = 4`;
          yield* sql`UPDATE kin_audit SET seq = 4 WHERE org_id = ${org} AND seq = 100`;
        }),
    },
    {
      name: "an inserted row",
      // A forged entry chained correctly onto seq 2, with every later row shifted down by one.
      tamper: (sql: SqlClient.SqlClient) =>
        Effect.gen(function* () {
          const [prev] = yield* sql<{ hash: string }>`
            SELECT hash FROM kin_audit WHERE org_id = ${org} AND seq = 2`;
          yield* sql`UPDATE kin_audit SET seq = seq + 100 WHERE org_id = ${org} AND seq >= 3`;
          yield* sql`UPDATE kin_audit SET seq = seq - 99 WHERE org_id = ${org} AND seq >= 103`;
          const unhashed = {
            id: "aud_forged",
            orgId: org,
            seq: 3,
            at: "2026-11-08T00:00:00.000Z",
            event: "grant_accepted",
            prevHash: prev!.hash,
          };
          const hash = kinAuditHash(unhashed);
          yield* sql`INSERT INTO kin_audit (id, org_id, seq, at, event, entry_json, prev_hash, hash)
            VALUES ('aud_forged', ${org}, 3, ${Date.parse(unhashed.at)}, 'grant_accepted',
              ${stableStringify({ ...unhashed, hash })}, ${prev!.hash}, ${hash})`;
        }),
      firstBadSeq: 4,
    },
  ])("verify catches $name", ({ tamper, firstBadSeq = 3 }) =>
    Effect.gen(function* () {
      const audit = yield* seedChain;
      const sql = yield* SqlClient.SqlClient;
      yield* audit.append({ orgId: otherOrg, event: "key_registered" });
      yield* allowTampering(sql);
      yield* tamper(sql);
      assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
        ok: false,
        checked: firstBadSeq - 1,
        firstBadSeq,
      });
      // Chains are per org: the other org's stays intact.
      assert.deepStrictEqual(yield* audit.verify({ orgId: otherOrg }), {
        ok: true,
        checked: 1,
        firstBadSeq: null,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the database refuses to update or delete audit rows", () =>
    Effect.gen(function* () {
      const audit = yield* seedChain;
      const sql = yield* SqlClient.SqlClient;
      for (const edit of [
        sql`UPDATE kin_audit SET event = 'grant_accepted' WHERE org_id = ${org} AND seq = 3`,
        sql`DELETE FROM kin_audit WHERE org_id = ${org} AND seq = 3`,
      ]) {
        const failure = yield* Effect.flip(edit);
        assert.include(String(failure.reason.cause), "kin_audit is append-only");
      }
      assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
        ok: true,
        checked: 5,
        firstBadSeq: null,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("concurrent appends form one gapless chain per org", () =>
    Effect.gen(function* () {
      const audit = yield* seed;
      const appended = yield* Effect.all(
        Array.from({ length: 40 }, (_, index) =>
          audit.append({ orgId: index % 2 === 0 ? org : otherOrg, event: "key_registered" }),
        ),
        { concurrency: "unbounded" },
      );
      for (const orgId of [org, otherOrg]) {
        const seqs = appended
          .filter((entry) => entry.orgId === orgId)
          .map((entry) => entry.seq)
          .toSorted((left, right) => left - right);
        assert.deepStrictEqual(
          seqs,
          Array.from({ length: 20 }, (_, index) => index + 1),
        );
        assert.deepStrictEqual(yield* audit.verify({ orgId }), {
          ok: true,
          checked: 20,
          firstBadSeq: null,
        });
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists entries a page at a time", () =>
    Effect.gen(function* () {
      const audit = yield* seedChain;
      const first = yield* listIntact(audit, { orgId: org, limit: 2 });
      assert.deepStrictEqual(
        first.entries.map((entry) => entry.seq),
        [1, 2],
      );
      assert.isTrue(first.hasMore);
      const last = yield* listIntact(audit, { orgId: org, afterSeq: 4, limit: 2 });
      assert.deepStrictEqual(
        last.entries.map((entry) => entry.event),
        ["credential_check_failed"],
      );
      assert.isFalse(last.hasMore);
      const all = (yield* listIntact(audit, { orgId: org, limit: 200 })).entries;
      assert.strictEqual(last.entries[0]!.prevHash, all[3]!.hash);
      assert.deepStrictEqual(
        (yield* listIntact(audit, { orgId: otherOrg, limit: 10 })).entries,
        [],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a corrupt row lists as a marker instead of failing the page", () =>
    Effect.gen(function* () {
      const audit = yield* seedChain;
      const sql = yield* SqlClient.SqlClient;
      yield* allowTampering(sql);
      yield* sql`UPDATE kin_audit SET entry_json = '{not json' WHERE org_id = ${org} AND seq = 3`;
      const { entries } = yield* audit.list({ orgId: org, limit: 10 });
      assert.deepStrictEqual(
        entries.map((entry) => ("corrupt" in entry ? `corrupt:${entry.seq}` : entry.event)),
        ["key_registered", "key_confirmed", "corrupt:3", "key_revoked", "credential_check_failed"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Operations seals settled rows once into kin_audit, rolls back atomically, and survives kin_operations pruning",
    () =>
      Effect.gen(function* () {
        const audit = yield* seed;
        const ops = yield* Operations.Operations;
        const sql = yield* SqlClient.SqlClient;

        // 1. Held operation is NOT sealed yet; settling it seals it once (a second settle is a no-op).
        const heldId = yield* ops.record({
          orgId: org,
          opId: "op_held_1",
          operation: "mail.send",
          mark: "sendsMail",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w1",
          target: "conn_1",
          status: "held",
        });
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 0,
          firstBadSeq: null,
        });
        yield* ops.settleHeld({ orgId: org, opId: heldId, status: "ok", tappedBy: ownerPerson });
        yield* ops.settleHeld({ orgId: org, opId: heldId, status: "error", error: "late" });
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 1,
          firstBadSeq: null,
        });

        // 2. Transactional Operations.run seals on commit and rolls back both tables on failure.
        const rolled = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* ops.run(
                "work.update",
                { orgId: org, actor: { kind: "person", personId: ownerPerson }, via: "rpc" },
                { target: "W-1", execute: () => Effect.succeed("ok") },
              );
              return yield* new KinChatError({ reason: "invalid_state", message: "abort" });
            }),
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(rolled));
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 1,
          firstBadSeq: null,
        });

        // 3. Committed watch restart seals as watch_restarted, and pruning kin_operations leaves kin_audit intact.
        yield* ops.run(
          "watches.again",
          { orgId: org, actor: { kind: "person", personId: ownerPerson }, via: "rpc" },
          { target: "w-1", execute: () => Effect.void },
        );
        // 4. Key-card replacement (changesAccess via secret-card) also seals into kin_audit.
        yield* ops.run(
          "connections.keyReplaced",
          { orgId: org, actor: { kind: "person", personId: ownerPerson }, via: "secret-card" },
          {
            target: "conn_1",
            args: { actorName: "Rhea", lapsed: [] },
            execute: () => Effect.void,
          },
        );
        const cutoff = (yield* Clock.currentTimeMillis) + 10_000;
        const pruned = yield* Operations.pruneOldOperations(sql, cutoff);
        assert.isAtLeast(pruned, 3);
        assert.lengthOf(yield* sql`SELECT 1 FROM kin_operations WHERE org_id = ${org}`, 0);
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 3,
          firstBadSeq: null,
        });
        const listed = yield* listIntact(audit, { orgId: org, limit: 10 });
        assert.deepStrictEqual(
          listed.entries.map((e) => e.event),
          ["execution_finished", "watch_restarted", "execution_finished"],
        );
        assert.include(listed.entries[2]!.result ?? "", '"operation":"connections.keyReplaced"');
        assert.include(listed.entries[2]!.result ?? "", '"mark":"changesAccess"');
        assert.include(listed.entries[2]!.result ?? "", '"via":"secret-card"');
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "H1 & H2: private calls seal only non-private facts + digest, list filters per caller like Recent use, and raw error text never enters kin_audit",
    () =>
      Effect.gen(function* () {
        const audit = yield* seed;
        const ops = yield* Operations.Operations;
        const sql = yield* SqlClient.SqlClient;
        const coOwner = KinPersonId.make("meera");
        const zoya = KinPersonId.make("zoya");
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${coOwner}, ${org}, 'meera', 'Meera', '2026-11-07T00:00:00.000Z', 'co_owner'),
                 (${zoya}, ${org}, 'zoya', 'Zoya', '2026-11-07T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO kin_connections (org_id, connection_id, label, kind, url_host, auth,
            reach, state, created_at, updated_at, person_id)
          VALUES (${org}, 'conn_co', 'Stripe', 'remote', 'api.stripe.example', 'key', 'open', 'active', 0, 0, NULL),
                 (${org}, 'conn_zoya', 'Zoya Mail', 'builtin', 'mail.example', 'oauth', 'open', 'active', 0, 0, ${zoya}),
                 (${org}, 'conn_rhea', 'Rhea Mail', 'builtin', 'mail.example', 'oauth', 'open', 'active', 0, 0, ${ownerPerson})`;

        // 1. Public company call with secret-echoing raw error (H2).
        const secretError = "Vendor rejected token sk_live_INVENTED_SECRET_999888 on /refund";
        yield* ops.record({
          orgId: org,
          opId: "op_co_err",
          operation: "mcp:conn_co/refund_payment",
          mark: "sendsMoney",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-pub",
          target: "conn_co",
          status: "error",
          error: secretError,
        });
        // 2. Private-turn call on company connection (visible to Rhea in Recent use, hidden from Meera).
        yield* ops.record({
          orgId: org,
          opId: "op_co_rhea_priv",
          operation: "mcp:conn_co/list_orders",
          mark: "read",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-rhea-priv",
          target: "conn_co",
          status: "ok",
          privateTo: ownerPerson,
        });
        // 3. Zoya's own personal mailbox send (hidden from everyone in company Recent use).
        yield* ops.record({
          orgId: org,
          opId: "op_zoya_own",
          operation: "mail.send",
          mark: "sendsMail",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-zoya-own",
          target: "conn_zoya",
          status: "ok",
          tappedBy: zoya,
          privateTo: zoya,
        });
        // 4. Rhea's own personal mailbox send (hidden from Meera and from company Recent use).
        yield* ops.record({
          orgId: org,
          opId: "op_rhea_own",
          operation: "mail.send",
          mark: "sendsMail",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-rhea-own",
          target: "conn_rhea",
          status: "ok",
          tappedBy: ownerPerson,
          privateTo: ownerPerson,
        });

        // H2: kin_operations keeps readable error; kin_audit never holds raw error text.
        const [opErrRow] = yield* sql<{ error: string | null }>`
          SELECT error FROM kin_operations WHERE org_id = ${org} AND op_id = 'op_co_err'`;
        assert.strictEqual(opErrRow?.error, secretError);
        const rawAuditRows = yield* sql<{ seq: number; entry_json: string }>`
          SELECT seq, entry_json FROM kin_audit WHERE org_id = ${org} ORDER BY seq`;
        assert.lengthOf(rawAuditRows, 4);
        for (const r of rawAuditRows) {
          assert.notInclude(r.entry_json, "sk_live_INVENTED_SECRET_999888");
        }
        const errEntry = JSON.parse(JSON.parse(rawAuditRows[0]!.entry_json).result);
        assert.strictEqual(errEntry.errorClass, "error");
        assert.strictEqual(errEntry.errorDigest, sha256Hex(secretError));
        assert.isUndefined(errEntry.error);

        // H1: private rows seal non-private facts + rowDigest only (no via/tappedBy/actorId).
        const zoyaSealed = JSON.parse(JSON.parse(rawAuditRows[2]!.entry_json).result);
        assert.strictEqual(zoyaSealed.private, true);
        assert.strictEqual(zoyaSealed.owner, zoya);
        assert.strictEqual(zoyaSealed.target, "conn_zoya");
        assert.strictEqual(zoyaSealed.tool, "mail_send");
        assert.strictEqual(zoyaSealed.status, "ok");
        assert.match(zoyaSealed.rowDigest, /^[0-9a-f]{64}$/);
        assert.isUndefined(zoyaSealed.via);
        assert.isUndefined(zoyaSealed.tappedBy);
        assert.isUndefined(zoyaSealed.actorId);

        // H1: kin.audit.list returns for each owner-level caller what Recent use shows them.
        const handlersFor = (personId: KinPersonId) =>
          Layer.build(
            Layer.merge(
              Layer.mock(KinIdentity)({
                owner: { _tag: "person" as const, orgId: org, personId: ownerPerson },
                resolve: () => Effect.succeed([{ _tag: "person" as const, orgId: org, personId }]),
                isAgentThread: () => false,
                isLeadThread: () => false,
              }),
              Layer.succeed(SqlClient.SqlClient, sql),
            ),
          ).pipe(
            Effect.flatMap((services) =>
              makeKinRetiredApprovalHandlers(
                {
                  sessionId,
                  subject: "browser",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                },
                Option.some(services),
              ),
            ),
          );
        const rheaHandlers = yield* handlersFor(ownerPerson);
        const meeraHandlers = yield* handlersFor(coOwner);
        const rheaList = yield* rheaHandlers["kin.audit.list"]({ orgId: org, limit: 10 });
        const meeraList = yield* meeraHandlers["kin.audit.list"]({ orgId: org, limit: 10 });
        const opIdsOf = (entries: ReadonlyArray<KinAuditEntry | { readonly corrupt: true }>) =>
          entries.map((e) => ("corrupt" in e ? "corrupt" : JSON.parse(e.result ?? "{}").opId));
        assert.deepStrictEqual(opIdsOf(rheaList.entries), ["op_co_err", "op_co_rhea_priv"]);
        assert.deepStrictEqual(opIdsOf(meeraList.entries), ["op_co_err"]);
        // Pagination skips hidden private rows without reporting false hasMore.
        const meeraPage1 = yield* meeraHandlers["kin.audit.list"]({ orgId: org, limit: 1 });
        assert.deepStrictEqual(opIdsOf(meeraPage1.entries), ["op_co_err"]);
        assert.isFalse(meeraPage1.hasMore);
        const rheaPage1 = yield* rheaHandlers["kin.audit.list"]({ orgId: org, limit: 1 });
        assert.deepStrictEqual(opIdsOf(rheaPage1.entries), ["op_co_err"]);
        assert.isTrue(rheaPage1.hasMore);
        const rheaPage2 = yield* rheaHandlers["kin.audit.list"]({
          orgId: org,
          limit: 1,
          afterSeq: rheaPage1.entries[0]!.seq,
        });
        assert.deepStrictEqual(opIdsOf(rheaPage2.entries), ["op_co_rhea_priv"]);
        assert.isFalse(rheaPage2.hasMore);

        // verify still covers all 4 rows and catches edited, deleted, or inserted rows.
        assert.deepStrictEqual(yield* rheaHandlers["kin.audit.verify"]({ orgId: org }), {
          ok: true,
          checked: 4,
          firstBadSeq: null,
        });
        const [origRow3] = yield* sql<{
          id: string;
          org_id: string;
          seq: number;
          at: number;
          event: string;
          entry_json: string;
          prev_hash: string;
          hash: string;
        }>`SELECT * FROM kin_audit WHERE org_id = ${org} AND seq = 3`;
        yield* allowTampering(sql);
        // 1. Edited private row.
        yield* sql`UPDATE kin_audit SET entry_json = replace(entry_json, 'mail_send', 'mail_tampered')
          WHERE org_id = ${org} AND seq = 3`;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: false,
          checked: 2,
          firstBadSeq: 3,
        });
        // 2. Deleted private row.
        yield* sql`DELETE FROM kin_audit WHERE org_id = ${org} AND seq = 3`;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: false,
          checked: 2,
          firstBadSeq: 3,
        });
        // 3. Restored private row + inserted forged row at seq 5.
        yield* sql`INSERT INTO kin_audit ${sql.insert(origRow3!)}`;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 4,
          firstBadSeq: null,
        });
        yield* sql`INSERT INTO kin_audit (id, org_id, seq, at, event, entry_json, prev_hash, hash)
          VALUES ('aud_forged', ${org}, 5, 9999, 'execution_finished', '{}', ${origRow3!.hash}, 'badhash')`;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: false,
          checked: 4,
          firstBadSeq: 5,
        });
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect(
    "seals source and sure on settled operations, catches tampering with source, hides private source in rowDigest, and still verifies pre-K274 audit rows",
    () =>
      Effect.gen(function* () {
        const audit = yield* seed;
        const ops = yield* Operations.Operations;
        const sql = yield* SqlClient.SqlClient;

        // 1. Pre-K274 audit row (sealed before source/sure existed, no source/sure keys in result).
        yield* audit.append({
          orgId: org,
          event: "execution_finished",
          result: stableStringify({
            opId: "op_legacy_pre_k274",
            operation: "records.update",
            mark: "change",
            actorKind: "agent",
            actorId: "chief",
            via: "turn:w-old",
            target: "clients:acme",
            status: "ok",
            tappedBy: null,
            errorClass: "none",
            errorDigest: null,
          }),
        });

        // 2. Public settled operation with source and sure.
        yield* ops.record({
          orgId: org,
          opId: "op_with_source",
          operation: "records.update",
          mark: "change",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-src",
          target: "clients:acme",
          status: "ok",
          source: "mail:msg-42",
          sure: 0.92,
        });

        // 3. Private settled operation with source and sure (sealed only inside rowDigest).
        yield* ops.record({
          orgId: org,
          opId: "op_private_source",
          operation: "records.update",
          mark: "change",
          actor: { kind: "agent", agentId: "chief" as never },
          via: "turn:w-priv-src",
          target: "clients:acme",
          status: "ok",
          privateTo: ownerPerson,
          source: "mail:private-note-7",
          sure: 0.85,
        });

        // Both columns are written to kin_operations and sealed into kin_audit.
        const [opRow] = yield* sql<{ source: string | null; sure: number | null }>`
          SELECT source, sure FROM kin_operations WHERE org_id = ${org} AND op_id = 'op_with_source'`;
        assert.deepStrictEqual(opRow, { source: "mail:msg-42", sure: 0.92 });

        const rows = yield* sql<{ seq: number; entry_json: string }>`
          SELECT seq, entry_json FROM kin_audit WHERE org_id = ${org} ORDER BY seq`;
        assert.lengthOf(rows, 3);
        const pubResult = JSON.parse(JSON.parse(rows[1]!.entry_json).result);
        assert.strictEqual(pubResult.source, "mail:msg-42");
        assert.strictEqual(pubResult.sure, 0.92);

        // Private row never exposes raw source text in entry_json, and binds it inside rowDigest.
        assert.notInclude(rows[2]!.entry_json, "mail:private-note-7");
        const [privOpRow] = yield* sql<{ at: number }>`
          SELECT at FROM kin_operations WHERE org_id = ${org} AND op_id = 'op_private_source'`;
        const privResult = JSON.parse(JSON.parse(rows[2]!.entry_json).result);
        const expectedDigest = sha256Hex(
          stableStringify({
            opId: "op_private_source",
            at: Math.max(0, Math.trunc(privOpRow!.at)),
            operation: "records.update",
            mark: "change",
            actorKind: "agent",
            actorId: "chief",
            via: "turn:w-priv-src",
            target: "clients:acme",
            status: "ok",
            tappedBy: null,
            privateTo: ownerPerson,
            errorClass: "none",
            errorDigest: null,
            source: "mail:private-note-7",
            sure: 0.85,
          }),
        );
        assert.strictEqual(privResult.rowDigest, expectedDigest);

        // Pre-K274 row + new rows all verify cleanly together.
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 3,
          firstBadSeq: null,
        });

        // Tampering with source on the settled row fails verify.
        yield* allowTampering(sql);
        yield* sql`UPDATE kin_audit SET entry_json = replace(entry_json, 'mail:msg-42', 'mail:msg-99')
          WHERE org_id = ${org} AND seq = 2`;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: false,
          checked: 1,
          firstBadSeq: 2,
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "K276 backfills kin_connection_calls into kin_operations idempotently without dropping the old table",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO kin_connection_calls (
            org_id, call_id, connection_id, tool_name, agent_id, wakeup_id, mode, action_id,
            args_json, reason, status, refused_reason, result_chars, result_bytes, duration_ms,
            created_at, private_to
          ) VALUES
            (${org}, 'call_ok', 'conn_1', 'list_orders', 'chief', 'wake-1', 'read', NULL,
              '{"limit":5}', NULL, 'ok', NULL, 42, 42, 18, 1000, NULL),
            (${org}, 'call_refused', 'conn_1', 'refund_payment', 'chief', 'wake-2', 'ask', NULL,
              '{"amount":50}', NULL, 'refused', 'The owner paused PostHog.', NULL, NULL, 3, 2000, 'rhea'),
            (${org}, 'call_held', 'conn_1', 'mail_send', 'chief', 'wake-3', 'ask', 'ask-3',
              NULL, NULL, 'awaiting_approval', NULL, NULL, NULL, NULL, 3000, NULL),
            (${org}, 'call_offered', NULL, 'github', 'chief', 'wake-4', NULL, NULL,
              NULL, NULL, 'offered', NULL, NULL, NULL, NULL, 4000, NULL)`;

        yield* K276BackfillConnectionCalls;
        // Safe to run twice.
        yield* K276BackfillConnectionCalls;

        const ops = yield* sql<{
          opId: string;
          at: number;
          operation: string;
          mark: string;
          via: string;
          target: string | null;
          status: string;
          privateTo: string | null;
          error: string | null;
        }>`SELECT op_id AS "opId", at, operation, mark, via, target, status,
            private_to AS "privateTo", error
          FROM kin_operations WHERE org_id = ${org} ORDER BY at`;
        assert.deepStrictEqual(ops, [
          {
            opId: "call_ok",
            at: 1000,
            operation: "mcp:conn_1/list_orders",
            mark: "read",
            via: "turn:wake-1",
            target: "conn_1",
            status: "ok",
            privateTo: null,
            error: null,
          },
          {
            opId: "call_refused",
            at: 2000,
            operation: "mcp:conn_1/refund_payment",
            mark: "unknown",
            via: "turn:wake-2",
            target: "conn_1",
            status: "refused",
            privateTo: "rhea",
            error: "The owner paused PostHog.",
          },
          {
            opId: "call_held",
            at: 3000,
            operation: "mail.send",
            mark: "sendsMail",
            via: "turn:wake-3",
            target: "conn_1",
            status: "held",
            privateTo: null,
            error: null,
          },
          {
            opId: "call_offered",
            at: 4000,
            operation: "connection:offer:github",
            mark: "change",
            via: "turn:wake-4",
            target: null,
            status: "ok",
            privateTo: null,
            error: null,
          },
        ]);
        // Old table is NOT dropped.
        assert.lengthOf(yield* sql`SELECT 1 FROM kin_connection_calls WHERE org_id = ${org}`, 4);

        // Pre-K268 non-mail ask fallback uses mark='unknown' (not 'sendsMoney') in copyAskOperation
        // and settleOrInsertAskOperation, and settles into kin_audit.
        yield* sql`INSERT INTO kin_connections (org_id, connection_id, label, kind, url_host, auth,
            reach, state, created_at, updated_at)
          VALUES (${org}, 'conn_pre', 'Stripe', 'remote', 'api.stripe.example', 'key', 'open',
            'active', 0, 0)`;
        yield* sql`INSERT INTO kin_connection_asks (org_id, ask_id, connection_id, tool_name,
            pin_digest, payload_json, agent_id, wakeup_id, chat_id, proposed_at, state, decided_by)
          VALUES
            (${org}, 'ask_pre_copy', 'conn_pre', 'custom_action', 'd1', '{}', 'chief', 'w1', 'c1', 0, 'open', NULL),
            (${org}, 'ask_pre_settle', 'conn_pre', 'custom_action', 'd1', '{}', 'chief', 'w1', 'c1', 0, 'sending', ${ownerPerson})`;
        yield* Operations.copyAskOperation(sql, org, "ask_missing", "ask_pre_copy", { at: 5000 });
        yield* Operations.settleOrInsertAskOperation(sql, {
          orgId: org,
          askId: "ask_pre_settle",
          status: "ok",
          at: 6000,
          ms: 12,
          error: null,
        });
        const preOps = yield* sql<{ opId: string; mark: string; status: string }>`
          SELECT op_id AS "opId", mark, status FROM kin_operations
          WHERE org_id = ${org} AND op_id IN ('ask_pre_copy', 'ask_pre_settle') ORDER BY op_id`;
        assert.deepStrictEqual(preOps, [
          { opId: "ask_pre_copy", mark: "unknown", status: "held" },
          { opId: "ask_pre_settle", mark: "unknown", status: "ok" },
        ]);
        const audit = yield* KinAudit;
        assert.deepStrictEqual(yield* audit.verify({ orgId: org }), {
          ok: true,
          checked: 1,
          firstBadSeq: null,
        });
      }).pipe(Effect.provide(layer)),
  );
});

describe("kin.audit RPCs", () => {
  it.effect("only the org owner can list or verify the audit", () =>
    Effect.gen(function* () {
      const kin = yield* Kin.KinServer.pipe(
        Effect.provide(
          Kin.layer.pipe(
            Layer.provide(kinSecretsTest),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
            // Push deep links name the host environment.
            Layer.provide(
              Layer.mock(ServerEnvironment.ServerEnvironment)({
                getEnvironmentId: Effect.succeed(EnvironmentId.make("env_kin")),
              }),
            ),
          ),
        ),
      );
      if (Option.isNone(kin.services)) return assert.fail("Avalon Flow services missing");
      const services = kin.services.value;
      const handlersFor = (scopes: AuthenticatedSession["scopes"], kinServices = kin.services) =>
        makeKinRetiredApprovalHandlers(
          { sessionId, subject: "browser", method: "browser-session-cookie", scopes },
          kinServices,
        );
      yield* pairSession(sessionId);
      const ownerHandlers = yield* handlersFor(AuthStandardClientScopes);
      assert.deepStrictEqual(yield* ownerHandlers["kin.audit.verify"]({ orgId: defaultOrg }), {
        ok: true,
        checked: 0,
        firstBadSeq: null,
      });
      assert.include(
        yield* ownerHandlers["kin.audit.list"]({ orgId: otherOrg, limit: 10 }).pipe(Effect.flip),
        { reason: "not_owner" },
      );
      const anonymousHandlers = yield* handlersFor([]);
      assert.include(
        yield* anonymousHandlers["kin.audit.verify"]({ orgId: defaultOrg }).pipe(Effect.flip),
        { reason: "not_owner" },
      );

      // A real non-owner person in the owner's org: membership alone must not open the audit.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, github_login, created_at)
        VALUES (${member}, ${defaultOrg}, 'member', 'Member', NULL, '2026-11-08T00:00:00.000Z')`;
      const identity = Context.get(services, KinIdentity);
      const asMember = Option.some(
        Context.add(services, KinIdentity, {
          ...identity,
          resolve: () =>
            Effect.succeed([{ _tag: "person" as const, orgId: defaultOrg, personId: member }]),
        }),
      );
      const memberHandlers = yield* handlersFor(AuthStandardClientScopes, asMember);
      assert.include(
        yield* memberHandlers["kin.audit.verify"]({ orgId: defaultOrg }).pipe(Effect.flip),
        { reason: "not_owner" },
      );
      assert.include(
        yield* memberHandlers["kin.audit.list"]({ orgId: defaultOrg, limit: 10 }).pipe(Effect.flip),
        { reason: "not_owner" },
      );

      const kinOff = yield* handlersFor(AuthStandardClientScopes, Option.none());
      assert.include(yield* kinOff["kin.audit.verify"]({ orgId: defaultOrg }).pipe(Effect.flip), {
        reason: "disabled",
      });
      yield* sql`ALTER TABLE kin_audit RENAME TO kin_audit_gone`;
      assert.include(
        yield* ownerHandlers["kin.audit.list"]({ orgId: defaultOrg, limit: 10 }).pipe(Effect.flip),
        { reason: "unavailable" },
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
});
