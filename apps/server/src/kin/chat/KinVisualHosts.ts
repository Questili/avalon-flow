import {
  KinChatError,
  type KinOrgId,
  type KinVisualHostInput,
  type KinVisualHosts as Hosts,
  type KinVisualHostsInput,
  type KinVisualOutsideInput,
  type KinVisualOutsideResult,
  type KinVisualSealInput,
} from "@t3tools/contracts";
import {
  KIN_VISUAL_MAX_HOSTS,
  KIN_VISUAL_OPEN,
  type KinVisualOutside,
  kinVisualHost,
} from "@t3tools/shared/kinVisual";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { isOrgOwner } from "../lead/orgState.ts";
import type { PersonIdentity } from "./KinIdentity.ts";
import { tapVisualPage } from "./visualOutside.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";

type HostsError = KinChatError | PersistenceSqlError;

const notFound = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow organization not found.",
});
const notAllowed = new KinChatError({
  reason: "not_allowed",
  message: "Only the owner or a co-owner can choose where visuals may load from.",
});
const invalid = new KinChatError({
  reason: "invalid_state",
  message: "Enter a host name such as tiles.example.com: no address, port or path.",
});
const full = new KinChatError({
  reason: "limit",
  message: `Visuals can load from at most ${KIN_VISUAL_MAX_HOSTS} hosts. Remove one first.`,
});
const isChatError = Schema.is(KinChatError);
const mapError = (cause: unknown): HostsError =>
  isChatError(cause) ? cause : toPersistenceSqlError("KinVisualHosts")(cause);

/**
 * Where an org's visuals may load images, fonts, styles, media and data from besides Kin itself:
 * any https address, until the owner seals them to the hosts on this list. Only a person who owns
 * the org reads or changes it: no agent, tool or teammate has a path here.
 */
export class KinVisualHosts extends Context.Service<
  KinVisualHosts,
  {
    readonly list: (
      people: ReadonlyArray<PersonIdentity>,
      input: KinVisualHostsInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly allow: (
      people: ReadonlyArray<PersonIdentity>,
      input: KinVisualHostInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly remove: (
      people: ReadonlyArray<PersonIdentity>,
      input: KinVisualHostInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly seal: (
      people: ReadonlyArray<PersonIdentity>,
      input: KinVisualSealInput,
    ) => Effect.Effect<Hosts, HostsError>;
    /** Someone who may see a page lets it load from outside: the tap a waiting page needs. */
    readonly loadOutside: (
      people: ReadonlyArray<PersonIdentity>,
      input: KinVisualOutsideInput,
      /** Whether these people may see the page, by the rule its URL is served under. */
      readable: (attachmentId: string) => Effect.Effect<boolean>,
      /** Signs the tap for the caller's own session: nothing is stored. */
      mint: (attachmentId: string) => Effect.Effect<string>,
    ) => Effect.Effect<KinVisualOutsideResult, HostsError>;
    /** For the route that serves a visual: the policy it sends is built from this. */
    readonly served: (
      orgId: KinOrgId,
      /** False for a page with no kept decision: it gets the allowed hosts, sealed or not. */
      decided?: boolean,
    ) => Effect.Effect<KinVisualOutside, PersistenceSqlError>;
  }
>()("t3/kin/chat/KinVisualHosts") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* KinRefreshObserver;

  const owner = Effect.fn("KinVisualHosts.owner")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: KinOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (person === undefined) return yield* notFound;
    const allowed = yield* isOrgOwner(orgId, person.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (!allowed) return yield* notAllowed;
    return person;
  });
  const read = Effect.fn("KinVisualHosts.read")(function* (orgId: KinOrgId) {
    const rows = yield* sql<{
      host: string;
    }>`SELECT host FROM kin_visual_hosts WHERE org_id = ${orgId} ORDER BY host`;
    // Stored rows are checked again: a row that is not a bare host never reaches a policy.
    return rows.flatMap((row) => (kinVisualHost(row.host) === row.host ? [row.host] : []));
  });
  const sealed = Effect.fn("KinVisualHosts.sealed")(function* (orgId: KinOrgId) {
    const rows = yield* sql`SELECT 1 FROM kin_visual_seal WHERE org_id = ${orgId}`;
    return rows.length > 0;
  });
  const view = (orgId: KinOrgId) =>
    Effect.all({ hosts: read(orgId), sealed: sealed(orgId) }).pipe(
      Effect.map((found): Hosts => ({ orgId, ...found })),
    );

  return KinVisualHosts.of({
    list: Effect.fn("KinVisualHosts.list")(function* (people, input) {
      yield* owner(people, input.orgId);
      return yield* view(input.orgId);
    }, Effect.mapError(mapError)),
    allow: Effect.fn("KinVisualHosts.allow")(
      function* (people, input) {
        const person = yield* owner(people, input.orgId);
        const host = kinVisualHost(input.host);
        if (host === null) return yield* invalid;
        const hosts = yield* read(input.orgId);
        if (!hosts.includes(host) && hosts.length >= KIN_VISUAL_MAX_HOSTS) return yield* full;
        const createdAt = (yield* DateTime.now).epochMilliseconds;
        yield* sql`INSERT INTO kin_visual_hosts (org_id, host, added_by, created_at)
          VALUES (${input.orgId}, ${host}, ${person.personId}, ${createdAt})
          ON CONFLICT DO NOTHING`;
        yield* refresh.touch(input.orgId, "visualHosts");
        return yield* view(input.orgId);
      },
      sql.withTransaction,
      Effect.mapError(mapError),
    ),
    remove: Effect.fn("KinVisualHosts.remove")(function* (people, input) {
      yield* owner(people, input.orgId);
      // Compared as stored, so a row that would no longer pass the check can still be removed.
      const host = input.host.trim().toLowerCase();
      yield* sql`DELETE FROM kin_visual_hosts WHERE org_id = ${input.orgId} AND host = ${host}`;
      yield* refresh.touch(input.orgId, "visualHosts");
      return yield* view(input.orgId);
    }, Effect.mapError(mapError)),
    seal: Effect.fn("KinVisualHosts.seal")(
      function* (people, input) {
        const person = yield* owner(people, input.orgId);
        if (input.sealed) {
          const at = (yield* DateTime.now).epochMilliseconds;
          yield* sql`INSERT INTO kin_visual_seal (org_id, sealed_by, sealed_at)
            VALUES (${input.orgId}, ${person.personId}, ${at})
            ON CONFLICT DO NOTHING`;
        } else {
          yield* sql`DELETE FROM kin_visual_seal WHERE org_id = ${input.orgId}`;
        }
        yield* refresh.touch(input.orgId, "visualHosts");
        return yield* view(input.orgId);
      },
      sql.withTransaction,
      Effect.mapError(mapError),
    ),
    loadOutside: Effect.fn("KinVisualHosts.loadOutside")(
      (people, input, readable, mint) =>
        tapVisualPage(people, input, readable, mint).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      Effect.mapError(mapError),
    ),
    served: Effect.fn("KinVisualHosts.served")(
      function* (orgId, decided = true) {
        return !decided || (yield* sealed(orgId)) ? yield* read(orgId) : KIN_VISUAL_OPEN;
      },
      Effect.mapError(toPersistenceSqlError("KinVisualHosts.served")),
    ),
  });
});

export const layer = Layer.effect(KinVisualHosts, make);
