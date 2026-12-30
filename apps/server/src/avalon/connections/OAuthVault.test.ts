import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ConnectionSecrets from "./ConnectionSecrets.ts";
import * as OAuthVault from "./OAuthVault.ts";

const orgId = AvalonOrgId.make("org_vault");
const at = "2026-12-01T09:00:00.000Z";

const baseLayer = ConnectionSecrets.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: `${STORED_ID.vaultDash}test-` }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);

/** Connection secrets whose removal always fails, over the real ones. */
const failingRemoval = Layer.effect(
  ConnectionSecrets.AvalonConnectionSecrets,
  Effect.gen(function* () {
    const secrets = yield* ConnectionSecrets.AvalonConnectionSecrets;
    return ConnectionSecrets.AvalonConnectionSecrets.of({
      ...secrets,
      remove: () =>
        Effect.fail(new AvalonChatError({ reason: "unavailable", message: "Disk is gone." })),
    });
  }),
);

const seedConnection = Effect.fn("OAuthVaultTest.seedConnection")(function* (
  org: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${org}, 'Ambermill', ${at}) ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
      auth, reach, state, created_at, updated_at)
    VALUES (${org}, ${connectionId}, 'google', 'Mail', 'builtin', '', 'oauth', 'closed', 'active',
      0, 0)`;
});

describe("OAuthVault", () => {
  it.effect("statement passwords an earlier version kept are deleted, and nothing else is", () =>
    Effect.gen(function* () {
      const store = yield* ServerSecretStore.ServerSecretStore;
      const kept = ["kin-bank-account-key", "kin-connection-conn_0123456789abcdef01234567"];
      const passwords = ["a", "b"].map((one) => `kin-statement-${one.repeat(24)}`);
      for (const name of [...kept, ...passwords])
        yield* store.set(name, new TextEncoder().encode("invented"));
      yield* (yield* ConnectionSecrets.AvalonConnectionSecrets).removeStatementPasswords();
      for (const name of kept) assert.isTrue(Option.isSome(yield* store.get(name)));
      for (const name of passwords) assert.isTrue(Option.isNone(yield* store.get(name)));
    }).pipe(Effect.provide(baseLayer)),
  );

  it.effect("revoking bumps the generation, so a check bound to the old one fails", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_mail");
      const vault = yield* OAuthVault.makeGenerationGate;
      const secrets = yield* ConnectionSecrets.AvalonConnectionSecrets;
      yield* secrets.set("conn_mail", Redacted.make({ header: "Authorization", key: "invented" }));
      const gen = yield* vault.generation(orgId, "conn_mail");
      yield* vault.verifyGeneration(orgId, "conn_mail", gen);

      yield* vault.revoke(orgId, "conn_mail");

      assert.strictEqual(yield* vault.generation(orgId, "conn_mail"), gen + 1);
      const stale = yield* vault.verifyGeneration(orgId, "conn_mail", gen).pipe(Effect.flip);
      assert.strictEqual(stale.reason, "invalid_state");
      assert.isTrue(Option.isNone(yield* secrets.get("conn_mail")));
    }).pipe(Effect.provide(baseLayer)),
  );

  it.effect("fails cleanly for a removed or unknown connection", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_gone");
      const sql = yield* SqlClient.SqlClient;
      const vault = yield* OAuthVault.makeGenerationGate;
      yield* sql`UPDATE avalon_connections SET removed_at = 1 WHERE connection_id = 'conn_gone'`;
      const removed = yield* vault.verifyGeneration(orgId, "conn_gone", 0).pipe(Effect.flip);
      assert.strictEqual(removed.reason, "not_found");
      const unknown = yield* vault.revoke(orgId, "conn_never").pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "not_found");
      const otherOrg = yield* vault
        .verifyGeneration(AvalonOrgId.make("org_other"), "conn_gone", 0)
        .pipe(Effect.flip);
      assert.strictEqual(otherOrg.reason, "not_found");
    }).pipe(Effect.provide(baseLayer)),
  );

  it.effect("refuses a paused, signed-out or other-account connection on the same generation", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_mail");
      const sql = yield* SqlClient.SqlClient;
      const vault = yield* OAuthVault.makeGenerationGate;
      yield* sql`UPDATE avalon_connections SET account_label = 'rhea@example.test'
        WHERE connection_id = 'conn_mail'`;
      const shown = yield* vault.shownAccount(orgId, "conn_mail");
      assert.deepStrictEqual(shown, { signInGen: 0, accountLabel: "rhea@example.test" });
      yield* vault.verifyGeneration(orgId, "conn_mail", 0, "rhea@example.test");
      const read = yield* vault.readForShownAccount(orgId, "conn_mail", shown, Effect.succeed(1));
      assert.strictEqual(read, 1);

      const refusedWhen = Effect.fnUntraced(function* (
        change: Effect.Effect<unknown, SqlError.SqlError>,
      ) {
        yield* change;
        const refused = yield* vault
          .verifyGeneration(orgId, "conn_mail", 0, "rhea@example.test")
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "invalid_state");
        yield* sql`UPDATE avalon_connections SET paused_at = NULL, state = 'active',
            account_label = 'rhea@example.test' WHERE connection_id = 'conn_mail'`;
      });
      yield* refusedWhen(
        sql`UPDATE avalon_connections SET paused_at = 1 WHERE connection_id = 'conn_mail'`,
      );
      yield* refusedWhen(
        sql`UPDATE avalon_connections SET state = 'needs_sign_in' WHERE connection_id = 'conn_mail'`,
      );
      yield* refusedWhen(
        sql`UPDATE avalon_connections SET account_label = 'mallory@example.test'
          WHERE connection_id = 'conn_mail'`,
      );

      // A swap during the read is caught by the check after it.
      const swapped = yield* vault
        .readForShownAccount(
          orgId,
          "conn_mail",
          shown,
          sql`UPDATE avalon_connections SET sign_in_gen = 1 WHERE connection_id = 'conn_mail'`,
        )
        .pipe(Effect.flip);
      assert.strictEqual(swapped._tag === "AvalonChatError" && swapped.reason, "invalid_state");
    }).pipe(Effect.provide(baseLayer)),
  );

  it.effect("an unnamed card sends only while the account stays unnamed; names match loosely", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_mail");
      const sql = yield* SqlClient.SqlClient;
      const vault = yield* OAuthVault.makeGenerationGate;
      const named = (label: string | null) =>
        sql`UPDATE avalon_connections SET account_label = ${label} WHERE connection_id = 'conn_mail'`;
      const check = (label: string | null | undefined) =>
        vault.verifyGeneration(orgId, "conn_mail", 0, label).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      // Shown unnamed: a name given since on the same generation is another account's.
      assert.isTrue(yield* check(null));
      yield* named("   ");
      assert.isTrue(yield* check(null), "a blank name is no name");
      yield* named("rhea@example.test");
      assert.isFalse(yield* check(null));
      assert.isTrue(yield* check(undefined), "an omitted account isn't checked");
      // Case and surrounding space aren't another account; a blank card isn't this one.
      assert.isTrue(yield* check("  Rhea@Example.TEST "));
      assert.isFalse(yield* check(" "));
      yield* named(" RHEA@example.test ");
      assert.isTrue(yield* check("rhea@example.test"));
    }).pipe(Effect.provide(baseLayer)),
  );

  it.effect("keeps the bumped generation when forgetting the credential fails", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_mail");
      const vault = yield* OAuthVault.makeGenerationGate;
      const gen = yield* vault.generation(orgId, "conn_mail");
      const failed = yield* vault.revoke(orgId, "conn_mail").pipe(Effect.flip);
      assert.strictEqual(failed.reason, "unavailable");
      assert.strictEqual(yield* vault.generation(orgId, "conn_mail"), gen + 1);
    }).pipe(Effect.provide(failingRemoval.pipe(Layer.provideMerge(baseLayer)))),
  );
});
