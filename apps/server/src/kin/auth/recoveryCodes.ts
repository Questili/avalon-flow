// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and random bytes, as invites.
import * as NodeCrypto from "node:crypto";
import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  KinChatError,
  KinInviteId,
  KinMessageId,
  kinRecoveryUsedOwnerNotice,
  KinPersonId,
  type KinChatId,
  type KinOrgId,
  type KinRecoveryCodeMade,
  type KinRecoveryCodeState,
  type KinRecoveryRedeemResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { toPersistenceSqlError, type PersistenceSqlError } from "../../persistence/Errors.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { iso } from "../dayText.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import {
  isOwnerHimself,
  mayActAsOwner,
  ownerLevelPeople,
  ownerLevelSql,
} from "../people/KinAccess.ts";

// Crockford base32: no I, L, O or U, so a code read aloud or retyped has one spelling.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 28; // 140 bits, shown as seven groups of four.
export const RECOVERY_FAILURE_LIMIT = 10;
export const RECOVERY_WINDOW_MS = 15 * 60_000;
export const RECOVERY_LOCK_MS = 15 * 60_000;
/** How long the one-time credential a redeem hands out lasts; the client spends it at once. */
const SIGN_IN_TTL_MINUTES = 10;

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
const hashOf = (code: string) => NodeCrypto.createHash("sha256").update(code).digest("hex");

type Failure = KinChatError | PersistenceSqlError;
const isKinError = Schema.is(KinChatError);
const missing = new KinChatError({ reason: "not_found", message: "Avalon Flow record not found." });
const denied = new KinChatError({
  reason: "not_allowed",
  message: "Only the owner or a co-owner can make a recovery code.",
});
const ownerSession = new KinChatError({
  reason: "not_allowed",
  message: "This session cannot manage devices as the owner.",
});
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

/** What a redeem says. Every refusal is the same before a code matched, so none names a person. */
export type RecoveryRedeemOutcome =
  | { readonly _tag: "signIn"; readonly result: KinRecoveryRedeemResult }
  | { readonly _tag: "refused" }
  | { readonly _tag: "locked" };

export class KinRecoveryCodes extends Context.Service<
  KinRecoveryCodes,
  {
    readonly state: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<KinRecoveryCodeState, Failure>;
    /** Replaces any code the caller had; the answer is the only place the code is ever said. */
    readonly make: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<KinRecoveryCodeMade, Failure>;
    readonly remove: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<{ removed: boolean }, Failure>;
    /** With no session: spends a live code for the person's usual one-time sign-in credential. */
    readonly redeem: (typed: string) => Effect.Effect<RecoveryRedeemOutcome, Failure>;
  }
