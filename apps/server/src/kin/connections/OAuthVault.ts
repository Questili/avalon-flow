import { KinChatError, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { KinConnectionSecrets } from "./ConnectionSecrets.ts";

// The store's own errors name only the secret, never its value; callers see none of them.
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't reach its secret store.",
});
const notConnected = new KinChatError({
  reason: "not_found",
  message: "That connection isn't connected any more, so nothing ran.",
});
const signedInElsewhere = new KinChatError({
  reason: "invalid_state",
  message:
    "That connection was signed in again since this was proposed, so nothing ran. Ask for it again.",
});

const SAFE_PART = /^[A-Za-z0-9_.-]{1,128}$/;
const vaultName = (orgId: KinOrgId, key: string) =>
  SAFE_PART.test(orgId) && SAFE_PART.test(key)
    ? Effect.succeed(`kin-vault-${orgId}-${key}`)
    : Effect.fail(
        new KinChatError({ reason: "invalid_state", message: "That secret name isn't allowed." }),
      );

/**
 * One door to credentials and to the sign-in generation they belong to. A held action binds to a
 * connection's `sign_in_gen`; any sign-in, reconnect or revoke bumps it, so `verifyGeneration`
 * refuses every action proposed for the account before.
 */
export class OAuthVault extends Context.Service<
  OAuthVault,
  {
    readonly putSecret: (
      orgId: KinOrgId,
      key: string,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, KinChatError>;
    readonly getSecret: (
      orgId: KinOrgId,
      key: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, KinChatError>;
    /** The connection's current `sign_in_gen`; fails when it is gone. */
    readonly generation: (
      orgId: KinOrgId,
      connectionId: string,
    ) => Effect.Effect<number, KinChatError>;
    readonly verifyGeneration: (
      orgId: KinOrgId,
      connectionId: string,
      expectedSignInGen: number,
    ) => Effect.Effect<void, KinChatError>;
    /** Bumps the generation, then forgets the credential, so nothing bound to the old one runs. */
    readonly revoke: (orgId: KinOrgId, connectionId: string) => Effect.Effect<void, KinChatError>;
  }
>()("t3/kin/connections/OAuthVault") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const connectionSecrets = yield* KinConnectionSecrets;

  const generation = Effect.fn("OAuthVault.generation")(function* (
    orgId: KinOrgId,
    connectionId: string,
  ) {
    const [row] = yield* sql<{ gen: number }>`SELECT sign_in_gen AS gen FROM kin_connections
      WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND removed_at IS NULL`.pipe(
      Effect.mapError(() => unavailable),
    );
    if (row === undefined) return yield* notConnected;
    return row.gen;
  });

  return OAuthVault.of({
    putSecret: Effect.fn("OAuthVault.putSecret")(function* (orgId, key, value) {
      const name = yield* vaultName(orgId, key);
      yield* store
        .set(name, new TextEncoder().encode(Redacted.value(value)))
        .pipe(Effect.mapError(() => unavailable));
    }),
    getSecret: Effect.fn("OAuthVault.getSecret")(function* (orgId, key) {
      const name = yield* vaultName(orgId, key);
      const bytes = yield* store.get(name).pipe(Effect.mapError(() => unavailable));
      return Option.map(bytes, (value) => Redacted.make(new TextDecoder().decode(value)));
    }),
    generation,
    verifyGeneration: Effect.fn("OAuthVault.verifyGeneration")(
      function* (orgId, connectionId, expectedSignInGen) {
        if ((yield* generation(orgId, connectionId)) !== expectedSignInGen)
          return yield* signedInElsewhere;
      },
    ),
    revoke: Effect.fn("OAuthVault.revoke")(function* (orgId, connectionId) {
      // Bumped before the credential goes, so a confirm that read the old generation fails either way.
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const bumped = yield* sql`UPDATE kin_connections SET sign_in_gen = sign_in_gen + 1
              WHERE org_id = ${orgId} AND connection_id = ${connectionId} RETURNING 1`;
            if (bumped.length === 0) return yield* notConnected;
            yield* connectionSecrets.remove(connectionId);
          }),
        )
        .pipe(Effect.catchTags({ SqlError: () => Effect.fail(unavailable) }));
    }),
  });
});

/** Needs the server's secret store and Avalon Flow's connection secrets on the same files. */
export const layer = Layer.effect(OAuthVault, make);
