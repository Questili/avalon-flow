import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonPushError,
  type AvalonApsEnvironment,
  type AvalonPushPlatform,
  type AvalonPushRegisterDeviceInput,
  type AvalonPushToken,
  type AvalonPushUnregisterDeviceInput,
} from "@t3tools/contracts/avalonPush";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { shortHash } from "../shortHash.ts";

import { type AuthenticatedSession, CLOUD_CONNECT_SUBJECT } from "../../auth/EnvironmentAuth.ts";
import { revokedBySession } from "../auth/ProofKeySessions.ts";
import { AVALON_MEMBER_SESSION_TTL } from "../auth/sessionHooks.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";

export type AvalonPushCaller = {
  readonly session: AuthenticatedSession;
  readonly people: ReadonlyArray<PersonIdentity>;
};

export type AvalonPushDevice = {
  readonly orgId: AvalonOrgId;
  readonly token: AvalonPushToken;
  readonly personId: AvalonPersonId;
  readonly platform: AvalonPushPlatform;
  readonly apsEnvironment: AvalonApsEnvironment;
  readonly sessionId: AuthSessionId;
  /** An Android build that made the quiet channel (`AvalonPushRegisterDeviceInput.quietChannel`). */
  readonly quietChannel: boolean;
  /** A build that matches notifications by topic (`AvalonPushRegisterDeviceInput.withdraws`). */
  readonly withdraws: boolean;
};

/** What logs and clients see instead of a token: 12 hex characters of its SHA-256. */
export const avalonPushDeviceId = (token: string) => shortHash(token, 12);

const isAvalonPushError = Schema.is(AvalonPushError);
const fail = (reason: AvalonPushError["reason"], message: string) =>
  Effect.fail(new AvalonPushError({ reason, message }));

export const personIn = (
  caller: AvalonPushCaller,
  orgId: AvalonOrgId,
): Effect.Effect<PersonIdentity, AvalonPushError> => {
  const person = caller.people.find((candidate) => candidate.orgId === orgId);
  return person === undefined
    ? fail("not_member", "Only a person in this org can get its notifications.")
    : Effect.succeed(person);
};

export class AvalonPushDevices extends Context.Service<
  AvalonPushDevices,
  {
    readonly register: (
      caller: AvalonPushCaller,
      input: AvalonPushRegisterDeviceInput,
    ) => Effect.Effect<{ readonly deviceId: string }, AvalonPushError>;
    readonly unregister: (
      caller: AvalonPushCaller,
      input: AvalonPushUnregisterDeviceInput,
    ) => Effect.Effect<{ readonly removed: boolean }, AvalonPushError>;
    /** Devices of these people in the org, after dropping those whose session can't sign in. */
    readonly forPeople: (
      orgId: AvalonOrgId,
      people: ReadonlyArray<AvalonPersonId>,
    ) => Effect.Effect<ReadonlyArray<AvalonPushDevice>, AvalonPushError>;
    /**
     * APNs or FCM said the token is dead. With `invalidSince` (a 410's timestamp), a row registered
     * after it survives, because the phone has since handed it to us again.
     */
    readonly forget: (
      orgId: AvalonOrgId,
      token: AvalonPushToken,
      invalidSince?: number,
    ) => Effect.Effect<void, AvalonPushError>;
    /**
     * Removes devices whose session can no longer sign in: revoked, kept out, expired, or unknown.
     * Returns how many.
     */
    readonly reconcileSessions: () => Effect.Effect<number, AvalonPushError>;
    /**
     * Whether `device`'s token is still its person's and its session, perhaps a newer one it
     * registered under since, can still sign in.
     */
    readonly stillUsable: (device: AvalonPushDevice) => Effect.Effect<boolean>;
  }
