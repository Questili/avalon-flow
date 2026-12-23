import {
  KinChatError,
  type KinEngineCommand,
  type KinEngineSightChangeResult,
  type KinEngineSightMove,
  type KinEngineSightPerson,
  type KinEngineSightResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { accessSql, isOwnerLevelSql } from "../../people/KinAccess.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import {
  decide,
  empty,
  eyes,
  find,
  follow,
  kindOfId,
  run,
  type Rec,
  type State,
} from "../engine.ts";
import type { C, Node } from "../lang.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/lists.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords, partLabel, readable } from "../service/words.ts";
import { allReads, fieldFor, topKind, type Eyes } from "../sight.ts";
import { Query } from "../sql.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import { Loader } from "../store/load.ts";
import { openViewer } from "../store/viewer.ts";
import type { Cmd, Who } from "../types.ts";
import { climbsFrom, linksToLoad, reaches, recordsBelow } from "./climbs.ts";

const notTheirs = new KinChatError({ reason: "not_found", message: "You can't open this." });

interface ActivePerson {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly owner: boolean;
  readonly access: string;
  readonly roles: ReadonlyArray<string>;
}

/** Active company people the caller may already know, respecting `kin_reach_limits`. */
const knownPeople = Effect.fn("SpaceLive.knownPeople")(function* (asker: SpaceAsker) {
  const sql = yield* SqlClient.SqlClient;
  const orgId = asker.orgId;
  const rows = yield* sql<{ id: string; name: string; handle: string | null; access: string }>`
    SELECT person_id AS id, display_name AS name, handle, ${sql.literal(accessSql("kin_people"))} AS access
    FROM kin_people
    WHERE org_id = ${orgId} AND removed_at IS NULL
    ORDER BY display_name, person_id`;
  const apart = asker.who.owner
    ? new Set<string>()
    : new Set(
        (yield* sql<{ id: string }>`
            SELECT p.person_id AS id
            FROM kin_people p JOIN kin_people c ON c.org_id = p.org_id
              AND c.person_id = ${asker.person.personId}
            WHERE p.org_id = ${orgId} AND p.person_id <> c.person_id
              AND p.removed_at IS NULL AND c.removed_at IS NULL
              AND NOT ${sql.literal(isOwnerLevelSql("p"))}
              AND NOT ${sql.literal(isOwnerLevelSql("c"))}
              AND EXISTS (SELECT 1 FROM kin_reach_limits rl WHERE rl.org_id = p.org_id
                AND rl.one_kind = 'person' AND rl.other_kind = 'person' AND rl.lifted_at IS NULL
                AND ((rl.one_id = c.person_id AND rl.other_id = p.person_id)
                  OR (rl.one_id = p.person_id AND rl.other_id = c.person_id)))`).map(
          (row) => row.id,
        ),
      );
  const held = yield* asker.store.holding(asker.org);
  return rows
    .filter((row) => !apart.has(row.id))
    .map((row): ActivePerson => ({
      id: row.id,
      name: row.name,
      handle: row.handle?.trim() ?? "",
      owner: row.access === "owner" || row.access === "co_owner",
      access: row.access,
      roles: held.get(row.id) ?? [],
    }));
});

