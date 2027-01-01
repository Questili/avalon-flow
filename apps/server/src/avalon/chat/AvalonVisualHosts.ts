import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonVisualHostInput,
  AvalonVisualHosts as Hosts,
  AvalonVisualHostsInput,
  AvalonVisualOutsideInput,
  AvalonVisualOutsideResult,
  AvalonVisualSealInput,
} from "@t3tools/contracts/avalonVisual";
import {
  AVALON_VISUAL_MAX_HOSTS,
  AVALON_VISUAL_OPEN,
  type AvalonVisualOutside,
  avalonVisualHost,
} from "@t3tools/shared/avalonVisual";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { isOrgOwner } from "../lead/orgState.ts";
import type { PersonIdentity } from "./AvalonIdentity.ts";
import { tapVisualPage } from "./visualOutside.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";

type HostsError = AvalonChatError | PersistenceSqlError;

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow organization not found.",
});
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can choose where visuals may load from.",
});
const invalid = new AvalonChatError({
  reason: "invalid_state",
  message: "Enter a website name such as tiles.example.com, without https:// or anything after it.",
});
const full = new AvalonChatError({
  reason: "limit",
  message: `Visuals can load from at most ${AVALON_VISUAL_MAX_HOSTS} websites. Remove one first.`,
});
const isChatError = Schema.is(AvalonChatError);
const mapError = (cause: unknown): HostsError =>
  isChatError(cause) ? cause : toPersistenceSqlError("AvalonVisualHosts")(cause);

/**
 * Where an org's visuals may load images, fonts, styles, media and data from besides Avalon itself:
 * any https address, until the owner seals them to the hosts on this list. Only a person who owns
 * the org reads or changes it: no agent, tool or teammate has a path here.
 */
export class AvalonVisualHosts extends Context.Service<
  AvalonVisualHosts,
  {
    readonly list: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonVisualHostsInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly allow: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonVisualHostInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly remove: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonVisualHostInput,
    ) => Effect.Effect<Hosts, HostsError>;
    readonly seal: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonVisualSealInput,
    ) => Effect.Effect<Hosts, HostsError>;
    /** Someone who may see a page lets it load from outside: the tap a waiting page needs. */
    readonly loadOutside: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonVisualOutsideInput,
      /** Whether these people may see the page, by the rule its URL is served under. */
      readable: (attachmentId: string) => Effect.Effect<boolean>,
      /** Signs the tap for the caller's own session: nothing is stored. */
      mint: (attachmentId: string) => Effect.Effect<string>,
    ) => Effect.Effect<AvalonVisualOutsideResult, HostsError>;
    /** For the route that serves a visual: the policy it sends is built from this. */
    readonly served: (
      orgId: AvalonOrgId,
      /** False for a page with no kept decision: it gets the allowed hosts, sealed or not. */
      decided?: boolean,
    ) => Effect.Effect<AvalonVisualOutside, PersistenceSqlError>;
  }
>()("t3/avalon/chat/AvalonVisualHosts") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* AvalonRefreshObserver;

  const owner = Effect.fn("AvalonVisualHosts.owner")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (person === undefined) return yield* notFound;
    const allowed = yield* isOrgOwner(orgId, person.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (!allowed) return yield* notAllowed;
    return person;
  });
  const read = Effect.fn("AvalonVisualHosts.read")(function* (orgId: AvalonOrgId) {
    const rows = yield* sql<{
      host: string;
    }>`SELECT host FROM avalon_visual_hosts WHERE org_id = ${orgId} ORDER BY host`;
    // Stored rows are checked again: a row that is not a bare host never reaches a policy.
    return rows.flatMap((row) => (avalonVisualHost(row.host) === row.host ? [row.host] : []));
  });
  const sealed = Effect.fn("AvalonVisualHosts.sealed")(function* (orgId: AvalonOrgId) {
    const rows = yield* sql`SELECT 1 FROM avalon_visual_seal WHERE org_id = ${orgId}`;
    return rows.length > 0;
  });
  const view = (orgId: AvalonOrgId) =>
    Effect.all({ hosts: read(orgId), sealed: sealed(orgId) }).pipe(
      Effect.map((found): Hosts => ({ orgId, ...found })),
    );

  return AvalonVisualHosts.of({
    list: Effect.fn("AvalonVisualHosts.list")(function* (people, input) {
      yield* owner(people, input.orgId);
      return yield* view(input.orgId);
    }, Effect.mapError(mapError)),
    allow: Effect.fn("AvalonVisualHosts.allow")(
      function* (people, input) {
        const person = yield* owner(people, input.orgId);
        const host = avalonVisualHost(input.host);
        if (host === null) return yield* invalid;
        const hosts = yield* read(input.orgId);
        if (!hosts.includes(host) && hosts.length >= AVALON_VISUAL_MAX_HOSTS) return yield* full;
        const createdAt = (yield* DateTime.now).epochMilliseconds;
        yield* sql`INSERT INTO avalon_visual_hosts (org_id, host, added_by, created_at)
          VALUES (${input.orgId}, ${host}, ${person.personId}, ${createdAt})
          ON CONFLICT DO NOTHING`;
        yield* refresh.touch(input.orgId, "visualHosts");
        return yield* view(input.orgId);
      },
      sql.withTransaction,
      Effect.mapError(mapError),
    ),
    remove: Effect.fn("AvalonVisualHosts.remove")(function* (people, input) {
      yield* owner(people, input.orgId);
      // Compared as stored, so a row that would no longer pass the check can still be removed.
      const host = input.host.trim().toLowerCase();
      yield* sql`DELETE FROM avalon_visual_hosts WHERE org_id = ${input.orgId} AND host = ${host}`;
      yield* refresh.touch(input.orgId, "visualHosts");
      return yield* view(input.orgId);
    }, Effect.mapError(mapError)),
    seal: Effect.fn("AvalonVisualHosts.seal")(
      function* (people, input) {
        const person = yield* owner(people, input.orgId);
        if (input.sealed) {
          const at = (yield* DateTime.now).epochMilliseconds;
          yield* sql`INSERT INTO avalon_visual_seal (org_id, sealed_by, sealed_at)
            VALUES (${input.orgId}, ${person.personId}, ${at})
            ON CONFLICT DO NOTHING`;
        } else {
          yield* sql`DELETE FROM avalon_visual_seal WHERE org_id = ${input.orgId}`;
        }
        yield* refresh.touch(input.orgId, "visualHosts");
        return yield* view(input.orgId);
      },
      sql.withTransaction,
      Effect.mapError(mapError),
    ),
    loadOutside: Effect.fn("AvalonVisualHosts.loadOutside")(
      (people, input, readable, mint) =>
        tapVisualPage(people, input, readable, mint).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      Effect.mapError(mapError),
    ),
    served: Effect.fn("AvalonVisualHosts.served")(
      function* (orgId, decided = true) {
        return !decided || (yield* sealed(orgId)) ? yield* read(orgId) : AVALON_VISUAL_OPEN;
      },
      Effect.mapError(toPersistenceSqlError("AvalonVisualHosts.served")),
    ),
  });
});

export const layer = Layer.effect(AvalonVisualHosts, make);
