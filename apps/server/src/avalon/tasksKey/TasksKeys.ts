import { AuthAvalonTasksScope } from "@t3tools/contracts/avalonAuth";
import { AvalonChatError, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AVALON_TASKS_KEY_PATH,
  type AvalonTasksKey,
  type AvalonTasksKeyReach,
  type AvalonTasksKeysIssueInput,
  type AvalonTasksKeysIssueResult,
  type AvalonTasksKeysListInput,
  type AvalonTasksKeysRevokeInput,
} from "@t3tools/contracts/avalonTasksKey";
import { AVALON_UNSEEN_MINUTES } from "@t3tools/contracts/avalonPeople";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { publicAddress } from "../publicAddress.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { workFailure } from "../work/recordRows.ts";
import { isTasksKey, TasksKeyAudience } from "./audience.ts";
import { iso } from "../dayText.ts";

/** The session subject used by keys issued before reach was selectable. */
const AVALON_TASKS_KEY_SUBJECT = STORED_ID.codingAgent;
// The old endpoint refuses the new subject, so rolling back can't widen a tasks key.
const subjectForReach = {
  spaces: "avalon-coding-agent-spaces",
  everything: AVALON_TASKS_KEY_SUBJECT,
} satisfies Record<AvalonTasksKeyReach, string>;
// As with reach, the immutable session subject records the choice. Old hosts refuse this subject.
const answersSubject = STORED_ID.codingAgentCards;
const subjectOf = (reach: AvalonTasksKeyReach, answerCards: boolean) =>
  reach === "everything" && answerCards ? answersSubject : subjectForReach[reach];
const reachOf = (subject: string): AvalonTasksKeyReach =>
  subject === subjectForReach.spaces ? "spaces" : "everything";
const KEY_TTL = Duration.days(30);
const UNSEEN_MS = AVALON_UNSEEN_MINUTES * 60_000;
/** Made with `untilSeen` and never said to have arrived: its end is still the short one. */
const unseen = (sql: SqlClient.SqlClient) => sql`expires_at = created_at + ${UNSEEN_MS}`;
// Last use is a time to show, not an audit log: one write a minute per key is plenty.
const LAST_USE_STEP_MS = 60_000;

/** The person a live key was issued to: the only one its endpoint acts as. */
export interface TasksKeyHolder {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly sessionId: AuthSessionId;
}

export interface LiveTasksKey extends TasksKeyHolder {
  readonly reach: AvalonTasksKeyReach;
  readonly answerCards?: boolean;
}

const missing = new AvalonChatError({ reason: "not_found", message: "No such coding agent key." });
const nobody = new AvalonChatError({
  reason: "not_allowed",
  message: "Sign in to Avalon Flow as yourself to manage your coding agent keys.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

type KeyRow = {
  readonly sessionId: string;
  readonly personId: string;
  readonly label: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly lastUsedAt: number | null;
  readonly reach: AvalonTasksKeyReach;
  readonly answerCards: boolean;
};
const toKey = (row: KeyRow, canRevoke: boolean): AvalonTasksKey => ({
  sessionId: AuthSessionId.make(row.sessionId),
  personId: AvalonPersonId.make(row.personId),
  label: row.label,
  createdAt: iso(row.createdAt),
  expiresAt: iso(row.expiresAt),
  lastUsedAt: row.lastUsedAt === null ? null : iso(row.lastUsedAt),
  canRevoke,
  reach: row.reach,
  answerCards: row.answerCards,
});

/**
 * Live: made on a recorded device (so removing it ends the key), not revoked here or as a T3
 * session, not expired, and its person not removed.
 */
const liveKeyRow = (sql: SqlClient.SqlClient, now: number) =>
  sql`k.revoked_at IS NULL AND k.expires_at > ${now} AND k.made_by_session_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = k.org_id AND p.person_id = k.person_id
      AND p.removed_at IS NULL)`;

export const live = (sql: SqlClient.SqlClient, now: number) =>
  sql`${liveKeyRow(sql, now)}
    AND EXISTS (SELECT 1 FROM auth_sessions a WHERE a.session_id = k.session_id AND a.revoked_at IS NULL)`;

const liveKeys = Effect.fn("AvalonTasksKeys.liveKeys")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Omit<KeyRow, "reach" | "answerCards"> & { subject: string }>`
    SELECT k.session_id AS "sessionId", k.person_id AS "personId", k.label,
      k.created_at AS "createdAt", k.expires_at AS "expiresAt", k.last_used_at AS "lastUsedAt", a.subject
    FROM avalon_tasks_keys k JOIN auth_sessions a ON a.session_id = k.session_id
    WHERE k.org_id = ${orgId} AND k.person_id = ${personId}
      AND a.subject IN (${subjectForReach.spaces}, ${subjectForReach.everything}, ${answersSubject})
      AND a.revoked_at IS NULL AND ${liveKeyRow(sql, now)}
    ORDER BY k.created_at, k.session_id`;
  return rows.map(({ subject, ...row }) => ({
    ...row,
    reach: reachOf(subject),
    answerCards: subject === answersSubject,
  }));
});

