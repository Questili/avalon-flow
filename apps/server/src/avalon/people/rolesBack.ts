import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { tellOwners } from "../bell/bell.ts";
import { readBody } from "../spaceEngine/build/body.ts";
import { listed, roleWord } from "../spaceEngine/build/words.ts";
import { compileSources } from "../spaceEngine/company.ts";
import type { C, Node } from "../spaceEngine/lang.ts";
import { asOffered, heldIn, withAlso, withHeldRoles } from "../spaceEngine/roles.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { topKind } from "../spaceEngine/sight.ts";
import { EVERYONE } from "../spaceEngine/store/held.ts";
import type { Source, Who } from "../spaceEngine/types.ts";
import { isOwnerLevelSql } from "./AvalonAccess.ts";

const Kept = Schema.fromJsonString(
  Schema.Struct({
    held: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
    /** Every live Space and its version then. */
    spaces: Schema.Array(Schema.Tuple([Schema.String, Schema.Finite])),
    owner: Schema.Finite,
    clients: Schema.Finite,
    money: Schema.Finite,
  }),
);
const decodeKept = Schema.decodeUnknownOption(Kept);

/** For the row of someone whose access is being removed: what they held in Spaces, and beside what. */
export const rolesKept = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, personId: AvalonPersonId) =>
  sql`json_object(
    'held', json((SELECT json_group_array(json_array(r.space, r.role)) FROM avalon_engine_roles r
      WHERE r.org_id = ${orgId} AND r.person = ${personId})),
    'spaces', json((SELECT json_group_array(json_array(s.space, s.live)) FROM avalon_engine_spaces s
      WHERE s.org_id = ${orgId})),
    'owner', ${sql.literal(isOwnerLevelSql("avalon_people"))},
    'clients', sees_clients, 'money', sees_money)`;

/** How someone who has left read Spaces at the end. None while they are on the team. */
export const readerThen = Effect.fn("AvalonPeople.readerThen")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [left] = yield* sql<{ kept: string | null }>`SELECT
      json_extract(removed_access_json, '$.roles') AS kept FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NOT NULL`;
  if (left === undefined) return undefined;
  const kept = Option.getOrUndefined(decodeKept(left.kept));
  const { c } = yield* (yield* spaceStore()).company(orgId);
  const everyone = yield* sql<{ space: string; role: string }>`SELECT space, role
    FROM avalon_engine_roles WHERE org_id = ${orgId} AND person = ${EVERYONE}`;
  const held = [
    ...(kept?.held ?? []),
    ...everyone.map(({ space, role }) => [space, role] as const),
  ].map(([space, role]) => heldIn(space, role));
  return { id: personId, owner: kept?.owner === 1, roles: withAlso(c, held) } satisfies Who;
});

/** All a role gives, down to the kinds it opens and every formula they rest on. */
const givesOf = (c: C) => {
  const { roles } = asOffered(c);
  return (role: string) => {
    const grants = roles[role];
    if (grants === undefined) return undefined;
    const kinds = Object.keys(c.kinds).filter((kind) => grants[topKind(c, kind)] !== undefined);
    const seen = new Set<string>();
    return JSON.stringify(
      [grants, kinds.map((kind) => c.kinds[kind])],
      (_, part: Set<string> | Node | null) => {
        if (part instanceof Set) return [...part].toSorted();
        if (part?.op !== "value" || seen.has(`${part.kind}.${part.name}`)) return part;
        seen.add(`${part.kind}.${part.name}`);
        return { ...part, is: c.kinds[part.kind]?.values[part.name]?.node };
      },
    );
  };
};

/**
 * Gives someone let back in the roles they left with, where that is exactly what `by`, an owner,
 * would be giving now: they aren't let into less than they were, and the role gives what it did.
 * The owners hear of the rest and decide.
 */
export const giveRolesBack = Effect.fn("AvalonPeople.giveRolesBack")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly by: string | null;
  readonly kept: string | null;
  readonly removedAt: number;
}) {
  const { orgId, personId, by } = input;
  const kept = Option.getOrUndefined(decodeKept(input.kept));
  if (kept === undefined || kept.held.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const [now] = yield* sql<{
    name: string;
    owner: number;
    clients: number;
    money: number;
  }>`SELECT display_name AS name, ${sql.literal(isOwnerLevelSql("p"))} AS owner,
      sees_clients AS clients, sees_money AS money
    FROM avalon_people p WHERE org_id = ${orgId} AND person_id = ${personId}`;
  if (now === undefined || now.owner === 1) return;
  const store = yield* spaceStore();
  const { c, sources } = yield* store.company(orgId);
  const as =
    by !== null && kept.owner === 0 && now.clients >= kept.clients && now.money >= kept.money;
  const gives = givesOf(c);
  const had = as
    ? givesOf(yield* companyThen(orgId, kept.spaces, input.kept, { c, sources }))
    : undefined;
  const here = kept.held.filter(([space]) => sources.some((one) => one.space === space));
  const same = Map.groupBy(here, ([space, role]) => {
    const now = gives(heldIn(space, role));
    return now !== undefined && now === had?.(heldIn(space, role));
  });
  const back = Map.groupBy(same.get(true) ?? [], ([space]) => space);
  if (by !== null && back.size > 0)
    yield* store.setRoles(
      orgId,
      [...back].map(([space, some]) => ({
        space,
        person: personId,
        roles: some.map(([, role]) => role),
        by,
      })),
    );
  const waits = same.get(false) ?? [];
  if (waits.length === 0) return;
  const nameOf = (space: string) =>
    readBody(space, sources.find((one) => one.space === space)!.body).def?.name ?? space;
  yield* tellOwners({
    orgId,
    coOwners: true,
    news: {
      id: `avalon-roles-wait:${personId}:${input.removedAt}`,
      title: `${now.name} is back`,
      line: `Not given back: ${listed(waits.map(([space, role]) => `${roleWord(role)} in ${nameOf(space)}`))}. Give what they still need.`,
      to: { _tag: "person", personId },
    },
  });
});

const companyThen = Effect.fn("AvalonPeople.companyThen")(function* (
  orgId: AvalonOrgId,
  spaces: ReadonlyArray<readonly [string, number]>,
  kept: string | null,
  now: { readonly c: C; readonly sources: ReadonlyArray<Source> },
) {
  const then = new Map(spaces);
  if (
    then.size === now.sources.length &&
    now.sources.every((one) => then.get(one.space) === one.version)
  )
    return now.c;
  const sql = yield* SqlClient.SqlClient;
  const sources = yield* sql<Source>`SELECT v.space, v.version, v.body
    FROM avalon_engine_versions v JOIN json_each(${kept}, '$.spaces') s
      ON v.space = json_extract(s.value, '$[0]') AND v.version = json_extract(s.value, '$[1]')
    WHERE v.org_id = ${orgId} ORDER BY v.space`;
  return withHeldRoles(compileSources(sources).c);
});

/** Someone's level changed: an owner needs no roles, and none is left to come back later. */
export const takeRoles = Effect.fn("AvalonPeople.takeRoles")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  by: string,
) {
  const store = yield* spaceStore();
  const held = (yield* store.held(orgId)).filter((one) => one.person === personId);
  if (held.length > 0)
    yield* store.setRoles(
      orgId,
      [...new Set(held.map((one) => one.space))].map((space) => ({
        space,
        person: personId,
        roles: [],
        by,
      })),
    );
});
