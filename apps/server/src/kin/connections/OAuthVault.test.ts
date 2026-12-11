import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ConnectionSecrets from "./ConnectionSecrets.ts";
import * as OAuthVault from "./OAuthVault.ts";

const orgId = KinOrgId.make("org_vault");
const at = "2026-12-01T09:00:00.000Z";

const vaultLayer = OAuthVault.layer.pipe(
  Layer.provideMerge(ConnectionSecrets.layer),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-vault-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);

const seedConnection = Effect.fn("OAuthVaultTest.seedConnection")(function* (
  org: KinOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${org}, 'Ambermill', ${at}) ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url_host,
      auth, reach, state, created_at, updated_at)
    VALUES (${org}, ${connectionId}, 'google', 'Mail', 'builtin', '', 'oauth', 'closed', 'active',
      0, 0)`;
});

describe("OAuthVault", () => {
  it.effect("keeps a secret per company and hands it back redacted", () =>
    Effect.gen(function* () {
      const vault = yield* OAuthVault.OAuthVault;
      yield* vault.putSecret(orgId, "github-app", Redacted.make("ghs_invented_value"));
      const got = yield* vault.getSecret(orgId, "github-app");
      assert.isTrue(Option.isSome(got));
      const secret = Option.getOrThrow(got);
      assert.isTrue(Redacted.isRedacted(secret));
      assert.strictEqual(Redacted.value(secret), "ghs_invented_value");
      assert.notInclude(String(secret), "ghs_invented_value");
      assert.notInclude(JSON.stringify({ secret }), "ghs_invented_value");
      assert.isTrue(
        Option.isNone(yield* vault.getSecret(KinOrgId.make("org_other"), "github-app")),
      );
      const bad = yield* vault.getSecret(orgId, "../escape").pipe(Effect.flip);
      assert.strictEqual(bad.reason, "invalid_state");
    }).pipe(Effect.provide(vaultLayer)),
  );

  it.effect("revoking bumps the generation, so a check bound to the old one fails", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_mail");
      const vault = yield* OAuthVault.OAuthVault;
      const secrets = yield* ConnectionSecrets.KinConnectionSecrets;
      yield* secrets.set("conn_mail", Redacted.make({ header: "Authorization", key: "invented" }));
      const gen = yield* vault.generation(orgId, "conn_mail");
      yield* vault.verifyGeneration(orgId, "conn_mail", gen);

      yield* vault.revoke(orgId, "conn_mail");

      assert.strictEqual(yield* vault.generation(orgId, "conn_mail"), gen + 1);
      const stale = yield* vault.verifyGeneration(orgId, "conn_mail", gen).pipe(Effect.flip);
      assert.strictEqual(stale.reason, "invalid_state");
      assert.isTrue(Option.isNone(yield* secrets.get("conn_mail")));
    }).pipe(Effect.provide(vaultLayer)),
  );

  it.effect("fails cleanly for a removed or unknown connection", () =>
    Effect.gen(function* () {
      yield* seedConnection(orgId, "conn_gone");
      const sql = yield* SqlClient.SqlClient;
      const vault = yield* OAuthVault.OAuthVault;
      yield* sql`UPDATE kin_connections SET removed_at = 1 WHERE connection_id = 'conn_gone'`;
      const removed = yield* vault.verifyGeneration(orgId, "conn_gone", 0).pipe(Effect.flip);
      assert.strictEqual(removed.reason, "not_found");
      const unknown = yield* vault.revoke(orgId, "conn_never").pipe(Effect.flip);
      assert.strictEqual(unknown.reason, "not_found");
      const otherOrg = yield* vault
        .verifyGeneration(KinOrgId.make("org_other"), "conn_gone", 0)
        .pipe(Effect.flip);
      assert.strictEqual(otherOrg.reason, "not_found");
    }).pipe(Effect.provide(vaultLayer)),
  );
});
