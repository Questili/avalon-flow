import {
  EnvironmentAuthorizationError,
  KIN_HANDOVERS,
  KIN_SCOPED_HANDOVERS,
  KinChatError,
  KinHandoverThing,
  type KinChatId,
  type KinHandover,
  type KinHandoverChangeInput,
  type KinHandoverChangeResult,
  type KinOrgId,
  type KinPersonHandover,
  KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { liveScopes } from "../access/liveScopes.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { Operations } from "../operations/Operations.ts";
import { pruneTaskChatsForLostAccess } from "../work/taskDiscuss.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { isOwnerLevelSql, ownerLevel, ownerLevelSql } from "./KinAccess.ts";

// The one question for the owner's things a teammate may be handed (`KIN_HANDOVERS`): who holds
// one. The owner level holds every one; a removed person none. Money and Clients are stored as the
// Team page's switches (`kin_people.sees_money`, `sees_clients`); the rest in `kin_handovers`.

/** The handovers kept as a `kin_people` switch, by column. */
const SWITCHES = { money: "sees_money", clients: "sees_clients" } as const;
type Switch = keyof typeof SWITCHES;
const isSwitch = (thing: KinHandoverThing): thing is Switch => thing in SWITCHES;
const isThing = Schema.is(KinHandoverThing);
const isKinError = Schema.is(KinChatError);
const quoted = (thing: KinHandoverThing) => `'${thing}'`;
const notFound = new KinChatError({ reason: "not_found", message: "No such teammate." });
const refusal = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const isSqlError = Schema.is(PersistenceSqlError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);

/**
 * SQL over trusted column names, for `sql.literal`: `person` of `org` holds `thing` now. `scope` is
 * a trusted SQL expression for the item (a shared mailbox's connection id); left out, any counts.
 */
export const holdsSql = (org: string, person: string, thing: KinHandoverThing, scope?: string) => {
  // `thing` is checked against the list so no caller's text reaches the SQL.
  if (!isThing(thing)) throw new Error(`not a handover: ${String(thing)}`);
  const held = isSwitch(thing)
    ? `EXISTS (SELECT 1 FROM kin_people hp WHERE hp.org_id = ${org} AND hp.person_id = ${person}
        AND hp.removed_at IS NULL AND hp.${SWITCHES[thing]} = 1)`
    : `EXISTS (SELECT 1 FROM kin_handovers h JOIN kin_people hp ON hp.org_id = h.org_id
        AND hp.person_id = h.person_id AND hp.removed_at IS NULL
        WHERE h.org_id = ${org} AND h.person_id = ${person} AND h.thing = ${quoted(thing)}
        ${scope === undefined ? "" : `AND h.scope = ${scope}`})`;
  return `(${ownerLevelSql(org, person)} OR ${held})`;
};

/** Whether this person holds `thing` (and `scope`, when given) now. */
export const holds = Effect.fn("KinHandovers.holds")(
  function* (orgId: KinOrgId, personId: KinPersonId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ held: number }>`SELECT ${sql.literal(
      holdsSql("o.org_id", "o.person_id", thing, scope === undefined ? undefined : "o.scope"),
    )} AS held FROM (SELECT ${orgId} AS org_id, ${personId} AS person_id, ${scope ?? ""} AS scope) o`;
    return row?.held === 1;
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holds")),
);

/** Who holds `thing` now, owners included: whom a card about it goes to. */
export const holders = Effect.fn("KinHandovers.holders")(
  function* (orgId: KinOrgId, thing: KinHandoverThing, scope?: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
      FROM kin_people p, (SELECT ${scope ?? ""} AS scope) o
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(
        holdsSql("p.org_id", "p.person_id", thing, scope === undefined ? undefined : "o.scope"),
      )}
      ORDER BY p.person_id`;
    return new Set(rows.map((row) => KinPersonId.make(row.personId)));
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.holders")),
);

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

/**
 * What teammates hold, one row per handover, for the Team page: each active member's switches and
 * rows; the owner level is left out (it holds all). One person's when `personId` is given.
 */
export const list = Effect.fn("KinHandovers.list")(
  function* (orgId: KinOrgId, personId?: KinPersonId) {
    const sql = yield* SqlClient.SqlClient;
    const only = personId === undefined ? sql`1 = 1` : sql`p.person_id = ${personId}`;
    const rows = yield* sql<{
      personId: string;
      thing: string;
      scope: string;
      givenBy: string | null;
      givenAt: number | null;
    }>`SELECT p.person_id AS "personId", s.thing, '' AS scope,
        NULL AS "givenBy", NULL AS "givenAt"
      FROM kin_people p
      JOIN (SELECT 'money' AS thing UNION ALL SELECT 'clients') s
        ON (s.thing = 'money' AND p.sees_money = 1) OR (s.thing = 'clients' AND p.sees_clients = 1)
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      UNION ALL
      SELECT h.person_id, h.thing, h.scope, h.given_by, h.given_at
      FROM kin_handovers h JOIN kin_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
      WHERE h.org_id = ${orgId} AND p.removed_at IS NULL AND ${only}
        AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      ORDER BY 1, 2, 3`;
    const order = (thing: string) => KIN_HANDOVERS.indexOf(thing as KinHandoverThing);
    return rows
      .filter((row) => isThing(row.thing))
      .toSorted((a, b) => a.personId.localeCompare(b.personId) || order(a.thing) - order(b.thing))
      .map((row): KinPersonHandover => ({
        personId: KinPersonId.make(row.personId),
        thing: row.thing as KinHandoverThing,
        ...(row.scope === "" ? {} : { scope: row.scope }),
        ...(row.givenBy === null ? {} : { givenBy: KinPersonId.make(row.givenBy) }),
        ...(row.givenAt === null ? {} : { givenAt: iso(row.givenAt) }),
      }));
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.list")),
);

/** What this person holds by hand, for their own screens: none for the owner level, who holds all. */
export const heldBy = Effect.fn("KinHandovers.heldBy")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  return (yield* list(orgId, personId)).map(({ thing, scope }): KinHandover =>
    scope === undefined ? { thing } : { thing, scope },
  );
});

/**
 * Drops every handover row of a person who is removed or made an owner, inside that write, so
 * none comes back with a later link or a step down. Their Money and Clients switches are
 * `KinPeople`'s to keep or reset, as before.
 */
export const forget = Effect.fn("KinHandovers.forget")(
  function* (orgId: KinOrgId, personId: KinPersonId) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM kin_handovers WHERE org_id = ${orgId} AND person_id = ${personId}`;
  },
  Effect.mapError(toPersistenceSqlError("KinHandovers.forget")),
);