/** Who may end a key: its holder, any owner, or a `people` holder for a teammate's. */
const mayRevoke = Effect.fn("AvalonTasksKeys.mayRevoke")(function* (
  orgId: AvalonOrgId,
  by: AvalonPersonId,
  holder: AvalonPersonId,
) {
  return (
    holder === by ||
    (yield* ownerLevel(orgId, by)) ||
    ((yield* holds(orgId, by, "people")) && !(yield* ownerLevel(orgId, holder)))
  );
});

/** The person signed in on this app session, never a key: who a key is made for and by. */
const caller = Effect.fn("AvalonTasksKeys.caller")(function* (
  session: AuthenticatedSession,
  orgId: AvalonOrgId,
) {
  const identity = yield* AvalonIdentity;
  if (orgId !== identity.owner.orgId) return yield* missing;
  if (isTasksKey(session.scopes)) return yield* nobody;
  const person = (yield* identity.resolve(session)).find((one) => one.orgId === orgId);
  if (person === undefined) return yield* nobody;
  return person;
});

/**
 * Makes a key for the caller and no one else, as many as they like. Session and key row commit
 * together; the secret is returned this once and kept nowhere.
 */
export const issue = Effect.fn("AvalonTasksKeys.issue")(function* (
  session: AuthenticatedSession,
  input: AvalonTasksKeysIssueInput,
) {
  const person = yield* caller(session, input.orgId);
  const auth = yield* EnvironmentAuth;
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  const label = input.label ?? "Coding agent";
  const reach = input.reach ?? "spaces";
  const answerCards = reach === "everything" && input.answerCards === true;
  const origin = yield* publicAddress();
  return yield* Effect.gen(function* () {
    // Moves only once this commits: a refusal below announces nothing.
    yield* refresh.touch(person.orgId, "people");
    const now = yield* Clock.currentTimeMillis;
    // A removal may have committed since `caller`: the issuer is read again where the key is made.
    const issuer = yield* sql`SELECT 1 FROM auth_sessions a
      JOIN avalon_people p ON p.org_id = ${person.orgId} AND p.person_id = ${person.personId}
        AND p.removed_at IS NULL
      WHERE a.session_id = ${session.sessionId} AND a.revoked_at IS NULL
        AND a.expires_at > ${iso(now)}`;
    if (issuer.length === 0) return yield* nobody;
    // A key whose answer never reached this device goes as it makes the next one.
    const lost = yield* sql<{ sessionId: string }>`UPDATE avalon_tasks_keys SET revoked_at = ${now}
      WHERE org_id = ${person.orgId} AND made_by_session_id = ${session.sessionId}
        AND revoked_at IS NULL AND ${unseen(sql)} RETURNING session_id AS "sessionId"`;
    if (lost.length > 0)
      yield* sql`UPDATE auth_sessions SET revoked_at = ${iso(now)}
        WHERE revoked_at IS NULL AND session_id IN ${sql.in(lost.map((key) => key.sessionId))}`;
    const issued = yield* auth
      .issueSession({
        ttl: KEY_TTL,
        subject: subjectOf(reach, answerCards),
        scopes: [AuthAvalonTasksScope],
        label,
      })
      .pipe(Effect.mapError(() => unavailable));
    const row: KeyRow = {
      sessionId: issued.sessionId,
      personId: person.personId,
      label,
      createdAt: now,
      expiresAt: issued.expiresAt.epochMilliseconds,
      lastUsedAt: null,
      answerCards,
      reach,
    };
    const unseenUntil = input.untilSeen === true ? now + UNSEEN_MS : null;
    // Made from this app session: removing that device ends the key (see revokeLinkedDevices).
    yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at,
        expires_at, made_by_session_id)
      VALUES (${row.sessionId}, ${person.orgId}, ${row.personId}, ${label}, ${now},
        ${unseenUntil ?? row.expiresAt},
        ${session.sessionId})`;
    const result: AvalonTasksKeysIssueResult = {
      key: toKey(row, true),
      secret: issued.token,
      path: AVALON_TASKS_KEY_PATH,
      ...(origin === undefined ? {} : { origin }),
      ...(unseenUntil === null ? {} : { unseenUntil: iso(unseenUntil) }),
    };
    return result;
  }).pipe(sql.withTransaction, workFailure);
});

/** The device that made this key has it: it stands for its full time. False once it has ended. */
export const received = Effect.fn("AvalonTasksKeys.received")(function* (
  session: AuthenticatedSession,
  input: { readonly orgId: AvalonOrgId; readonly sessionId: AuthSessionId },
) {
  const person = yield* caller(session, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  return yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const [key] = yield* sql<{ waits: number; ends: string }>`SELECT
        k.expires_at = k.created_at + ${UNSEEN_MS} AS waits,
        a.expires_at AS ends
      FROM avalon_tasks_keys k JOIN auth_sessions a ON a.session_id = k.session_id
      WHERE k.org_id = ${input.orgId} AND k.session_id = ${input.sessionId}
        AND k.person_id = ${person.personId} AND k.made_by_session_id = ${session.sessionId}
        AND ${live(sql, now)}`;
    if (key === undefined) return { works: false };
    if (key.waits === 1) {
      yield* sql`UPDATE avalon_tasks_keys SET expires_at = ${Date.parse(key.ends)}
        WHERE org_id = ${input.orgId} AND session_id = ${input.sessionId}`;
      yield* refresh.touch(input.orgId, "people");
    }
    return { works: true };
  }).pipe(sql.withTransaction, workFailure);
});

/** The caller's own live keys; the owner level reads anyone's, and `people` reads teammates'. */
export const list = Effect.fn("AvalonTasksKeys.list")(function* (
  session: AuthenticatedSession,
  input: AvalonTasksKeysListInput,
) {
  const person = yield* caller(session, input.orgId);
  const whose = input.personId ?? person.personId;
  if (
    whose !== person.personId &&
    !(yield* ownerLevel(input.orgId, person.personId)) &&
    !(yield* mayRevoke(input.orgId, person.personId, whose))
  )
    return yield* missing;
  const now = yield* Clock.currentTimeMillis;
  const canRevoke = yield* mayRevoke(input.orgId, person.personId, whose);
  const origin = yield* publicAddress();
  return {
    keys: (yield* liveKeys(input.orgId, whose, now)).map((row) => toKey(row, canRevoke)),
    ...(origin === undefined ? {} : { origin }),
  };
}, workFailure);

/**
 * Ends a key at once, for every connection using it: its holder, the owner for anyone, or a
 * co-owner for a member. Anyone else is told there is no such key.
 */
export const revoke = Effect.fn("AvalonTasksKeys.revoke")(function* (
  session: AuthenticatedSession,
  input: AvalonTasksKeysRevokeInput,
) {
  const person = yield* caller(session, input.orgId);
  const auth = yield* EnvironmentAuth;
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;
  return yield* Effect.gen(function* () {
    const [row] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
      FROM avalon_tasks_keys WHERE org_id = ${input.orgId} AND session_id = ${input.sessionId}
        AND revoked_at IS NULL`;
    if (row === undefined) return yield* missing;
    if (!(yield* mayRevoke(input.orgId, person.personId, AvalonPersonId.make(row.personId))))
      return yield* missing;
    const now = yield* Clock.currentTimeMillis;
    yield* sql`UPDATE avalon_tasks_keys SET revoked_at = ${now}
      WHERE org_id = ${input.orgId} AND session_id = ${input.sessionId} AND revoked_at IS NULL`;
    yield* auth.revokeSession(input.sessionId).pipe(Effect.mapError(() => unavailable));
    yield* refresh.touch(input.orgId, "people");
    return { revoked: true };
  }).pipe(sql.withTransaction, auth.withConnectTrustLock, workFailure);
});

