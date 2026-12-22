import {
  EnvironmentAuthorizationError,
  AVALON_SCOPED_HANDOVERS,
  AvalonChatError,
  type AvalonChatId,
  type AvalonHandoverChangeInput,
  type AvalonHandoverChangeResult,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { liveScopes } from "../access/liveScopes.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as Operations from "../operations/Operations.ts";
import { pruneTaskChatsForLostAccess } from "../work/taskDiscuss.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { isOwnerLevelSql, ownerLevel } from "./AvalonAccess.ts";
import { handoverRows, heldHandovers, isSwitch } from "./handoverRows.ts";
export { holders, holds, holdsSql } from "./handoverRows.ts";

// The one question for the owner's things a teammate may be handed (`AVALON_HANDOVERS`): who holds
// one. The owner level holds every one; a removed person none. Money and Clients are stored as the
// Team page's switches (`avalon_people.sees_money`, `sees_clients`); the rest in `avalon_handovers`.

const isAvalonError = Schema.is(AvalonChatError);
const notFound = new AvalonChatError({ reason: "not_found", message: "No such teammate." });
const refusal = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isSqlError = Schema.is(PersistenceSqlError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
/**
 * What teammates hold, one row per handover, for the Team page: each active member's switches and
 * rows; the owner level is left out (it holds all). One person's when `personId` is given.
 */
export const list = Effect.fn("AvalonHandovers.list")(function* (
  orgId: AvalonOrgId,
  personId?: AvalonPersonId,
) {
  return yield* handoverRows(orgId, personId);
});

/** What this person holds by hand, for their own screens: none for the owner level, who holds all. */
export const heldBy = Effect.fn("AvalonHandovers.heldBy")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  return yield* heldHandovers(orgId, personId);
});

/**
 * Drops every handover row of a person who is removed or made an owner, inside that write, so
 * none comes back with a later link or a step down. Their Money and Clients switches are
 * `AvalonPeople`'s to keep or reset, as before.
 */
export const forget = Effect.fn("AvalonHandovers.forget")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId} AND person_id = ${personId}`;
  },
  Effect.mapError(toPersistenceSqlError("AvalonHandovers.forget")),
);

/**
 * Writes the Money and Clients switches and what follows them: scopes, task discussions a
 * teammate may no longer read, Work's live view and the Team page. The one writer of those
 * columns for a person with access, whether from a switch or a handover.
 */
export const switchPlaces = Effect.fn("AvalonHandovers.switchPlaces")(
  function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    places: { readonly clients?: boolean | undefined; readonly money?: boolean | undefined },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const refresh = yield* AvalonRefreshObserver;
    const records = yield* Effect.serviceOption(AvalonRecords);
    const chatRepo = yield* Effect.serviceOption(AvalonChatRepository);
    const chatHub = yield* Effect.serviceOption(AvalonChatHub);
    if (places.money === false && (Option.isNone(chatRepo) || Option.isNone(chatHub))) {
      const missing = [
        ...(Option.isNone(chatRepo) ? ["AvalonChatRepository"] : []),
        ...(Option.isNone(chatHub) ? ["AvalonChatHub"] : []),
      ];
      return yield* Effect.die(
        new Error(
          `AvalonHandovers.switchPlaces cannot take Money back without ${missing.join(" and ")}.`,
        ),
      );
    }
    const flag = (on: boolean | undefined) => (on === undefined ? null : on ? 1 : 0);
    const changed = yield* sql`UPDATE avalon_people SET
        sees_clients = COALESCE(${flag(places.clients)}, sees_clients),
        sees_money = COALESCE(${flag(places.money)}, sees_money)
      WHERE org_id = ${orgId} AND person_id = ${personId}
      RETURNING person_id`;
    if (changed.length === 0) return false;
    // Keeping the books includes seeing Money (`give`): Money taken back takes the books too.
    if (places.money === false)
      yield* sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId} AND person_id = ${personId}
        AND thing = 'books'`;
    yield* liveScopes(sql).syncMemberships(orgId);
    if (places.money === false && Option.isSome(chatRepo) && Option.isSome(chatHub))
      yield* pruneTaskChatsForLostAccess(orgId, [personId], "all").pipe(
        Effect.provideService(AvalonChatRepository, chatRepo.value),
        Effect.provideService(AvalonChatHub, chatHub.value),
      );
    if (Option.isSome(records)) yield* records.value.peopleMoved(orgId, [personId]);
    yield* refresh.touch(orgId, "people");
    // Their own screens read places and handovers from `avalon.access.me`, which follows `leads`.
    yield* refresh.touch(orgId, "leads");
    return true;
  },
  Effect.mapError((e) =>
    isAvalonError(e) ? e : toPersistenceSqlError("AvalonHandovers.switchPlaces")(e),
  ),
);

/** The signed-in person behind a session, as the giver of a handover by their own tap. */
export const sessionActor = Effect.fn("AvalonHandovers.sessionActor")(function* (
  session: AuthenticatedSession,
  orgId: AvalonOrgId,
) {
  const identity = yield* AvalonIdentity;
  const caller = (yield* identity.resolve(session)).find((one) => one.orgId === orgId);
  if (caller === undefined) return yield* notFound;
  return { orgId, personId: caller.personId, via: "rpc" } satisfies AvalonHandoverActor;
});

/** Who gives or takes back, and how: their own tap in the app, on a card, or via import. */
export interface AvalonHandoverActor {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly via: "rpc" | "card" | "import";
  readonly chatId?: AvalonChatId | undefined;
}

type Failure = AvalonChatError | EnvironmentAuthorizationError | PersistenceSqlError;