/**
 * Writes the Money and Clients switches and what follows them: scopes, task discussions a
 * teammate may no longer read, Work's live view and the Team page. The one writer of those
 * columns for a person with access, whether from a switch or a handover.
 */
export const switchPlaces = Effect.fn("KinHandovers.switchPlaces")(
  function* (
    orgId: KinOrgId,
    personId: KinPersonId,
    places: { readonly clients?: boolean | undefined; readonly money?: boolean | undefined },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const refresh = yield* KinRefreshObserver;
    const records = yield* Effect.serviceOption(KinRecords);
    const flag = (on: boolean | undefined) => (on === undefined ? null : on ? 1 : 0);
    const changed = yield* sql`UPDATE kin_people SET
        sees_clients = COALESCE(${flag(places.clients)}, sees_clients),
        sees_money = COALESCE(${flag(places.money)}, sees_money)
      WHERE org_id = ${orgId} AND person_id = ${personId}
      RETURNING person_id`;
    if (changed.length === 0) return false;
    yield* liveScopes(sql).syncMemberships(orgId);
    if (places.money === false) yield* pruneTaskChatsForLostAccess(orgId, [personId], "all");
    if (Option.isSome(records)) yield* records.value.peopleMoved(orgId, [personId]);
    yield* refresh.touch(orgId, "people");
    // Their own screens read places and handovers from `kin.access.me`, which follows `leads`.
    yield* refresh.touch(orgId, "leads");
    return true;
  },
  Effect.mapError((e) =>
    isKinError(e) ? e : toPersistenceSqlError("KinHandovers.switchPlaces")(e),
  ),
);

/** The signed-in person behind a session, as the giver of a handover by their own tap. */
export const sessionActor = Effect.fn("KinHandovers.sessionActor")(function* (
  session: AuthenticatedSession,
  orgId: KinOrgId,
) {
  const identity = yield* KinIdentity;
  const caller = (yield* identity.resolve(session)).find((one) => one.orgId === orgId);
  if (caller === undefined) return yield* notFound;
  return { orgId, personId: caller.personId, via: "rpc" } satisfies KinHandoverActor;
});

/** Who gives or takes back, and how: their own tap in the app, or on a card. */
export interface KinHandoverActor {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly via: "rpc" | "card";
  readonly chatId?: KinChatId | undefined;
}

type Failure = KinChatError | EnvironmentAuthorizationError | PersistenceSqlError;

export class KinHandovers extends Context.Service<
  KinHandovers,
  {
    /** An owner hands `thing` to a teammate until taken back; giving one held is no change. */
    readonly give: (
      actor: KinHandoverActor,
      input: KinHandoverChangeInput,
    ) => Effect.Effect<KinHandoverChangeResult, Failure>;
    /** An owner takes `thing` back; taking back one not held is no change. */
    readonly takeBack: (
      actor: KinHandoverActor,
      input: KinHandoverChangeInput,
    ) => Effect.Effect<KinHandoverChangeResult, Failure>;
  }