/** Everyone the caller may know of who can open this record, asked of the store as each of them. */
export const peopleWhoSee = Effect.fn("SpaceLive.peopleWhoSee")(function* (
  asker: SpaceAsker,
  c: C,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const names = namesOf(yield* readCatalog(asker.org));
  const codes = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${asker.org} ORDER BY code`).map((one) => one.code);
  const moment = asker.now ?? `${asker.today}T00:00`;
  const facts = yield* companyFacts(asker.org);
  const kind = kindOfId(recordId);
  const top = topKind(c, kind);
  const seen: Array<ActivePerson> = [];
  for (const person of yield* knownPeople(asker)) {
    if (!person.owner) {
      if (!person.roles.some((role) => c.roles[role]?.[top] !== undefined)) continue;
      const who: Who = { id: person.id, owner: false, roles: person.roles };
      const asked = new Query(c, names, who, moment, codes, facts).records(
        kind,
        { ids: [recordId] },
        [],
      );
      const found = yield* sql.unsafe<{ rid: number }>(
        asked.text,
        asked.values as ReadonlyArray<unknown>,
      );
      if (found.length === 0) continue;
    }
    seen.push(person);
  }
  return seen;
});

/** Loads the exact records needed to evaluate every role's sight of `seedIds`. */
export const loadSightRecords = Effect.fn("SpaceLive.loadSightRecords")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  seedIds: ReadonlyArray<string>,
  loader?: Loader,
) {
  const sql = yield* SqlClient.SqlClient;
  const active = loader ?? new Loader(sql, org, c, catalog, { id: "", owner: true, roles: [] });
  const links = linksToLoad(c);
  const seen = new Set<string>();
  let next = new Set(seedIds);
  while (next.size > 0) {
    const ids = [...next];
    next = new Set();
    yield* Effect.gen(() => active.ensure(ids));
    for (const id of ids) {
      seen.add(id);
      const rec = active.recs.get(id)?.rec;
      if (rec === undefined) continue;
      for (const link of links.get(rec.kind) ?? []) {
        const to = rec.f[link];
        for (const one of Array.isArray(to) ? to : [to])
          if (typeof one === "string" && one !== "" && !seen.has(one)) next.add(one);
      }
    }
  }
  return active;
});

/** An empty company at this moment, with what its profile says about it. */
export const stateAt = (
  c: C,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
): State => ({
  ...empty(c, today),
  ...(now === undefined ? {} : { now }),
  ...(facts.home_currency === undefined ? {} : { home: facts.home_currency }),
  company: facts,
});

export const stateFromLoader = (
  c: C,
  loader: Loader,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
): State => {
  const state = stateAt(c, today, now, facts);
  for (const { rec } of [...loader.recs.values()].toSorted((a, b) => a.rid - b.rid)) {
    state.by[rec.kind]?.push(rec);
  }
  return state;
};

const fieldLabel = (c: C, kind: string, field: string): string => {
  const held = c.kinds[kind];
  return held === undefined ? readable(field) : partLabel(held, field);
};

const spaceNameOf = (
  company: {
    readonly c: C;
    readonly sources: ReadonlyArray<{
      readonly space: string;
      readonly version: number;
      readonly body: string;
    }>;
  },
  space: string,
) => outlinesFor(company).find((one) => one.space === space)?.name ?? readable(space);

/**
 * Extracts a plain-English reason from a `see:` formula branch that matched for `person`,
 * checking that the caller is also allowed to read the field/link before naming it.
 */
function matchedSeeReason(
  c: C,
  state: State,
  caller: Who,
  person: Who,
  rec: Rec,
  node: Node,
): string | undefined {
  const openForPerson = eyes(c, state, person).open;
  if (run(openForPerson, node, rec) !== true) return undefined;
  switch (node.op) {
    case "or":
      return (
        matchedSeeReason(c, state, caller, person, rec, node.a) ??
        matchedSeeReason(c, state, caller, person, rec, node.b)
      );
    case "and":
      return (
        matchedSeeReason(c, state, caller, person, rec, node.a) ??
        matchedSeeReason(c, state, caller, person, rec, node.b)
      );
    case "cmp": {
      if (node.o === "=" && node.b.op === "me") {
        return describeMeMatch(c, state, caller, rec, node.a, false);
      }
      if (node.o === "=" && node.a.op === "me") {
        return describeMeMatch(c, state, caller, rec, node.b, false);
      }
      return undefined;
    }
    case "has": {
      if (node.b.op === "me") {
        return describeMeMatch(c, state, caller, rec, node.a, true);
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

function describeMeMatch(
  c: C,
  state: State,
  caller: Who,
  rec: Rec,
  target: Node,
  plural: boolean,
): string | undefined {
  if (target.op === "field") {
    if (fieldFor(eyes(c, state, caller), rec, target.name) === undefined) return undefined;
    const label = fieldLabel(c, target.kind, target.name);
    return plural ? `In ${label}` : label;
  }
  if (target.op === "via") {
    if (fieldFor(eyes(c, state, caller), rec, target.link) === undefined) return undefined;
    // Only name the linked record's relationship if the caller can open that linked record too.
    const linkedId = rec.f[target.link];
    if (typeof linkedId === "string") {
      const linkedRec = find(state, linkedId);
      const callerEyes = eyes(c, state, caller);
      if (linkedRec && callerEyes.see && !callerEyes.see(linkedRec)) return undefined;
    }
    const linkLabel = fieldLabel(c, rec.kind, target.link);
    return `On its ${linkLabel}`;
  }
  return undefined;
}

/** Whether all that a `see` goes by on this record is shown to whoever asks. */
const isPlainTo = (caller: Eyes, state: State, rec: Rec, see: Node): boolean => {
  const reads = allReads(caller.c, see, rec.kind);
  const view = caller.over(reads);
  if (!view?.see) return view !== undefined;
  const met = new Set([rec.id]);
  for (const read of reads) follow(state, rec, read.steps, met);
  return [...met].every((id) => view.see!(find(state, id)!));
};

const whyPersonSees = (
  company: {
    readonly c: C;
    readonly sources: ReadonlyArray<{
      readonly space: string;
      readonly version: number;
      readonly body: string;
    }>;
  },
  state: State,
  caller: Who,
  person: ActivePerson,
  rec: Rec,
): string => {
  if (person.owner) return "Owner";
  const { c } = company;
  const k = c.kinds[rec.kind]!;
  if (k.part) {
    const parent = find(state, rec.f[k.part.field]);
    if (parent) return whyPersonSees(company, state, caller, person, parent);
  }
  const personWho: Who = { id: person.id, owner: false, roles: person.roles };
  const grants = eyes(c, state, personWho).through(rec);
  const top = topKind(c, rec.kind);
  const matchingRoles = person.roles.flatMap((held) =>
    (c.roles[held]?.[top] ?? [])
      .filter((grant) => grants.includes(grant))
      .map((grant) => ({ held, grant })),
  );
  for (const { grant } of matchingRoles) {
    if (grant.see) {
      const specific = matchedSeeReason(c, state, caller, personWho, rec, grant.see);
      if (specific) return specific;
    }
  }
  // A role is named only when what it goes by here is theirs to know, or the name would tell it.
  const callerEyes = eyes(c, state, caller);
  const first = matchingRoles.find(
    ({ grant: { see } }) => !see || isPlainTo(callerEyes, state, rec, see),
  );
  if (first) {
    // Named as the role they were given, not a part it brings.
    const given =
      person.roles.find((one) => c.also[one]?.includes(first.held) === true) ?? first.held;
    const slash = given.indexOf("/");
    const space = slash === -1 ? k.space : given.slice(0, slash);
    const role = slash === -1 ? given : given.slice(slash + 1);
    const spaceName = spaceNameOf(company, space);
    if (!first.grant.see) {
      const many = kindWords(top, c.kinds[top]!.d as never).many.toLowerCase();
      return `Sees all ${many} (${readable(role)})`;
    }
    return `${readable(role)} in ${spaceName}`;
  }
  return `Role in ${spaceNameOf(company, k.space)}`;
};

/** E14: "Who can see this" on a record, with plain-English reasons, only for people the caller knows. */
export const readRecordSight = Effect.fn("SpaceLive.recordSight")(function* (
  asker: SpaceAsker,
  recordId: string,
): Effect.fn.Return<
  KinEngineSightResult,
  KinChatError | import("effect/sql/SqlError").SqlError,
  SqlClient.SqlClient
> {
  const company = yield* asker.store.company(asker.org);
  const { c } = company;
  const kind = kindOfId(recordId);
  if (!c.kinds[kind]) return yield* notTheirs;
  // First verify the caller can open this record using the store's viewer read.
  const visible = yield* asker.store.record(asker.org, asker.who, recordId);
  if (!visible) return yield* notTheirs;
  const catalog = yield* readCatalog(asker.org);
  const facts = yield* companyFacts(asker.org);
  const loader = yield* loadSightRecords(asker.org, c, catalog, [recordId]);
  const state = stateFromLoader(c, loader, asker.today, asker.now, facts);
  const rec = find(state, recordId);
  if (!rec || rec.undone) return yield* notTheirs;
  const seen = (yield* peopleWhoSee(asker, c, recordId)).map((person): KinEngineSightPerson => ({
    id: person.id,
    name: person.name,
    self: person.id === asker.person.personId,
    owner: person.owner,
    why: whyPersonSees(company, state, asker.who, person, rec),
  }));
  // Owners first, then self, then alphabetical by name.
  seen.sort(
    (a, b) =>
      Number(b.owner) - Number(a.owner) ||
      Number(b.self) - Number(a.self) ||
      a.name.localeCompare(b.name),
  );
  return { record: recordId, people: seen };
});

/** The standing records whose sight hangs on this one. */
const loadDependents = Effect.fn("SpaceLive.loadDependents")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  parent: { readonly rid: number; readonly rec: Rec },
  loader: Loader,
) {
  const ids: Array<string> = [];
  for (const kind of Object.keys(c.kinds)) {
    const climbs = reaches(climbsFrom(c, kind), parent.rec.kind);
    for (const { id } of yield* recordsBelow(catalog, kind, climbs, [parent.rid]))
      if (id !== parent.rec.id) ids.push(id);
  }
  if (ids.length > 0) yield* loadSightRecords(org, c, catalog, ids, loader);
  return ids;
});

/**
 * E14: Before a change runs, computes who would lose sight (or gain sight) of the affected records,
 * strictly read-only and never naming people the caller may not already know.
 */
export const previewSightChange = Effect.fn("SpaceLive.sightChange")(function* (
  asker: SpaceAsker,
  commands: ReadonlyArray<KinEngineCommand>,
): Effect.fn.Return<
  KinEngineSightChangeResult,
  KinChatError | import("effect/sql/SqlError").SqlError,
  SqlClient.SqlClient
> {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const { c } = company;
  const catalog = yield* readCatalog(asker.org);
  const cmds = commands as ReadonlyArray<Cmd>;
  const loader = new Loader(sql, asker.org, c, catalog, asker.who);
  yield* Effect.gen(() => loader.load(cmds));
  // Load sight graphs for all existing target records and their direct dependents.
  const existingTargets = cmds.flatMap((cmd) => (cmd.do === "add" ? [] : [cmd.id]));
  if (existingTargets.length > 0) {
    yield* loadSightRecords(asker.org, c, catalog, existingTargets, loader);
  }
  const dependentsByParent = new Map<string, ReadonlyArray<string>>();
  for (const targetId of existingTargets) {
    const loaded = loader.recs.get(targetId);
    if (!loaded) continue;
    const children = yield* loadDependents(asker.org, c, catalog, loaded, loader);
    if (children.length > 0) dependentsByParent.set(targetId, children);
  }
  const counters = yield* sql<{ name: string; n: number }>`
    SELECT name, n FROM kin_engine_counters WHERE org_id = ${asker.org}`;
  const facts = yield* companyFacts(asker.org);
  const beforeState: State = {
    ...stateFromLoader(c, loader, asker.today, asker.now, facts),
    n: Object.fromEntries(counters.map((one) => [one.name, one.n])),
  };
  const answer = decide(c, beforeState, asker.who, cmds);
  if ("no" in answer) {
    return { loses: [], gains: [], refused: answer.no };
  }
  if ("ask" in answer) {
    return { loses: [], gains: [], refused: "This looks the same as one that is already there." };
  }
  for (const { kind } of answer.wrote) {
    const paused = isPausedFor(company, asker.who, kind);
    if (paused !== undefined)
      return {
        loses: [],
        gains: [],
        refused: `${paused} is paused, so nothing in it changes until an owner turns it back on.`,
      };
  }
  const afterState = answer.state;
  const callerBefore = eyes(c, beforeState, asker.who);
  const people = yield* knownPeople(asker);
  const loses: Array<KinEngineSightMove> = [];
  const gains: Array<KinEngineSightMove> = [];

  const byId = (state: State) =>
    new Map(Object.values(state.by).flatMap((recs) => recs.map((rec) => [rec.id, rec] as const)));
  const was = byId(beforeState);
  const willBe = byId(afterState);
  const wrote = new Set(answer.wrote.map((rec) => rec.id));
  const sees = (at: Eyes, rec: Rec) => !rec.undone && (!at.see || at.see(rec));
  const viewers = people.map((person) => {
    const who: Who = { id: person.id, owner: person.owner, roles: person.roles };
    return { person, before: eyes(c, beforeState, who), after: eyes(c, afterState, who) };
  });

  for (const afterRec of answer.wrote) {
    const beforeRec = was.get(afterRec.id);
    // Never say anything of a record the caller couldn't open.
    if (!beforeRec || !sees(callerBefore, beforeRec)) continue;
    const below = (dependentsByParent.get(afterRec.id) ?? []).flatMap((id) => {
      const before = was.get(id);
      const after = willBe.get(id);
      return before && after && !wrote.has(id) && sees(callerBefore, before)
        ? [{ before, after }]
        : [];
    });
    for (const { person, before, after } of viewers) {
      const move = (rec: Rec, state: State, also: number): KinEngineSightMove => ({
        personId: person.id,
        name: person.name,
        self: person.id === asker.person.personId,
        recordId: rec.id,
        recordTitle: "",
        kind: rec.kind,
        why: whyPersonSees(company, state, asker.who, person, rec),
        ...(also > 0 ? { alsoCount: also } : {}),
      });
      const lost = below.filter((one) => sees(before, one.before) && !sees(after, one.after));
      const sawIt = sees(before, beforeRec);
      const seesIt = sees(after, afterRec);
      if (sawIt && !seesIt) {
        loses.push(move(beforeRec, beforeState, lost.length));
        continue;
      }
      if (!sawIt && seesIt) gains.push(move(afterRec, afterState, 0));
      // They keep this one, or never had it, and still lose what hangs on it.
      if (lost[0]) loses.push(move(lost[0].before, beforeState, lost.length - 1));
    }
  }
  const viewer = yield* openViewer(asker, company);
  const titles = yield* viewer.titles([...loses, ...gains].map((one) => one.recordId));
  const titled = (moves: ReadonlyArray<KinEngineSightMove>) =>
    moves.map((one) => ({ ...one, recordTitle: titles.get(one.recordId) ?? one.recordId }));
  return { loses: titled(loses), gains: titled(gains) };
});
