// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and random bytes, as invites.
import * as NodeCrypto from "node:crypto";
import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  AvalonChatError,
  AvalonInviteId,
  AvalonMessageId,
  avalonRecoveryUsedOwnerNotice,
  AvalonPersonId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonRecoveryCodeMade,
  type AvalonRecoveryCodeState,
  type AvalonRecoveryRedeemResult,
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
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { iso } from "../dayText.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { isOwnerHimself, ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";

// Crockford base32: no I, L, O or U, so a code read aloud or retyped has one spelling.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 28; // 140 bits, shown as seven groups of four.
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
    /** Replaces any code the caller had; the answer is the only place the code is ever said. */
    readonly make: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonRecoveryCodeMade, Failure>;
    readonly remove: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<{ removed: boolean }, Failure>;
    /** With no session: spends a live code for the person's usual one-time sign-in credential. */
    readonly redeem: (typed: string) => Effect.Effect<RecoveryRedeemOutcome, Failure>;
  }
>()("t3/avalon/auth/recoveryCodes/AvalonRecoveryCodes") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* AvalonIdentity;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const refresh = yield* AvalonRefreshObserver;
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const chats = yield* Effect.serviceOption(AvalonChatService);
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

  const makeCode = Effect.fn("AvalonRecoveryCodes.make")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId) {
      const code = newCode();
      const madeAt = yield* sql.withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion or removal that lands first leaves nothing to make.
          const personId = yield* caller(session, orgId);
          const now = (yield* DateTime.now).epochMilliseconds;
          yield* sql`INSERT INTO avalon_recovery_codes (org_id, person_id, code_hash, made_at)
            VALUES (${orgId}, ${personId}, ${hashOf(code)}, ${now})
            ON CONFLICT (org_id, person_id) DO UPDATE SET code_hash = excluded.code_hash,
              made_at = excluded.made_at, used_at = NULL`;
          return now;
        }),
      );
      return { code: grouped(code), madeAt: iso(madeAt) };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.make")),
  );

  const remove = Effect.fn("AvalonRecoveryCodes.remove")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId) {
      const personId = yield* caller(session, orgId);
      const gone = yield* sql`DELETE FROM avalon_recovery_codes
        WHERE org_id = ${orgId} AND person_id = ${personId} RETURNING person_id`;
      return { removed: gone.length > 0 };
    },
    Effect.mapError(fail("AvalonRecoveryCodes.remove")),
  );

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
    const inviteId = AvalonInviteId.make(NodeCrypto.randomUUID());
    // An owner-made link for this person: `AvalonPeople.accept` signs them in as themself.
    yield* sql`INSERT INTO avalon_people_invites (invite_id, org_id, person_id, display_name, handle,
        secret_hash, created_at, expires_at)
      VALUES (${inviteId}, ${orgId}, ${person.personId}, ${person.displayName}, ${person.handle},
        ${NodeCrypto.createHash("sha256").update(secret).digest("hex")}, ${now},
        ${now + SIGN_IN_TTL_MINUTES * 60_000})`;
    return { signIn: "invite", credential: `${orgId}.${inviteId}.${secret}` } as const;
  });

  /**
   * Told to every owner-level person still in the company where a new device of theirs is told:
   * their own chat with the Team agent. With no Team agent, or none they reach, the lead's owner
   * chat, which only the owner reads.
   */
  const alert = Effect.fn("AvalonRecoveryCodes.alert")(function* (
    orgId: AvalonOrgId,
    displayName: string,
    now: number,
  ) {
    const said = NodeCrypto.randomUUID();
    const say = Effect.fn("AvalonRecoveryCodes.say")(function* (
      chatId: AvalonChatId,
      to: string,
      audience: "chat" | "owner",
    ) {
      const message = yield* repo.insertMessage({
        orgId,
        chatId,
        audience,
        messageId: AvalonMessageId.make(`recovery-used:${said}:${to}`),
        author: { _tag: "system" },
        kind: "text",
        body: avalonRecoveryUsedOwnerNotice(displayName),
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
      yield* hub.publish({ type: "message.posted", orgId, message });
    });
    const withSql = Effect.provideService(SqlClient.SqlClient, sql);
    const team = Option.isSome(chats) ? yield* LeadAccess.teamAgent(orgId).pipe(withSql) : null;
    let told = 0;
    if (Option.isSome(chats) && team !== null) {
      const people = yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
        FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
          AND (p.person_id = ${identity.owner.personId}
            OR ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))})
        ORDER BY p.person_id`;
      for (const { personId } of people) {
        // As `AvalonPeople.accept`: someone kept from the Team agent is not told there.
        if (!(yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(team)).pipe(withSql)))
          continue;
        const { chatId } = yield* chats.value.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: team },
        );
        yield* say(chatId, personId, "chat");
        told++;
      }
    }
    if (told > 0) return;
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead !== undefined) yield* say(lead.ownerChatId, "owner", "owner");
  });

  const redeem = Effect.fn("AvalonRecoveryCodes.redeem")(
    function* (typed: string) {
      const orgId = identity.owner.orgId;
      const code = normaliseRecoveryCode(typed);
      if (code === null) return refused;
      const hash = hashOf(code);
      // Found by hash alone; a used code, a lowered or removed person read as no code.
      const live = sql`r.code_hash = ${hash} AND r.org_id = ${orgId} AND r.used_at IS NULL
        AND EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = r.org_id
          AND p.person_id = r.person_id AND p.removed_at IS NULL)
        AND (r.person_id = ${identity.owner.personId}
          OR ${sql.literal(ownerLevelSql("r.org_id", "r.person_id"))})`;
      // Read only: a wrong guess never takes the write lock or leaves a trace.
      const [hit] = yield* sql`SELECT 1 FROM avalon_recovery_codes r WHERE ${live}`;
      if (hit === undefined) return refused;
      const redeemed = sql.withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          // Spent here, so of two redeems of one code exactly one gets a row back.
          const spent = yield* sql<{ personId: AvalonPersonId }>`UPDATE avalon_recovery_codes AS r
            SET used_at = ${now} WHERE ${live} RETURNING person_id AS "personId"`;
          if (spent.length === 0) return refused;
          // The hash is unique; more than one row would be a broken table, so nothing is spent.
          if (spent.length > 1) return yield* unavailable;
          const [person] = yield* sql<{ displayName: string; handle: string }>`SELECT
              display_name AS "displayName", handle FROM avalon_people
            WHERE org_id = ${orgId} AND person_id = ${spent[0]!.personId}`;
          if (person === undefined) return yield* missing;
          const result = yield* signInFor(orgId, { personId: spent[0]!.personId, ...person }, now);
          yield* alert(orgId, person.displayName, now);
          yield* refresh.touch(orgId, "people");
          return { _tag: "signIn", result } as const;
        }),
      );
      return yield* Option.isSome(auth) ? auth.value.withConnectTrustLock(redeemed) : redeemed;
    },
    Effect.mapError(fail("AvalonRecoveryCodes.redeem")),
  );

  return AvalonRecoveryCodes.of({ state, make: makeCode, remove, redeem });
});