>()("t3/kin/people/KinHandovers") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ops = yield* Operations;
  const context = yield* Effect.context<SqlClient.SqlClient | KinChatRepository | KinChatHub>();
  const records = yield* Effect.serviceOption(KinRecords);
  const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideContext(context), (e) =>
      Option.isSome(records) ? Effect.provideService(e, KinRecords, records.value) : e,
    );

  /** Read inside the write, so a removal or a change of level that lands first counts. */
  const checked = Effect.fnUntraced(function* (
    actor: KinHandoverActor,
    input: KinHandoverChangeInput,
  ) {
    if (actor.orgId !== input.orgId) return yield* notFound;
    if (!(yield* ownerLevel(actor.orgId, actor.personId)))
      return yield* refusal("Only an owner can give or take back what an owner does.");
    const scoped = KIN_SCOPED_HANDOVERS.has(input.thing);
    if (scoped !== (input.scope !== undefined))
      return yield* invalid(
        scoped
          ? "Say which shared mailbox."
          : "Only a shared mailbox is handed over one at a time.",
      );
    const [target] = yield* sql<{ removedAt: number | null; top: number }>`SELECT
        p.removed_at AS "removedAt", ${sql.literal(isOwnerLevelSql("p"))} AS top
      FROM kin_people p WHERE p.org_id = ${input.orgId} AND p.person_id = ${input.personId}`;
    if (target === undefined || target.removedAt !== null) return yield* notFound;
    if (target.top === 1) return yield* invalid("An owner already holds every one of these.");
    if (input.thing === "mailbox") {
      const [box] = yield* sql`SELECT 1 FROM kin_connections WHERE org_id = ${input.orgId}
        AND connection_id = ${input.scope ?? ""} AND kind = 'builtin' AND person_id IS NULL
        AND removed_at IS NULL`;
      if (box === undefined)
        return yield* invalid("That isn't one of the company's shared mailboxes.");
    }
  });

  const change = (on: boolean) =>
    Effect.fnUntraced(
      function* (actor: KinHandoverActor, input: KinHandoverChangeInput) {
        const [named] = yield* sql<{ displayName: string }>`SELECT display_name AS "displayName"
        FROM kin_people WHERE org_id = ${actor.orgId} AND person_id = ${actor.personId}`;
        const write = Effect.gen(function* () {
          yield* checked(actor, input);
          if (isSwitch(input.thing)) {
            yield* switchPlaces(input.orgId, input.personId, { [input.thing]: on });
            return;
          }
          const scope = input.scope ?? "";
          if (on)
            yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, scope, given_by, given_at)
            VALUES (${input.orgId}, ${input.personId}, ${input.thing}, ${scope}, ${actor.personId},
              ${yield* Clock.currentTimeMillis})
            ON CONFLICT (org_id, person_id, thing, scope) DO NOTHING`;
          else
            yield* sql`DELETE FROM kin_handovers WHERE org_id = ${input.orgId}
            AND person_id = ${input.personId} AND thing = ${input.thing} AND scope = ${scope}`;
          const refresh = yield* KinRefreshObserver;
          yield* refresh.touch(input.orgId, "people");
          yield* refresh.touch(input.orgId, "leads");
        });
        yield* ops.run(
          on ? "handovers.give" : "handovers.takeBack",
          {
            orgId: actor.orgId,
            actor: { kind: "person", personId: actor.personId },
            via: actor.via,
            chatId: actor.chatId,
            tappedBy: actor.personId,
            ...(actor.via === "rpc"
              ? { rpcTag: on ? "kin.handovers.give" : "kin.handovers.takeBack" }
              : {}),
          },
          {
            target: input.personId,
            args: {
              actorName: named?.displayName ?? actor.personId,
              thing: input.thing,
              ...(input.scope === undefined ? {} : { scope: input.scope }),
            },
            execute: () => withServices(write),
          },
        );
        return {
          personId: input.personId,
          handovers: yield* list(input.orgId, input.personId),
        } satisfies KinHandoverChangeResult;
      },
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError((e) =>
        isKinError(e) || isSqlError(e) || isAuthError(e)
          ? e
          : toPersistenceSqlError("KinHandovers.change")(e),
      ),
    );

  return KinHandovers.of({
    give: Effect.fn("KinHandovers.give")(function* (actor, input) {
      return yield* change(true)(actor, input);
    }),
    takeBack: Effect.fn("KinHandovers.takeBack")(function* (actor, input) {
      return yield* change(false)(actor, input);
    }),
  });
});
