import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { canonicalAddress } from "./ConnectionRows.ts";
import { AvalonConnectionSecrets } from "./ConnectionSecrets.ts";

// The store's own errors name only the secret, never its value; callers see none of them.
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't reach its secret store.",
});
const notConnected = new AvalonChatError({
  reason: "not_found",
  message: "That connection isn't connected any more, so nothing ran.",
});
const signedInElsewhere = new AvalonChatError({
  reason: "invalid_state",
  message:
    "That connection was signed in again since this was proposed, so nothing ran. Ask for it again.",
});
const paused = new AvalonChatError({
  reason: "invalid_state",
  message: "That connection is paused, so nothing ran.",
});
const needsSignIn = new AvalonChatError({
  reason: "invalid_state",
  message: "That connection needs signing in again, so nothing ran.",
});

/** What a held action was shown for: the sign-in generation and, when known, the account. */
export interface ShownAccount {
  readonly signInGen: number;
  readonly accountLabel: string | null;
}

export interface GenerationGate {
  /** The connection's current `sign_in_gen`; fails when it is gone. */
  readonly generation: (
    orgId: AvalonOrgId,
    connectionId: string,
  ) => Effect.Effect<number, AvalonChatError>;
  /** The generation and account a proposal seals; fails when the connection is gone. */
  readonly shownAccount: (
    orgId: AvalonOrgId,
    connectionId: string,
  ) => Effect.Effect<ShownAccount, AvalonChatError>;
  /**
   * Refuses unless the connection is live, unpaused, signed in, on the expected generation and,
   * when one was shown, on the same account.
   */
  readonly verifyGeneration: (
    orgId: AvalonOrgId,
    connectionId: string,
    expectedSignInGen: number,
    expectedAccountLabel?: string | null | undefined,
  ) => Effect.Effect<void, AvalonChatError>;
  /** Runs `read` between two `verifyGeneration`s, so its credential is the shown account's. */
  readonly readForShownAccount: <A, E, R>(
    orgId: AvalonOrgId,
    connectionId: string,
    expected: ShownAccount,
    read: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | AvalonChatError, R>;
  /** Bumps the generation, then forgets the credential, so nothing bound to the old one runs. */
  readonly revoke: (
    orgId: AvalonOrgId,
    connectionId: string,
  ) => Effect.Effect<void, AvalonChatError>;
}

/**
 * The vault's generation checks alone, over the database and connection secrets: for a service
 * that already holds those and keeps no secrets of its own here.
 */
export const makeGenerationGate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const connectionSecrets = yield* AvalonConnectionSecrets;

  // On the writer, never `readOnly`: a reader's snapshot could predate a committed move.
  const connectionOf = Effect.fnUntraced(function* (orgId: AvalonOrgId, connectionId: string) {
    const [row] = yield* sql<{
      gen: number;
      accountLabel: string | null;
      state: string;
      pausedAt: number | null;
    }>`SELECT sign_in_gen AS gen, account_label AS "accountLabel", state, paused_at AS "pausedAt"
      FROM avalon_connections
      WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND removed_at IS NULL`.pipe(
      Effect.mapError(() => unavailable),
    );
    if (row === undefined) return yield* notConnected;
    return row;
  });

  const verifyGeneration = Effect.fn("OAuthVault.verifyGeneration")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
    expectedSignInGen: number,
    expectedAccountLabel?: string | null | undefined,
  ) {
    const row = yield* connectionOf(orgId, connectionId);
    if (row.pausedAt !== null) return yield* paused;
    if (row.state === "needs_sign_in") return yield* needsSignIn;
    if (row.gen !== expectedSignInGen) return yield* signedInElsewhere;
    // Omitted skips the account; an unnamed card (`null`) matches only a still-unnamed account.
    if (
      expectedAccountLabel !== undefined &&
      canonicalAddress(row.accountLabel ?? "") !== canonicalAddress(expectedAccountLabel ?? "")
    )
      return yield* signedInElsewhere;
  });

  const gate: GenerationGate = {
    generation: Effect.fn("OAuthVault.generation")(function* (orgId, connectionId) {
      return (yield* connectionOf(orgId, connectionId)).gen;
    }),
    shownAccount: Effect.fn("OAuthVault.shownAccount")(function* (orgId, connectionId) {
      const row = yield* connectionOf(orgId, connectionId);
      return { signInGen: row.gen, accountLabel: row.accountLabel };
    }),
    verifyGeneration,
    readForShownAccount: Effect.fn("OAuthVault.readForShownAccount")(function* <A, E, R>(
      orgId: AvalonOrgId,
      connectionId: string,
      expected: ShownAccount,
      read: Effect.Effect<A, E, R>,
    ) {
      yield* verifyGeneration(orgId, connectionId, expected.signInGen, expected.accountLabel);
      const value = yield* read;
      yield* verifyGeneration(orgId, connectionId, expected.signInGen, expected.accountLabel);
      return value;
    }),
    revoke: Effect.fn("OAuthVault.revoke")(function* (orgId, connectionId) {
      // Committed on its own before the credential goes: a failed removal must never undo it.
      const bumped = yield* sql`UPDATE avalon_connections SET sign_in_gen = sign_in_gen + 1
          WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND removed_at IS NULL
          RETURNING 1`.pipe(Effect.mapError(() => unavailable));
      if (bumped.length === 0) return yield* notConnected;
      yield* connectionSecrets.remove(connectionId);
    }),
  };
  return gate;
});
