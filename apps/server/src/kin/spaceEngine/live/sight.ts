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
import { decide, empty, eyes, find, kindOfId, run, type Rec, type State } from "../engine.ts";
import { ANY, type C, type Node } from "../lang.ts";
import { heldIn } from "../roles.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords, labelOf, readable } from "../service/words.ts";
import { allReads, canHave, topKind } from "../sight.ts";
import { Query } from "../sql.ts";
import { columnOf, namesOf, readCatalog, tableOf, type Catalog } from "../store/catalog.ts";
import { Loader } from "../store/load.ts";
import type { Cmd, Who } from "../types.ts";

const MAX_DEPENDENTS = 200;
const notTheirs = new KinChatError({ reason: "not_found", message: "You can't open this." });

interface ActivePerson {
  readonly id: string;
  readonly name: string;
  readonly owner: boolean;
  readonly access: string;
  readonly roles: ReadonlyArray<string>;
}

/** Active company people the caller may already know, respecting `kin_reach_limits`. */
const knownPeople = Effect.fn("SpaceLive.knownPeople")(function* (asker: SpaceAsker) {
  const sql = yield* SqlClient.SqlClient;
  const orgId = asker.orgId;
  const rows = yield* sql<{ id: string; name: string; access: string }>`
    SELECT person_id AS id, display_name AS name, ${sql.literal(accessSql("kin_people"))} AS access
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
  const roleRows = yield* sql<{ person: string; space: string; role: string }>`
    SELECT r.person, r.space, r.role
    FROM kin_engine_roles r JOIN kin_engine_spaces s
      ON s.org_id = r.org_id AND s.space = r.space
    WHERE r.org_id = ${orgId}
    ORDER BY r.person, r.space, r.role`;
  const byPerson = new Map<string, Array<string>>();
  for (const row of roleRows) {
    const held = byPerson.get(row.person) ?? [];
    held.push(heldIn(row.space, row.role));
    byPerson.set(row.person, held);
  }
  return rows
    .filter((row) => !apart.has(row.id))
    .map((row): ActivePerson => ({
      id: row.id,
      name: row.name,
      owner: row.access === "owner" || row.access === "co_owner",
      access: row.access,
      roles: byPerson.get(row.id) ?? [],
    }));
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
  yield* Effect.gen(() => active.ensure(seedIds));
  const queue = [...seedIds];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const loaded = active.recs.get(id);
    if (!loaded) continue;
    const { rec } = loaded;
    const k = c.kinds[rec.kind];
    if (!k) continue;
    const nextIds: Array<string> = [];
    const addLinkValue = (value: unknown) => {
      if (typeof value === "string") nextIds.push(value);
      else if (Array.isArray(value)) {
        for (const item of value) if (typeof item === "string") nextIds.push(item);
      }
    };
    for (const link of k.follows) addLinkValue(rec.f[link]);
    if (k.part) addLinkValue(rec.f[k.part.field]);
    // Also follow every `up` link read by ANY role's `see:` on this kind.
    const top = topKind(c, rec.kind);
    for (const grants of Object.values(c.roles)) {
      const grant = grants[top];
      if (!grant?.see) continue;
      for (const read of allReads(c, grant.see, top)) {
        const first = read.steps[0];
        if (first && "up" in first) addLinkValue(rec.f[first.up]);
      }
    }
    if (nextIds.length > 0) {
      yield* Effect.gen(() => active.ensure(nextIds));
      for (const next of nextIds) if (!seen.has(next)) queue.push(next);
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
const stateFromLoader = (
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
  const held = c.kinds[kind]?.fields[field];
  return held ? labelOf(field, held.d as never) : readable(field);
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
    if (!canHave(c, caller, target.kind, target.name)) return undefined;
    const label = fieldLabel(c, target.kind, target.name);
    return plural ? `In ${label}` : label;
  }
  if (target.op === "via") {
    if (!canHave(c, caller, rec.kind, target.link)) return undefined;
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
  const matchingRoles = person.roles.flatMap((held) => {
    const grant = c.roles[held]?.[top];
    return grant && grants.includes(grant) ? [{ held, grant }] : [];
  });
  for (const { grant } of matchingRoles) {
    if (grant.see) {
      const specific = matchedSeeReason(c, state, caller, personWho, rec, grant.see);
      if (specific) return specific;
    }
  }
  const first = matchingRoles[0];
  if (first) {
    const slash = first.held.indexOf("/");
    const space = slash === -1 ? k.space : first.held.slice(0, slash);
    const role = slash === -1 ? first.held : first.held.slice(slash + 1);
    const spaceName = spaceNameOf(company, space);
    if (!first.grant.see) {
      const many = kindWords(top, c.kinds[top]!.d as never).many.toLowerCase();
      return `Sees all ${many} (${readable(role)})`;
    }
    return `${readable(role)} in ${spaceName}`;
  }
  return `Role in ${spaceNameOf(company, k.space)}`;
};

const recordTitleIn = (c: C, caller: Who, rec: Rec): string => {
  const titleField = c.kinds[rec.kind]?.d.title;
  if (!titleField || !canHave(c, caller, rec.kind, titleField)) return rec.id;
  const raw = rec.f[titleField];
  return typeof raw === "string" || typeof raw === "number" ? String(raw) : rec.id;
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
  const names = namesOf(catalog);
  const sql = yield* SqlClient.SqlClient;
  const codes = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
      WHERE org_id = ${asker.org} ORDER BY code`).map((one) => one.code);
  const moment = asker.now ?? `${asker.today}T00:00`;
  const facts = yield* companyFacts(asker.org);
  const loader = yield* loadSightRecords(asker.org, c, catalog, [recordId]);
  const state = stateFromLoader(c, loader, asker.today, asker.now, facts);
  const rec = find(state, recordId);
  if (!rec || rec.undone) return yield* notTheirs;
  const people = yield* knownPeople(asker);
  const seen: Array<KinEngineSightPerson> = [];
  for (const person of people) {
    const candidateWho: Who = { id: person.id, owner: person.owner, roles: person.roles };
    if (!person.owner) {
      // Verify sight through the store's own viewer SQL so down-step `see:` formulas match 100%.
      const opens = person.roles.some((role) => c.roles[role]?.[topKind(c, kind)] !== undefined);
      if (!opens) continue;
      const asked = new Query(c, names, candidateWho, moment, codes, facts).records(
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
    seen.push({
      id: person.id,
      name: person.name,
      self: person.id === asker.person.personId,
      owner: person.owner,
      why: whyPersonSees(company, state, asker.who, person, rec),
    });
  }
  // Owners first, then self, then alphabetical by name.
  seen.sort(
    (a, b) =>
      Number(b.owner) - Number(a.owner) ||
      Number(b.self) - Number(a.self) ||
      a.name.localeCompare(b.name),
  );
  return { record: recordId, people: seen };
});

/** Finds child records whose visibility (`follows`, `part`, or role `see:`) depends on `parentRec`. */
const loadDirectDependents = Effect.fn("SpaceLive.loadDirectDependents")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  parentId: string,
  parentRid: number,
  parentKind: string,
  loader: Loader,
) {
  const sql = yield* SqlClient.SqlClient;
  const childIds: Array<string> = [];
  for (const [childKind, k] of Object.entries(c.kinds)) {
    const depFields = new Set<string>();
    for (const f of k.follows) {
      const ty = k.fields[f]?.ty;
      if (ty && (ty.t === "link" || ty.t === "links") && (ty.to === parentKind || ty.to === ANY)) {
        depFields.add(f);
      }
    }
    if (k.part && k.part.to === parentKind) depFields.add(k.part.field);
    const top = topKind(c, childKind);
    for (const grants of Object.values(c.roles)) {
      const grant = grants[top];
      if (!grant?.see) continue;
      for (const read of allReads(c, grant.see, top)) {
        const first = read.steps[0];
        if (first && "up" in first && (first.to === parentKind || first.to === ANY)) {
          depFields.add(first.up);
        }
      }
    }
    if (depFields.size === 0) continue;
    const table = catalog.get(childKind);
    if (!table) continue;
    for (const fieldName of depFields) {
      const col = table.live.get(fieldName);
      if (!col || col.holds !== "link") continue;
      const rows = yield* sql.unsafe<{ id: string }>(
        `SELECT i.id FROM ${tableOf(table.kind)} t
         JOIN kin_engine_ids i ON i.rid = t.rid
         WHERE t.${columnOf(col.field)} = ? AND t.gone_at IS NULL
         LIMIT ?`,
        [parentRid, MAX_DEPENDENTS],
      );
      for (const row of rows) {
        if (row.id !== parentId) childIds.push(row.id);
      }
    }
  }
  if (childIds.length > 0) {
    yield* loadSightRecords(org, c, catalog, childIds, loader);
  }
  return childIds;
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
    const children = yield* loadDirectDependents(
      asker.org,
      c,
      catalog,
      targetId,
      loaded.rid,
      loaded.rec.kind,
      loader,
    );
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
    return { loses: [], gains: [] };
  }
  const afterState = answer.state;
  const callerBefore = eyes(c, beforeState, asker.who);
  const people = yield* knownPeople(asker);
  const loses: Array<KinEngineSightMove> = [];
  const gains: Array<KinEngineSightMove> = [];

  for (const afterRec of answer.wrote) {
    const beforeRec = find(beforeState, afterRec.id);
    if (!beforeRec || beforeRec.undone) continue;
    // Never analyze a record the caller couldn't open.
    if (callerBefore.see && !callerBefore.see(beforeRec)) continue;
    const title = recordTitleIn(c, asker.who, beforeRec);
    const deps = (dependentsByParent.get(afterRec.id) ?? []).filter((depId) => {
      const depBefore = find(beforeState, depId);
      return (
        depBefore !== undefined &&
        !depBefore.undone &&
        (!callerBefore.see || callerBefore.see(depBefore))
      );
    });
    for (const person of people) {
      const who: Who = { id: person.id, owner: person.owner, roles: person.roles };
      const beforeAt = eyes(c, beforeState, who);
      const afterAt = eyes(c, afterState, who);
      const sawBefore =
        !beforeRec.undone && (person.owner || !beforeAt.see || beforeAt.see(beforeRec));
      const seesAfter = !afterRec.undone && (person.owner || !afterAt.see || afterAt.see(afterRec));
      if (sawBefore && !seesAfter) {
        let alsoLost = 0;
        for (const depId of deps) {
          const db = find(beforeState, depId);
          const da = find(afterState, depId);
          if (
            db &&
            da &&
            (person.owner || !beforeAt.see || beforeAt.see(db)) &&
            !person.owner &&
            afterAt.see &&
            !afterAt.see(da)
          ) {
            alsoLost += 1;
          }
        }
        loses.push({
          personId: person.id,
          name: person.name,
          self: person.id === asker.person.personId,
          recordId: afterRec.id,
          recordTitle: title,
          kind: afterRec.kind,
          why: whyPersonSees(company, beforeState, asker.who, person, beforeRec),
          ...(alsoLost > 0 ? { alsoCount: alsoLost } : {}),
        });
      } else if (!sawBefore && seesAfter) {
        gains.push({
          personId: person.id,
          name: person.name,
          self: person.id === asker.person.personId,
          recordId: afterRec.id,
          recordTitle: title,
          kind: afterRec.kind,
          why: whyPersonSees(company, afterState, asker.who, person, afterRec),
        });
      } else if (!sawBefore && !seesAfter) {
        // Even if the person never saw the parent record, hiding the parent can hide linked records they did see.
        for (const depId of deps) {
          const db = find(beforeState, depId);
          const da = find(afterState, depId);
          if (
            db &&
            da &&
            (person.owner || !beforeAt.see || beforeAt.see(db)) &&
            !person.owner &&
            afterAt.see &&
            !afterAt.see(da)
          ) {
            loses.push({
              personId: person.id,
              name: person.name,
              self: person.id === asker.person.personId,
              recordId: db.id,
              recordTitle: recordTitleIn(c, asker.who, db),
              kind: db.kind,
              why: whyPersonSees(company, beforeState, asker.who, person, db),
            });
          }
        }
      }
    }
  }
  return { loses, gains };
});