/** In the caller's transaction: who a key still acts as, or none once it is revoked or expired. */
export const holderOf = Effect.fn("AvalonTasksKeys.holderOf")(function* (sessionId: AuthSessionId) {
  const sql = yield* SqlClient.SqlClient;
  const { owner } = yield* AvalonIdentity;
  const now = yield* Clock.currentTimeMillis;
  const [row] = yield* sql<{ personId: string; subject: string }>`
    SELECT k.person_id AS "personId", a.subject
    FROM avalon_tasks_keys k JOIN auth_sessions a ON a.session_id = k.session_id
    WHERE k.org_id = ${owner.orgId} AND k.session_id = ${sessionId}
      AND a.revoked_at IS NULL AND ${liveKeyRow(sql, now)}`;
  if (row === undefined) return Option.none<LiveTasksKey>();
  const reach = reachOf(row.subject);
  const answerCards = row.subject === answersSubject;
  if (subjectOf(reach, answerCards) !== row.subject) return Option.none<LiveTasksKey>();
  return Option.some({
    orgId: owner.orgId,
    personId: AvalonPersonId.make(row.personId),
    sessionId,
    reach,
    answerCards,
  });
});

/**
 * The holder of a coding-agent key presented as a bearer token: a T3 session issued for exactly
 * this, with no other scope, and a live key row. Records the use. Anything else is none.
 */
