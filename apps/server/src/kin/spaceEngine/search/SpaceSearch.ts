import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinChatError,
  type KinEngineQuickAddInput,
  type KinEngineQuickAddResult,
  type KinEngineResolveKeyInput,
  type KinEngineResolveKeyResult,
  type KinEngineSearchHit,
  type KinEngineSearchInput,
  type KinEngineSearchResult,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { mentioned, titleOf } from "../service/shapes.ts";
import { SpaceEngine, type SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { RawRow } from "../types.ts";
import { registerRecordKey, shortKeyOf } from "./keys.ts";
import { drawQuickAdd } from "./quickAdd.ts";
import { matchedWordsForPerson, parseSearchQuery, verifyAndScore } from "./rank.ts";
import { runSqlResolveKey, runSqlSearch } from "./sqlSearch.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

export class SpaceSearch extends Context.Service<
  SpaceSearch,
  {
    readonly search: (people: People, input: KinEngineSearchInput) => Answer<KinEngineSearchResult>;
    readonly quickAdd: (
      people: People,
      input: KinEngineQuickAddInput,
    ) => Answer<KinEngineQuickAddResult>;
    readonly resolveKey: (
      people: People,
      input: KinEngineResolveKeyInput,
    ) => Answer<KinEngineResolveKeyResult>;
    readonly registerKey: (orgId: KinOrgId, recordId: string, key: string) => Answer<boolean>;
  }
>()("t3/kin/spaceEngine/search/SpaceSearch") {}

const isChatError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space search failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  /** Whether this org has live tables in SQLite (vs. an in-memory test store). */
  const hasSqlTables = (org: string) =>
    sql<{ ok: number }>`SELECT 1 AS ok FROM kin_engine_spaces WHERE org_id = ${org} LIMIT 1`.pipe(
      Effect.map((rows) => rows.length > 0),
    );

  const memorySearch = Effect.fn("SpaceSearch.memorySearch")(function* (
    one: SpaceAsker,
    input: Omit<KinEngineSearchInput, "orgId">,
  ) {
    const query = parseSearchQuery(input.text);
    if (query.raw === "") return { hits: [], more: false } satisfies KinEngineSearchResult;
    const company = yield* one.store.company(one.org);
    const { c } = company;
    const outlines = outlinesFor(company);
    const rights = rightsOf(c, one.who);
    const limit = Math.min(100, Math.max(1, input.limit ?? 20));
    const includeDone = input.includeDone ?? true;

    const peopleRows = yield* sql<{ id: string; name: string; handle: string }>`
      SELECT person_id AS id, display_name AS name, handle AS handle FROM kin_people
        WHERE org_id = ${one.org}
      UNION ALL
      SELECT agent_id AS id, display_name AS name, '' AS handle FROM kin_agents
        WHERE org_id = ${one.org}`;
    const peopleMap = new Map(peopleRows.map((p) => [p.id, p.name]));
    const matchedPeople = new Map<
      string,
      { readonly name: string; readonly words: ReadonlySet<string> }
    >();
    for (const person of peopleRows) {
      const words = matchedWordsForPerson(person, query.normWords);
      if (words.length > 0)
        matchedPeople.set(person.id, { name: person.name, words: new Set(words) });
    }

    const spaceByKind = new Map<string, { readonly space: string; readonly name: string }>();
    for (const outline of outlines)
      for (const kind of outline.kinds)
        spaceByKind.set(kind, { space: outline.space, name: outline.name });

    const allRows: Array<RawRow> = [];
    for (const kind of Object.keys(c.kinds)) {
      if (!rights.opens(kind)) continue;
      if (input.space !== undefined && spaceByKind.get(kind)?.space !== input.space) continue;
      const answer = yield* one.store.list(one.org, one.who, { kind, size: 500 });
      if (answer !== undefined) allRows.push(...answer.rows);
    }

    const { records } = mentioned(c, allRows);
    const titles = yield* one.store.titles(one.org, one.who, [...records]);
    const lookup = { titles, people: peopleMap, home: one.home ?? KIN_DEFAULT_HOME_CURRENCY };
    const now = one.now ?? `${one.today}T00:00`;

    const scored: Array<KinEngineSearchHit> = [];
    for (const row of allRows) {
      const space = spaceByKind.get(row.kind);
      if (space === undefined) continue;
      const hit = verifyAndScore({
        c,
        row,
        space,
        lookup,
        query,
        matchedPeople,
        me: one.who.id,
        now,
        includeDone,
      });
      if (hit !== undefined) scored.push(hit);
    }
    scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return {
      hits: scored.slice(0, limit),
      more: scored.length > limit,
    } satisfies KinEngineSearchResult;
  });

  const memoryResolveKey = Effect.fn("SpaceSearch.memoryResolveKey")(function* (
    one: SpaceAsker,
    key: string,
  ) {
    const trimmed = key.trim();
    if (trimmed === "") return { found: null } satisfies KinEngineResolveKeyResult;
    const company = yield* one.store.company(one.org);
    const { c } = company;
    const outlines = outlinesFor(company);
    const rights = rightsOf(c, one.who);
    const spaceByKind = new Map<string, { readonly space: string; readonly name: string }>();
    for (const outline of outlines)
      for (const kind of outline.kinds)
        spaceByKind.set(kind, { space: outline.space, name: outline.name });

    let found =
      (yield* one.store.record(one.org, one.who, trimmed)) ??
      (yield* one.store.record(one.org, one.who, trimmed.toLowerCase()));
    if (found === undefined) {
      const lower = trimmed.toLowerCase();
      for (const kind of Object.keys(c.kinds)) {
        if (!rights.opens(kind)) continue;
        const hasSerial = Object.values(c.kinds[kind]!.fields).some((f) => f.d.type === "serial");
        if (!hasSerial) continue;
        const list = yield* one.store.list(one.org, one.who, { kind, size: 500 });
        found = list?.rows.find((row) =>
          Object.values(c.kinds[kind]!.fields).some(
            (f) =>
              f.d.type === "serial" &&
              typeof row.cells[f.name] === "string" &&
              (row.cells[f.name] as string).trim().toLowerCase() === lower,
          ),
        );
        if (found !== undefined) break;
      }
    }
    if (found === undefined) return { found: null } satisfies KinEngineResolveKeyResult;
    const space = spaceByKind.get(found.kind);
    if (space === undefined) return { found: null } satisfies KinEngineResolveKeyResult;
    const lookup = {
      titles: new Map<string, string>(),
      people: new Map<string, string>(),
      home: one.home ?? KIN_DEFAULT_HOME_CURRENCY,
    };
    return {
      found: {
        id: found.id,
        key: shortKeyOf(c, found),
        space: space.space,
        spaceName: space.name,
        kind: found.kind,
        kindLabel: kindWords(found.kind, c.kinds[found.kind]!.d as never).one,
        title: titleOf(c, found, lookup),
        rev: found.rev,
      },
    } satisfies KinEngineResolveKeyResult;
  });

  const search = Effect.fn("SpaceSearch.search")(
    function* (people: People, input: KinEngineSearchInput) {
      const one = yield* engine.asker(people, input.orgId);
      const { orgId: _, ...rest } = input;
      if (yield* hasSqlTables(one.org)) {
        const company = yield* one.store.company(one.org);
        return yield* runSqlSearch(
          {
            org: one.org,
            company,
            who: one.who,
            moment: one.now ?? `${one.today}T00:00`,
            home: one.home ?? KIN_DEFAULT_HOME_CURRENCY,
          },
          rest,
        );
      }
      return yield* memorySearch(one, rest);
    },
    settled,
    withSql,
  );

  const quickAdd = Effect.fn("SpaceSearch.quickAdd")(
    function* (people: People, input: KinEngineQuickAddInput) {
      const one = yield* engine.asker(people, input.orgId);
      const { orgId: _, ...rest } = input;
      return yield* drawQuickAdd(one, rest);
    },
    settled,
    withSql,
  );

  const resolveKey = Effect.fn("SpaceSearch.resolveKey")(
    function* (people: People, input: KinEngineResolveKeyInput) {
      const one = yield* engine.asker(people, input.orgId);
      if (yield* hasSqlTables(one.org)) {
        const company = yield* one.store.company(one.org);
        const found = yield* runSqlResolveKey(
          {
            org: one.org,
            company,
            who: one.who,
            moment: one.now ?? `${one.today}T00:00`,
            home: one.home ?? KIN_DEFAULT_HOME_CURRENCY,
          },
          input.key,
        );
        return { found };
      }
      return yield* memoryResolveKey(one, input.key);
    },
    settled,
    withSql,
  );

  const registerKey = Effect.fn("SpaceSearch.registerKey")(
    function* (orgId: KinOrgId, recordId: string, key: string) {
      return yield* registerRecordKey(orgId, recordId, key);
    },
    settled,
    withSql,
  );

  return SpaceSearch.of({ search, quickAdd, resolveKey, registerKey });
});

export const layer = Layer.effect(SpaceSearch, make);
