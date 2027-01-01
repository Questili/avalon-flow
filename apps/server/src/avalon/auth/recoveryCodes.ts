// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and random bytes, as invites.
import * as NodeCrypto from "node:crypto";
import { AuthAccessWriteScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonChatError, AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_UNSEEN_MINUTES,
  AvalonInviteId,
  type AvalonRecoveryCodeMade,
  type AvalonRecoveryCodeState,
  type AvalonRecoveryRedeemResult,
} from "@t3tools/contracts/avalonPeople";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { tell } from "../bell/bell.ts";
import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { toPersistenceSqlError, type PersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { iso } from "../dayText.ts";
import { isOwnerHimself, ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";

// Crockford base32: no I, L, O or U, so a code read aloud or retyped has one spelling.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 28; // 140 bits, shown as seven groups of four.
/** How long the one-time credential a redeem hands out lasts; the client spends it at once. */
const SIGN_IN_MS = 10 * 60_000;
const UNSEEN_MS = AVALON_UNSEEN_MINUTES * 60_000;

const newCode = () => {
  const bytes = NodeCrypto.randomBytes(18);
  let code = "";
  for (let i = 0; i < CODE_CHARS; i++) {
    const bit = i * 5;
    const pair = (bytes[bit >> 3]! << 8) | (bytes[(bit >> 3) + 1] ?? 0);
    code += ALPHABET[(pair >> (11 - (bit & 7))) & 31];
  }
  return code;
};
const grouped = (code: string) => code.match(/.{4}/g)!.join("-");
/** One spelling for what a person types: case, spaces, dashes and look-alikes don't matter. */
const normaliseRecoveryCode = (typed: string) => {
  const code = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return code.length === CODE_CHARS && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
};
/**
 * Codes made with `untilSeen` whose client hasn't said they arrived, one per person. In memory: a
 * restart drops them, and the code each was to replace still works.
 */
interface Unseen {
  readonly sessionId: string;
  readonly hash: string;
  readonly madeAt: number;
}
const unseenCodes = new WeakMap<SqlClient.SqlClient, Map<string, Unseen>>();
/**
 * Redeems whose answer may be asked for again, by the code's hash, for as long as the sign-in they
 * handed out lasts. In memory: after a restart a repeat is refused, as any used code.
 */
interface Answered {
  /** The hash of what the asking device made up (`attempt`); only it gets the answer again. */
  readonly attempt: Buffer;
  readonly result: AvalonRecoveryRedeemResult;
  readonly until: number;
}
const answeredRedeems = new WeakMap<SqlClient.SqlClient, Map<string, Answered>>();
const hashOf = (code: string) => NodeCrypto.createHash("sha256").update(code).digest("hex");

type Failure = AvalonChatError | PersistenceSqlError;
const isAvalonError = Schema.is(AvalonChatError);
const missing = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const denied = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can make a recovery code.",
});
const ownerSession = new AvalonChatError({
  reason: "not_allowed",
  message: "This session cannot manage devices as the owner.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

/** What a redeem says. Every refusal is the same and writes nothing, so none names a person. */
export type RecoveryRedeemOutcome =
  | { readonly _tag: "signIn"; readonly result: AvalonRecoveryRedeemResult }
  | { readonly _tag: "refused" };
const refused = { _tag: "refused" } as const;

export class AvalonRecoveryCodes extends Context.Service<
  AvalonRecoveryCodes,
  {
    readonly state: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonRecoveryCodeState, Failure>;
    /**
     * Replaces any code the caller had; the answer is the only place the code is ever said. With
     * `untilSeen` the old one stands until `received`.
     */
    readonly make: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
      untilSeen?: true,
    ) => Effect.Effect<AvalonRecoveryCodeMade, Failure>;
    /** The code made at `madeAt` reached the session that asked: it takes the old one's place. */
    readonly received: (
      session: AuthenticatedSession,
      input: { readonly orgId: AvalonOrgId; readonly madeAt: string },
    ) => Effect.Effect<{ works: boolean }, Failure>;
    readonly remove: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<{ removed: boolean }, Failure>;
    /**
     * With no session: spends a live code for the person's usual one-time sign-in credential. The
     * device that spent it may ask again with the same `attempt` until a device has signed in.
     */
    readonly redeem: (
      typed: string,
      attempt?: string,
    ) => Effect.Effect<RecoveryRedeemOutcome, Failure>;
  }
>()("t3/avalon/auth/recoveryCodes/AvalonRecoveryCodes") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* AvalonIdentity;
  const refresh = yield* AvalonRefreshObserver;
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const fail = (operation: string) => (e: unknown) =>
    isAvalonError(e) ? e : toPersistenceSqlError(operation)(e);

  /** The caller, owner-level now; the owner from a session that may manage access, as devices. */
  const caller = Effect.fn("AvalonRecoveryCodes.caller")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const me = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (me === undefined) return yield* denied;
    const level = yield* ownerLevel(orgId, me.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (!level) return yield* denied;
    if (
      isOwnerHimself(identity.owner, me.personId) &&
      !session.scopes.includes(AuthAccessWriteScope)
    )
      return yield* ownerSession;
    return me.personId;
  });

  const state = Effect.fn("AvalonRecoveryCodes.state")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId) {
      const personId = yield* caller(session, orgId);
      const [row] = yield* sql<{ madeAt: number; usedAt: number | null }>`SELECT
          made_at AS "madeAt", used_at AS "usedAt" FROM avalon_recovery_codes
        WHERE org_id = ${orgId} AND person_id = ${personId}`;
      return {
        code:
          row === undefined
            ? null
            : { madeAt: iso(row.madeAt), usedAt: row.usedAt === null ? null : iso(row.usedAt) },
      };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.state")),
  );

  const unseen = unseenCodes.get(sql) ?? new Map<string, Unseen>();
  unseenCodes.set(sql, unseen);
  const unseenKey = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
    JSON.stringify([orgId, personId]);

  const store = (orgId: AvalonOrgId, personId: AvalonPersonId, hash: string, madeAt: number) =>
    sql`INSERT INTO avalon_recovery_codes (org_id, person_id, code_hash, made_at)
      VALUES (${orgId}, ${personId}, ${hash}, ${madeAt})
      ON CONFLICT (org_id, person_id) DO UPDATE SET code_hash = excluded.code_hash,
        made_at = excluded.made_at, used_at = NULL`;

  const makeCode = Effect.fn("AvalonRecoveryCodes.make")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId, untilSeen?: true) {
      const code = newCode();
      const madeAt = yield* sql.withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion or removal that lands first leaves nothing to make.
          const personId = yield* caller(session, orgId);
          const now = (yield* DateTime.now).epochMilliseconds;
          const key = unseenKey(orgId, personId);
          if (untilSeen === true)
            unseen.set(key, { sessionId: session.sessionId, hash: hashOf(code), madeAt: now });
          else {
            unseen.delete(key);
            yield* store(orgId, personId, hashOf(code), now);
          }
          return now;
        }),
      );
      return {
        code: grouped(code),
        madeAt: iso(madeAt),
        ...(untilSeen === true ? { unseenUntil: iso(madeAt + UNSEEN_MS) } : {}),
      };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.make")),
  );

  const received = Effect.fn("AvalonRecoveryCodes.received")(
    function* (
      session: AuthenticatedSession,
      { orgId, madeAt }: { readonly orgId: AvalonOrgId; readonly madeAt: string },
    ) {
      const { works, key } = yield* sql.withTransaction(
        Effect.gen(function* () {
          const personId = yield* caller(session, orgId);
          const key = unseenKey(orgId, personId);
          const now = (yield* DateTime.now).epochMilliseconds;
          const waiting = unseen.get(key);
          if (
            waiting !== undefined &&
            waiting.sessionId === session.sessionId &&
            iso(waiting.madeAt) === madeAt &&
            now < waiting.madeAt + UNSEEN_MS
          ) {
            yield* store(orgId, personId, waiting.hash, waiting.madeAt);
            return { works: true, key };
          }
          // Said twice, as when the first answer was lost: the code is already the person's.
          const kept = yield* sql`SELECT 1 FROM avalon_recovery_codes
            WHERE org_id = ${orgId} AND person_id = ${personId}
              AND made_at = ${Date.parse(madeAt)} AND used_at IS NULL`;
          return { works: kept.length > 0, key: null };
        }),
      );
      // Gone once stored, so a code deleted since, as when its person is lowered, stays deleted.
      if (key !== null) unseen.delete(key);
      return { works };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.received")),
  );

  const remove = Effect.fn("AvalonRecoveryCodes.remove")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId) {
      const personId = yield* caller(session, orgId);
      unseen.delete(unseenKey(orgId, personId));
      const gone = yield* sql`DELETE FROM avalon_recovery_codes
        WHERE org_id = ${orgId} AND person_id = ${personId} RETURNING person_id`;
      return { removed: gone.length > 0 };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.remove")),
  );

  const ownerSignIn = Effect.fn("AvalonRecoveryCodes.ownerSignIn")(function* (
    lastsMs: number,
    proofKeyThumbprint: string | null,
  ) {
    if (Option.isNone(auth)) return yield* unavailable;
    const link = yield* auth.value
      .createPairingLink({
        scopes: AuthStandardClientScopes,
        subject: "one-time-token",
        label: "Recovery code",
        ttl: Duration.millis(lastsMs),
        ...(proofKeyThumbprint === null ? {} : { proofKeyThumbprint }),
      })
      .pipe(Effect.mapError(() => unavailable));
    return { signIn: "pair", credential: link.credential } as const;
  });

  /** The person's usual one-time credential: the owner's pairing link, a teammate's join link. */
  const signInFor = Effect.fn("AvalonRecoveryCodes.signInFor")(function* (
    orgId: AvalonOrgId,
    person: {
      readonly personId: AvalonPersonId;
      readonly displayName: string;
      readonly handle: string;
    },
    now: number,
  ) {
    if (isOwnerHimself(identity.owner, person.personId))
      return yield* ownerSignIn(SIGN_IN_MS, null);
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    const inviteId = AvalonInviteId.make(NodeCrypto.randomUUID());
    // An owner-made link for this person: `AvalonPeople.accept` signs them in as themself.
    yield* sql`INSERT INTO avalon_people_invites (invite_id, org_id, person_id, display_name, handle,
        secret_hash, created_at, expires_at)
      VALUES (${inviteId}, ${orgId}, ${person.personId}, ${person.displayName}, ${person.handle},
        ${NodeCrypto.createHash("sha256").update(secret).digest("hex")}, ${now},
        ${now + SIGN_IN_MS})`;
    return { signIn: "invite", credential: `${orgId}.${inviteId}.${secret}` } as const;
  });

  /** Told to every owner-level person still in the company, at once whatever the hour. */
  const alert = Effect.fn("AvalonRecoveryCodes.alert")(function* (
    orgId: AvalonOrgId,
    displayName: string,
  ) {
    const id = `recovery-used:${NodeCrypto.randomUUID()}`;
    const people = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
      FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
        AND (p.person_id = ${identity.owner.personId}
          OR ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))})
      ORDER BY p.person_id`;
    for (const { personId } of people)
      yield* tell({
        orgId,
        personId,
        news: [
          {
            id,
            title: "Recovery code used",
            line: `${displayName} signed in on a new device. If that's unexpected, remove it in Settings → Team.`,
            to: { _tag: "settings" },
            loud: "urgent",
          },
        ],
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  });

  const answered = answeredRedeems.get(sql) ?? new Map<string, Answered>();
  answeredRedeems.set(sql, answered);
  const answeredTo = (hash: string, attempt: Buffer | null) => {
    const held = answered.get(hash);
    return held !== undefined &&
      attempt !== null &&
      NodeCrypto.timingSafeEqual(held.attempt, attempt)
      ? held
      : null;
  };

  /**
   * The sign-in a used code already gave this device, when its answer was lost: the same one while
   * it is unspent. Null once it was cancelled or ran out, or a device has connected with it.
   */
  const unfinished = Effect.fn("AvalonRecoveryCodes.unfinished")(function* (
    held: Answered,
    now: number,
  ) {
    if (now >= held.until) return null;
    if (held.result.signIn === "invite") {
      const [, inviteId] = held.result.credential.split(".");
      const open = yield* sql`SELECT 1 FROM avalon_people_invites WHERE invite_id = ${inviteId}
        AND consumed_at IS NULL AND revoked_at IS NULL`;
      return open.length > 0 ? held.result : null;
    }
    const [link] = yield* sql<{
      spent: number;
      sessionId: string | null;
      proofKey: string | null;
    }>`SELECT l.consumed_at IS NOT NULL AS spent, s.session_id AS "sessionId",
        k.proof_key_thumbprint AS "proofKey"
      FROM auth_pairing_links l
        LEFT JOIN avalon_auth_paired_sessions p ON p.pairing_link_id = l.id
        LEFT JOIN auth_sessions s ON s.session_id = p.session_id
          AND s.revoked_at IS NULL AND s.last_connected_at IS NULL
        LEFT JOIN avalon_auth_session_keys k ON k.session_id = s.session_id
      WHERE l.credential = ${held.result.credential} AND l.revoked_at IS NULL`;
    if (link === undefined) return null;
    if (link.spent === 0) return held.result;
    if (link.sessionId === null) return null;
    // Spent, but the device never heard back. Its session ends here, so a code still signs in one
    // device; only the row, since a revoke would keep the device's own key out.
    yield* sql`UPDATE auth_sessions SET revoked_at = ${DateTime.formatIso(DateTime.makeUnsafe(now))}
      WHERE session_id = ${link.sessionId}`;
    // A phone's goes to the key that spent the first: on a plain http network others saw the code
    // and the attempt go by, and its session was never any use to them.
    return yield* ownerSignIn(held.until - now, link.proofKey);
  });

  const redeem = Effect.fn("AvalonRecoveryCodes.redeem")(
    function* (typed: string, attempt?: string) {
      const orgId = identity.owner.orgId;
      const code = normaliseRecoveryCode(typed);
      if (code === null) return refused;
      const hash = hashOf(code);
      const asker =
        attempt === undefined ? null : NodeCrypto.createHash("sha256").update(attempt).digest();
      // Found by hash alone; a lowered or removed person reads as no code.
      const theirs = sql`r.code_hash = ${hash} AND r.org_id = ${orgId}
        AND EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = r.org_id
          AND p.person_id = r.person_id AND p.removed_at IS NULL)
        AND (r.person_id = ${identity.owner.personId}
          OR ${sql.literal(ownerLevelSql("r.org_id", "r.person_id"))})`;
      // Read only: a wrong guess or a used code never takes the write lock or leaves a trace.
      const [hit] = yield* sql`SELECT 1 FROM avalon_recovery_codes r
        WHERE ${theirs} AND r.used_at IS NULL`;
      if (hit === undefined && answeredTo(hash, asker) === null) return refused;
      const redeemed = sql.withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          // Spent here, so of two redeems of one code exactly one gets a row back.
          const spent = yield* sql<{ personId: AvalonPersonId }>`UPDATE avalon_recovery_codes AS r
            SET used_at = ${now} WHERE ${theirs} AND r.used_at IS NULL
            RETURNING person_id AS "personId"`;
          if (spent.length === 0) {
            const held = answeredTo(hash, asker);
            // A code replaced or removed since, or a person lowered, has no row left to ask for.
            const still = yield* sql`SELECT 1 FROM avalon_recovery_codes r WHERE ${theirs}`;
            if (held === null || still.length === 0) return null;
            const result = yield* unfinished(held, now);
            if (result === null) return null;
            if (result !== held.result) yield* refresh.touch(orgId, "people");
            return { ...held, result };
          }
          // The hash is unique; more than one row would be a broken table, so nothing is spent.
          if (spent.length > 1) return yield* unavailable;
          const [person] = yield* sql<{ displayName: string; handle: string }>`SELECT
              display_name AS "displayName", handle FROM avalon_people
            WHERE org_id = ${orgId} AND person_id = ${spent[0]!.personId}`;
          if (person === undefined) return yield* missing;
          const result = yield* signInFor(orgId, { personId: spent[0]!.personId, ...person }, now);
          yield* alert(orgId, person.displayName);
          yield* refresh.touch(orgId, "people");
          return { attempt: asker, result, until: now + SIGN_IN_MS };
        }),
      );
      const kept = redeemed.pipe(
        Effect.tap((given) =>
          Effect.gen(function* () {
            const now = (yield* DateTime.now).epochMilliseconds;
            for (const [key, one] of answered) if (one.until <= now) answered.delete(key);
            if (given === null || given.attempt === null) return;
            answered.set(hash, { ...given, attempt: given.attempt });
          }),
        ),
        // The connection may drop between spending the code and keeping its answer.
        Effect.uninterruptible,
      );
      const given = yield* Option.isSome(auth) ? auth.value.withConnectTrustLock(kept) : kept;
      return given === null ? refused : ({ _tag: "signIn", result: given.result } as const);
    },
    Effect.mapError(fail("AvalonRecoveryCodes.redeem")),
  );

  return AvalonRecoveryCodes.of({ state, make: makeCode, received, remove, redeem });
});