>()("t3/kin/auth/recoveryCodes/KinRecoveryCodes") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const refresh = yield* KinRefreshObserver;
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const chats = yield* Effect.serviceOption(KinChatService);
  const fail = (operation: string) => (e: unknown) =>
    isKinError(e) ? e : toPersistenceSqlError(operation)(e);

  /** The caller, owner-level now; the owner from a session that may manage access, as devices. */
  const caller = Effect.fn("KinRecoveryCodes.caller")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const me = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (me === undefined) return yield* denied;
    const level = yield* mayActAsOwner(orgId, me.personId, identity.owner).pipe(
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

  const state = Effect.fn("KinRecoveryCodes.state")(
    function* (session: AuthenticatedSession, orgId: KinOrgId) {
      const personId = yield* caller(session, orgId);
      const [row] = yield* sql<{ madeAt: number; usedAt: number | null }>`SELECT
          made_at AS "madeAt", used_at AS "usedAt" FROM kin_recovery_codes
        WHERE org_id = ${orgId} AND person_id = ${personId}`;
      return {
        code:
          row === undefined
            ? null
            : { madeAt: iso(row.madeAt), usedAt: row.usedAt === null ? null : iso(row.usedAt) },
      };
    },
    Effect.mapError(fail("KinRecoveryCodes.state")),
  );

  const makeCode = Effect.fn("KinRecoveryCodes.make")(
    function* (session: AuthenticatedSession, orgId: KinOrgId) {
      const code = newCode();
      const madeAt = yield* sql.withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion or removal that lands first leaves nothing to make.
          const personId = yield* caller(session, orgId);
          const now = (yield* DateTime.now).epochMilliseconds;
          yield* sql`INSERT INTO kin_recovery_codes (org_id, person_id, code_hash, made_at)
            VALUES (${orgId}, ${personId}, ${hashOf(code)}, ${now})
            ON CONFLICT (org_id, person_id) DO UPDATE SET code_hash = excluded.code_hash,
              made_at = excluded.made_at, used_at = NULL`;
          return now;
        }),
      );
      return { code: grouped(code), madeAt: iso(madeAt) };
    },
    Effect.mapError(fail("KinRecoveryCodes.make")),
  );

  const remove = Effect.fn("KinRecoveryCodes.remove")(
    function* (session: AuthenticatedSession, orgId: KinOrgId) {
      const personId = yield* caller(session, orgId);
      const gone = yield* sql`DELETE FROM kin_recovery_codes
        WHERE org_id = ${orgId} AND person_id = ${personId} RETURNING person_id`;
      return { removed: gone.length > 0 };
    },
    Effect.mapError(fail("KinRecoveryCodes.remove")),
  );

  /** Counts one failed redeem host-wide; the limit-th in a window locks redeeming for a while. */
  const countFailure = Effect.fn("KinRecoveryCodes.countFailure")(function* (
    orgId: KinOrgId,
    now: number,
    limit: { readonly windowStart: number; readonly failures: number } | undefined,
  ) {
    const fresh = limit === undefined || now - limit.windowStart >= RECOVERY_WINDOW_MS;
    const failures = fresh ? 1 : limit.failures + 1;
    const locked = failures >= RECOVERY_FAILURE_LIMIT;
    const windowStart = fresh || locked ? now : limit.windowStart;
    yield* sql`INSERT INTO kin_recovery_limit (org_id, window_start, failures, locked_until)
      VALUES (${orgId}, ${windowStart}, ${locked ? 0 : failures}, ${locked ? now + RECOVERY_LOCK_MS : 0})
      ON CONFLICT (org_id) DO UPDATE SET window_start = excluded.window_start,
        failures = excluded.failures, locked_until = excluded.locked_until`;
  });

  /** The person's usual one-time credential: the owner's pairing link, a teammate's join link. */
  const signInFor = Effect.fn("KinRecoveryCodes.signInFor")(function* (
    orgId: KinOrgId,
    person: {
      readonly personId: KinPersonId;
      readonly displayName: string;
      readonly handle: string;
    },
    now: number,
  ) {
    if (isOwnerHimself(identity.owner, person.personId)) {
      if (Option.isNone(auth)) return yield* unavailable;
      const link = yield* auth.value
        .createPairingLink({
          scopes: AuthStandardClientScopes,
          subject: "one-time-token",
          label: "Recovery code",
          ttl: Duration.minutes(SIGN_IN_TTL_MINUTES),
        })
        .pipe(Effect.mapError(() => unavailable));
      return { signIn: "pair", credential: link.credential } as const;
    }
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    const inviteId = KinInviteId.make(NodeCrypto.randomUUID());
    // An owner-made link for this person: `KinPeople.accept` signs them in as themself.
    yield* sql`INSERT INTO kin_people_invites (invite_id, org_id, person_id, display_name, handle,
        secret_hash, created_at, expires_at)
      VALUES (${inviteId}, ${orgId}, ${person.personId}, ${person.displayName}, ${person.handle},
        ${NodeCrypto.createHash("sha256").update(secret).digest("hex")}, ${now},
        ${now + SIGN_IN_TTL_MINUTES * 60_000})`;
    return { signIn: "invite", credential: `${orgId}.${inviteId}.${secret}` } as const;
  });

  /**
   * Told to every owner-level person where a new device of theirs is told: their own chat with the
   * Team agent. With no Team agent, the lead's owner chat, where the host's own alerts go.
   */
  const alert = Effect.fn("KinRecoveryCodes.alert")(function* (
    orgId: KinOrgId,
    displayName: string,
    now: number,
  ) {
    const said = NodeCrypto.randomUUID();
    const say = Effect.fn("KinRecoveryCodes.say")(function* (chatId: KinChatId, to: string) {
      const message = yield* repo.insertMessage({
        orgId,
        chatId,
        audience: "chat",
        messageId: KinMessageId.make(`recovery-used:${said}:${to}`),
        author: { _tag: "system" },
        kind: "text",
        body: kinRecoveryUsedOwnerNotice(displayName),
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: iso(now),
        editedAt: null,
      });
      yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId, message }));
    });
    const withSql = Effect.provideService(SqlClient.SqlClient, sql);
    const team = Option.isSome(chats) ? yield* LeadAccess.teamAgent(orgId).pipe(withSql) : null;
    if (Option.isSome(chats) && team !== null) {
      const people = new Set<string>([
        identity.owner.personId,
        ...(yield* ownerLevelPeople(orgId).pipe(withSql)),
      ]);
      for (const personId of [...people].toSorted()) {
        const { chatId } = yield* chats.value.createDirect(
          { _tag: "person", orgId, personId: KinPersonId.make(personId) },
          { orgId, agentId: team },
        );
        yield* say(chatId, personId);
      }
      return;
    }
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead !== undefined) yield* say(lead.ownerChatId, "owner");
  });

  const redeem = Effect.fn("KinRecoveryCodes.redeem")(
    function* (typed: string) {
      const orgId = identity.owner.orgId;
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          const [limit] = yield* sql<{
            windowStart: number;
            failures: number;
            lockedUntil: number;
          }>`SELECT window_start AS "windowStart", failures, locked_until AS "lockedUntil"
            FROM kin_recovery_limit WHERE org_id = ${orgId}`;
          if (limit !== undefined && limit.lockedUntil > now) return { _tag: "locked" } as const;
          const code = normaliseRecoveryCode(typed);
          // Found by hash alone; a used code, a lowered or removed person read as no code.
          const [row] =
            code === null
              ? []
              : yield* sql<{ personId: KinPersonId; displayName: string; handle: string }>`SELECT
                  r.person_id AS "personId", p.display_name AS "displayName", p.handle
                FROM kin_recovery_codes r
                JOIN kin_people p ON p.org_id = r.org_id AND p.person_id = r.person_id
                WHERE r.code_hash = ${hashOf(code)} AND r.org_id = ${orgId}
                  AND r.used_at IS NULL AND p.removed_at IS NULL
                  AND (r.person_id = ${identity.owner.personId}
                    OR ${sql.literal(ownerLevelSql("r.org_id", "r.person_id"))})`;
          if (row === undefined) {
            yield* countFailure(orgId, now, limit);
            return { _tag: "refused" } as const;
          }
          yield* sql`UPDATE kin_recovery_codes SET used_at = ${now}
            WHERE org_id = ${orgId} AND person_id = ${row.personId} AND used_at IS NULL`;
          const result = yield* signInFor(orgId, row, now);
          yield* alert(orgId, row.displayName, now);
          yield* refresh.touch(orgId, "people");
          return { _tag: "signIn", result } as const;
        }),
      );
    },
    Effect.mapError(fail("KinRecoveryCodes.redeem")),
  );

  return KinRecoveryCodes.of({ state, make: makeCode, remove, redeem });
});