export class AvalonHandovers extends Context.Service<
  AvalonHandovers,
  {
    /** An owner hands `thing` to a teammate until taken back; giving one held is no change. */
    readonly give: (
      actor: AvalonHandoverActor,
      input: AvalonHandoverChangeInput,
    ) => Effect.Effect<AvalonHandoverChangeResult, Failure>;
    /** An owner takes `thing` back; taking back one not held is no change. */
    readonly takeBack: (
      actor: AvalonHandoverActor,
      input: AvalonHandoverChangeInput,
    ) => Effect.Effect<AvalonHandoverChangeResult, Failure>;
  }
>()("t3/avalon/people/AvalonHandovers") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ops = yield* Operations.resolve();
  const refresh = yield* AvalonRefreshObserver;
  const chatRepo = yield* Effect.serviceOption(AvalonChatRepository);
  const chatHub = yield* Effect.serviceOption(AvalonChatHub);
  const records = yield* Effect.serviceOption(AvalonRecords);
  const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
      (e) =>
        Option.isSome(chatRepo)
          ? Effect.provideService(e, AvalonChatRepository, chatRepo.value)
          : e,
      (e) => (Option.isSome(chatHub) ? Effect.provideService(e, AvalonChatHub, chatHub.value) : e),
      (e) => (Option.isSome(records) ? Effect.provideService(e, AvalonRecords, records.value) : e),
    );

  /** Read inside the write, so a removal or a change of level that lands first counts. */
  const checked = Effect.fnUntraced(function* (
    actor: AvalonHandoverActor,
    input: AvalonHandoverChangeInput,
  ) {
    if (actor.orgId !== input.orgId) return yield* notFound;
    if (!(yield* ownerLevel(actor.orgId, actor.personId)))
      return yield* refusal("Only an owner can give or take back what an owner does.");
    const scoped = AVALON_SCOPED_HANDOVERS.has(input.thing);
    if (scoped !== (input.scope !== undefined))
      return yield* invalid(
        scoped
          ? "Say which shared mailbox."
          : "Only a shared mailbox is handed over one at a time.",
      );
    const [target] = yield* sql<{ removedAt: number | null; top: number }>`SELECT
        p.removed_at AS "removedAt", ${sql.literal(isOwnerLevelSql("p"))} AS top
      FROM avalon_people p WHERE p.org_id = ${input.orgId} AND p.person_id = ${input.personId}`;
    if (target === undefined || target.removedAt !== null) return yield* notFound;
    if (target.top === 1) return yield* invalid("An owner already holds every one of these.");
    if (input.thing === "mailbox") {
      const [box] = yield* sql`SELECT 1 FROM avalon_connections WHERE org_id = ${input.orgId}
        AND connection_id = ${input.scope ?? ""} AND kind = 'builtin' AND person_id IS NULL
        AND removed_at IS NULL`;
      if (box === undefined)
        return yield* invalid("That isn't one of the company's shared mailboxes.");
    }
  });

  const change = (on: boolean) =>
    Effect.fnUntraced(
      function* (actor: AvalonHandoverActor, input: AvalonHandoverChangeInput) {
        if (!on && (Option.isNone(chatRepo) || Option.isNone(chatHub))) {
          const missing = [
            ...(Option.isNone(chatRepo) ? ["AvalonChatRepository"] : []),
            ...(Option.isNone(chatHub) ? ["AvalonChatHub"] : []),
          ];
          return yield* Effect.die(
            new Error(`AvalonHandovers.takeBack cannot run without ${missing.join(" and ")}.`),
          );
        }
        const [named] = yield* sql<{ displayName: string }>`SELECT display_name AS "displayName"
        FROM avalon_people WHERE org_id = ${actor.orgId} AND person_id = ${actor.personId}`;
        const write = Effect.gen(function* () {
          yield* checked(actor, input);
          if (isSwitch(input.thing)) {
            yield* switchPlaces(input.orgId, input.personId, { [input.thing]: on });
            return;
          }
          // Keeping the books includes seeing Money: you can't record what you can't see.
          if (input.thing === "books" && on)
            yield* switchPlaces(input.orgId, input.personId, { money: true });
          const scope = input.scope ?? "";
          if (on)
            yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
            VALUES (${input.orgId}, ${input.personId}, ${input.thing}, ${scope}, ${actor.personId},
              ${yield* Clock.currentTimeMillis})
            ON CONFLICT (org_id, person_id, thing, scope) DO NOTHING`;
          else
            yield* sql`DELETE FROM avalon_handovers WHERE org_id = ${input.orgId}
            AND person_id = ${input.personId} AND thing = ${input.thing} AND scope = ${scope}`;
          // The books widen what they read of Money (`teamView.ts`): their open lists follow at once.
          if (input.thing === "books" && Option.isSome(records))
            yield* records.value.peopleMoved(input.orgId, [input.personId]);
          const refresh = yield* AvalonRefreshObserver;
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
              ? { rpcTag: on ? "avalon.handovers.give" : "avalon.handovers.takeBack" }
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
        } satisfies AvalonHandoverChangeResult;
      },
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError((e) =>
        isAvalonError(e) || isSqlError(e) || isAuthError(e)
          ? e
          : toPersistenceSqlError("AvalonHandovers.change")(e),
      ),
    );

  return AvalonHandovers.of({
    give: Effect.fn("AvalonHandovers.give")(function* (actor, input) {
      return yield* change(true)(actor, input);
    }),
    takeBack: Effect.fn("AvalonHandovers.takeBack")(function* (actor, input) {
      return yield* change(false)(actor, input);
    }),
  });
});