export const admit = Effect.fn("AvalonTasksKeys.admit")(function* (token: string) {
  if (token === "") return Option.none<LiveTasksKey>();
  const sessions = yield* SessionStore;
  const verified = yield* sessions
    .verify(token)
    .pipe(Effect.provideService(TasksKeyAudience, true), Effect.option);
  if (Option.isNone(verified)) return Option.none<LiveTasksKey>();
  const session = verified.value;
  if (
    session.method !== "bearer-access-token" ||
    session.proofKeyThumbprint !== undefined ||
    session.scopes.length !== 1 ||
    session.scopes[0] !== AuthAvalonTasksScope
  )
    return Option.none<LiveTasksKey>();
  const holder = yield* holderOf(session.sessionId);
  if (
    Option.isNone(holder) ||
    session.subject !== subjectOf(holder.value.reach, holder.value.answerCards === true)
  )
    return Option.none<LiveTasksKey>();
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const refresh = yield* AvalonRefreshObserver;
  // Bookkeeping only: a failed write never refuses a key that was verified and is live.
  yield* sql`UPDATE avalon_tasks_keys SET last_used_at = ${now}
    WHERE org_id = ${holder.value.orgId} AND session_id = ${session.sessionId}
      AND (last_used_at IS NULL OR last_used_at <= ${now - LAST_USE_STEP_MS})
    RETURNING session_id`.pipe(
    Effect.flatMap((used) =>
      used.length === 0 ? Effect.void : refresh.touch(holder.value.orgId, "people"),
    ),
    Effect.catch((error) =>
      Effect.logWarning("Avalon couldn't record a coding agent key's use", error),
    ),
  );
  return holder;
}, workFailure);