>()("t3/avalon/push/AvalonPushDevices") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Callers see a plain refusal; the cause is logged through the persistence error shape.
  const internal = (operation: string) => (cause: unknown) =>
    isAvalonPushError(cause)
      ? Effect.fail(cause)
      : Effect.logWarning(`${operation} failed`, toPersistenceSqlError(operation)(cause)).pipe(
          Effect.andThen(
            Effect.fail(
              new AvalonPushError({ reason: "unavailable", message: `${operation} failed.` }),
            ),
          ),
        );

  // Read from the session tables before every send, so auth needs no Avalon hook. A repaired proof key
  // keeps its pushes; the phone re-registers on connect anyway (mobile spec).
  const revoked = revokedBySession(sql, {
    sessionId: sql`avalon_push_devices.session_id`,
    proofKey: sql`avalon_push_devices.proof_key_thumbprint`,
  });
  // A device hears only while its session could still sign in. An expired session is over:
  // neither `renew` nor `extend` brings it back. T3 Connect is the exception: its hour-long sessions
  // are never renewed, so one counts while its key is a trusted Connect device and the phone
  // registered (it does on every connect) within the 30 unused days that end any other sign-in.
  const unusable = (now: number) => sql`(${revoked} OR NOT EXISTS (SELECT 1 FROM auth_sessions s
    WHERE s.session_id = avalon_push_devices.session_id AND (s.expires_at > ${DateTime.formatIso(DateTime.makeUnsafe(now))}
      OR (s.subject = ${CLOUD_CONNECT_SUBJECT}
        AND avalon_push_devices.updated_at > ${now - Duration.toMillis(AVALON_MEMBER_SESSION_TTL)}
        AND EXISTS (SELECT 1 FROM auth_connect_devices c
        WHERE c.proof_key_thumbprint = avalon_push_devices.proof_key_thumbprint)))))`;
  const reconcileSessions = Effect.fn("AvalonPushDevices.reconcileSessions")(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      // No org filter: sessions are environment-local, so an ended one is ended in every org.
      const removed =
        yield* sql`DELETE FROM avalon_push_devices WHERE ${unusable(now)} RETURNING token`;
      return removed.length;
    },
    Effect.catch(internal("AvalonPushDevices.reconcileSessions")),
  );

  const stillUsable = Effect.fn("AvalonPushDevices.stillUsable")(
    function* (device: AvalonPushDevice) {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* sql`SELECT 1 FROM avalon_push_devices
        WHERE org_id = ${device.orgId} AND token = ${device.token}
          AND person_id = ${device.personId} AND NOT ${unusable(now)}`;
      return rows.length > 0;
    },
    // Unknown is no: a retry that can't be checked isn't sent.
    Effect.catch((cause) =>
      Effect.logWarning(
        "AvalonPushDevices.stillUsable failed",
        toPersistenceSqlError("AvalonPushDevices.stillUsable")(cause),
      ).pipe(Effect.as(false)),
    ),
  );

  const register = Effect.fn("AvalonPushDevices.register")(
    function* (caller: AvalonPushCaller, input: AvalonPushRegisterDeviceInput) {
      const person = yield* personIn(caller, input.orgId);
      const now = yield* Clock.currentTimeMillis;
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          // A phone re-registers on every connect, which also moves the row to its current session.
          // Someone else's token moves only once reconcile would drop it, or the same proof key
          // re-pairs after that session expired (a Connect one can still count).
          const saved = yield* sql`INSERT INTO avalon_push_devices ${sql.insert({
            org_id: input.orgId,
            token: input.token,
            person_id: person.personId,
            platform: input.platform,
            aps_environment: input.apsEnvironment,
            device_label: input.deviceLabel ?? null,
            quiet_channel: input.quietChannel === true ? 1 : 0,
            withdraws: input.withdraws === true ? 1 : 0,
            session_id: caller.session.sessionId,
            proof_key_thumbprint: caller.session.proofKeyThumbprint ?? null,
            created_at: now,
            updated_at: now,
          })}
        ON CONFLICT (org_id, token) DO UPDATE SET
          person_id = excluded.person_id,
          platform = excluded.platform,
          aps_environment = excluded.aps_environment,
          device_label = excluded.device_label,
          quiet_channel = excluded.quiet_channel,
          withdraws = excluded.withdraws,
          session_id = excluded.session_id,
          proof_key_thumbprint = excluded.proof_key_thumbprint,
          created_at = CASE WHEN avalon_push_devices.person_id = excluded.person_id
            THEN avalon_push_devices.created_at ELSE excluded.created_at END,
          updated_at = excluded.updated_at
        WHERE avalon_push_devices.person_id = excluded.person_id OR ${unusable(now)}
          OR (avalon_push_devices.proof_key_thumbprint = excluded.proof_key_thumbprint AND NOT EXISTS (
            SELECT 1 FROM auth_sessions WHERE session_id = avalon_push_devices.session_id
              AND expires_at > ${DateTime.formatIso(DateTime.makeUnsafe(now))}))
        RETURNING token`;
          if (saved.length === 0)
            return yield* fail(
              "registered_to_someone_else",
              "This device is registered to someone else.",
            );
          return { deviceId: avalonPushDeviceId(input.token) };
        }),
      );
    },
    Effect.catch(internal("AvalonPushDevices.register")),
  );

  const unregister = Effect.fn("AvalonPushDevices.unregister")(
    function* (caller: AvalonPushCaller, input: AvalonPushUnregisterDeviceInput) {
      const person = yield* personIn(caller, input.orgId);
      const which =
        input.token === undefined
          ? sql`session_id = ${caller.session.sessionId}`
          : sql`token = ${input.token}`;
      const removed = yield* sql`DELETE FROM avalon_push_devices
        WHERE org_id = ${input.orgId} AND ${which} AND person_id = ${person.personId}
        RETURNING token`;
      return { removed: removed.length > 0 };
    },
    Effect.catch(internal("AvalonPushDevices.unregister")),
  );

  const forPeople = Effect.fn("AvalonPushDevices.forPeople")(
    function* (orgId: AvalonOrgId, people: ReadonlyArray<AvalonPersonId>) {
      if (people.length === 0) return [];
      yield* reconcileSessions();
      const rows = yield* sql<{
        token: AvalonPushToken;
        person_id: AvalonPersonId;
        platform: AvalonPushPlatform;
        aps_environment: AvalonApsEnvironment;
        session_id: AuthSessionId;
        quiet_channel: number;
        withdraws: number;
      }>`SELECT token, person_id, platform, aps_environment, session_id, quiet_channel, withdraws
        FROM avalon_push_devices
        WHERE org_id = ${orgId} AND person_id IN ${sql.in(people)}
        ORDER BY person_id, token`;
      return rows.map((row): AvalonPushDevice => ({
        orgId,
        token: row.token,
        personId: row.person_id,
        platform: row.platform,
        apsEnvironment: row.aps_environment,
        sessionId: row.session_id,
        quietChannel: row.quiet_channel === 1,
        withdraws: row.withdraws === 1,
      }));
    },
    Effect.catch(internal("AvalonPushDevices.forPeople")),
  );

  const forget = Effect.fn("AvalonPushDevices.forget")(
    function* (orgId: AvalonOrgId, token: AvalonPushToken, invalidSince?: number) {
      yield* sql`DELETE FROM avalon_push_devices WHERE org_id = ${orgId} AND token = ${token}
        ${invalidSince === undefined ? sql`` : sql`AND updated_at < ${invalidSince}`}`;
    },
    Effect.catch(internal("AvalonPushDevices.forget")),
  );

  return AvalonPushDevices.of({
    register,
    unregister,
    forPeople,
    forget,
    reconcileSessions,
    stillUsable,
  });
});

export const layer = Layer.effect(AvalonPushDevices, make);
