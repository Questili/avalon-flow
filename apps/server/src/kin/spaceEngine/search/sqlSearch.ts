import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type {
  KinEngineResolvedKey,
  KinEngineSearchHit,
  KinEngineSearchInput,
  KinEngineSearchResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { kindOfId } from "../engine.ts";
import { walk, type C, type Node } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { mentioned, titleOf } from "../service/shapes.ts";
import { kindWords } from "../service/words.ts";
import { Query } from "../sql.ts";
import { toRow, type Row } from "../store/answers.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import type { Company, RawRow, Who } from "../types.ts";
import { hasKeysTable, normalizeKey, prefixEnd, shortKeyOf } from "./keys.ts";
import { matchedWordsForPerson, parseSearchQuery, verifyAndScore } from "./rank.ts";

const DEFAULT_LIMIT = 20;

export interface SqlSearchContext {
  readonly org: string;
  readonly company: Company;
  readonly who: Who;
  readonly moment: string;
  readonly home: string;
}

type Candidate = {
  ftsRank?: number;
  aliasKey?: string;
};

const addCandidate = (
  byKind: Map<string, Map<number, Candidate>>,
  kind: string,
  rid: number,
  info: Candidate = {},
) => {
  let held = byKind.get(kind);
  if (held === undefined) byKind.set(kind, (held = new Map()));
  const prev = held.get(rid);
  if (prev === undefined) {
    held.set(rid, { ...info });
    return;
  }
  if (info.ftsRank !== undefined && (prev.ftsRank === undefined || info.ftsRank < prev.ftsRank))
    prev.ftsRank = info.ftsRank;
  if (info.aliasKey !== undefined && prev.aliasKey === undefined) prev.aliasKey = info.aliasKey;
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** Plain fields, stage, and values needed for done/late, skipping unrelated aggregate values. */
const searchColumns = (c: C, kind: string): ReadonlyArray<string> => {
  const k = c.kinds[kind]!;
  const names = new Set<string>(Object.keys(k.fields));
  if (k.stages.length > 0) names.add("stage");
  const addRefs = (node: Node | undefined) => {
    if (node === undefined) return;
    walk(node, (one) => {
      if (one.op === "value" && one.kind === kind) names.add(one.name);
    });
  };
  addRefs(k.done);
  for (const wait of k.waits) {
    addRefs(wait.until);
    addRefs(wait.while);
  }
  return [...names];
};

const loadPeople = Effect.fn("SpaceSearch.loadPeople")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ id: string; name: string; handle: string }>`
    SELECT person_id AS id, display_name AS name, handle AS handle FROM kin_people
      WHERE org_id = ${org}
    UNION ALL
    SELECT agent_id AS id, display_name AS name, '' AS handle FROM kin_agents
      WHERE org_id = ${org}`;
});

const ftsPhrase = (words: ReadonlyArray<string>) =>
  words.map((word) => `"${word.replaceAll('"', "")}"*`).join(" ");

/**
 * Fast ranked search across every live Space using SQLite FTS5 (`kin_engine_words`), short-key
 * indexes (`kin_engine_ids`, `kin_engine_keys`), and person fields, hydrated through viewer SQL.
 */
export const runSqlSearch = Effect.fn("SpaceSearch.runSqlSearch")(function* (
  ctx: SqlSearchContext,
  input: Omit<KinEngineSearchInput, "orgId">,
): Effect.fn.Return<KinEngineSearchResult, SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const query = parseSearchQuery(input.text);
  if (query.raw === "") return { hits: [], more: false };

  const limit = Math.min(100, Math.max(1, input.limit ?? DEFAULT_LIMIT));
  const includeDone = input.includeDone ?? true;

  return yield* NodeSqliteClient.readOnly(
    sql.withTransaction(
      Effect.gen(function* () {
        const catalog: Catalog = yield* readCatalog(ctx.org);
        if (catalog.size === 0) return { hits: [], more: false };

        const { c } = ctx.company;
        const outlines = outlinesFor(ctx.company);
        const rights = rightsOf(c, ctx.who);
        const spaceByKind = new Map<string, { readonly space: string; readonly name: string }>();
        for (const outline of outlines)
          for (const kind of outline.kinds)
            spaceByKind.set(kind, { space: outline.space, name: outline.name });

        const openKinds = Object.keys(c.kinds).filter((kind) => {
          if (!catalog.has(kind) || !rights.opens(kind)) return false;
          if (input.space !== undefined && spaceByKind.get(kind)?.space !== input.space)
            return false;
          return true;
        });
        if (openKinds.length === 0) return { hits: [], more: false };

        const kindByNum = new Map<number, string>();
        for (const kind of openKinds) kindByNum.set(catalog.get(kind)!.kind, kind);

        const names = namesOf(catalog);
        const usedCurrencies = yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
          WHERE org_id = ${ctx.org} ORDER BY code`;
        const codes = usedCurrencies.map((one) => one.code);
        const makeQuery = () => new Query(c, names, ctx.who, ctx.moment, codes);
        const keysTableReady = yield* hasKeysTable();

        const peopleRows = yield* loadPeople(ctx.org);
        const peopleMap = new Map(peopleRows.map((one) => [one.id, one.name]));
        const matchedPeople = new Map<
          string,
          { readonly name: string; readonly words: ReadonlySet<string> }
        >();
        if (query.normWords.length > 0) {
          for (const person of peopleRows) {
            const words = matchedWordsForPerson(person, query.normWords);
            if (words.length > 0)
              matchedPeople.set(person.id, { name: person.name, words: new Set(words) });
          }
        }

        const byKind = new Map<string, Map<number, Candidate>>();

        // 1. Exact and prefix record-id matches via kin_engine_ids(org_id, id).
        const idLower = query.raw.toLowerCase();
        const idRows = idLower.includes(":")
          ? yield* sql<{ rid: number; kind: number }>`SELECT rid, kind FROM kin_engine_ids
              WHERE org_id = ${ctx.org} AND id >= ${idLower} AND id < ${prefixEnd(idLower)}
              LIMIT 40`
          : yield* sql<{ rid: number; kind: number }>`SELECT rid, kind FROM kin_engine_ids
              WHERE org_id = ${ctx.org} AND (id = ${query.raw} OR id = ${idLower})
              LIMIT 20`;
        for (const row of idRows) {
          const kind = kindByNum.get(row.kind);
          if (kind !== undefined) addCandidate(byKind, kind, row.rid);
        }

        // 2. Exact and prefix short-key alias matches via kin_engine_keys(org_id, key).
        if (keysTableReady) {
          const keyUpper = normalizeKey(query.raw);
          const aliasRows = yield* sql<{ rid: number; kind: number; key: string }>`
            SELECT k.rid, i.kind, k.key
            FROM kin_engine_keys k
            JOIN kin_engine_ids i ON i.rid = k.rid
            WHERE k.org_id = ${ctx.org} AND k.key >= ${keyUpper} AND k.key < ${prefixEnd(keyUpper)}
            LIMIT 40`;
          for (const row of aliasRows) {
            const kind = kindByNum.get(row.kind);
            if (kind !== undefined) addCandidate(byKind, kind, row.rid, { aliasKey: row.key });
          }
        }

        // 3. FTS5 search over all viewer-readable text/texts/serial fields across openable kinds.
        const fieldClauses: Array<string> = [];
        const fieldParams: Array<number> = [];
        for (const kind of openKinds) {
          const table = catalog.get(kind)!;
          const allowedFields: Array<number> = [];
          for (const field of Object.values(c.kinds[kind]!.fields)) {
            if (field.ty.t !== "text" && field.ty.t !== "texts") continue;
            if (!rights.reads(kind, field.name)) continue;
            const col = table.live.get(field.name);
            if (col !== undefined) allowedFields.push(col.field);
          }
          if (allowedFields.length === 0) continue;
          fieldClauses.push(
            `(w.kind = ? AND w.field IN (${allowedFields.map(() => "?").join(", ")}))`,
          );
          fieldParams.push(table.kind, ...allowedFields);
        }

        const ftsCap = Math.min(400, Math.max(limit * 8, 120));
        const runFts = Effect.fnUntraced(function* (words: ReadonlyArray<string>, cap: number) {
          if (words.length === 0 || fieldClauses.length === 0) return [];
          const match = ftsPhrase(words);
          return yield* sql.unsafe<{ rid: number; kind: number; rank: number }>(
            `SELECT w.rid, w.kind, bm25(kin_engine_words) AS rank
             FROM kin_engine_words
             JOIN kin_engine_words_of w ON w.word_id = kin_engine_words.rowid
             WHERE kin_engine_words MATCH ?
               AND w.org_id = ?
               AND (${fieldClauses.join(" OR ")})
             ORDER BY bm25(kin_engine_words)
             LIMIT ?`,
            [match, ctx.org, ...fieldParams, cap],
          );
        });

        if (query.words.length > 0 && fieldClauses.length > 0) {
          const sameField = yield* runFts(query.words, ftsCap);
          for (const row of sameField) {
            const kind = kindByNum.get(row.kind);
            if (kind !== undefined) addCandidate(byKind, kind, row.rid, { ftsRank: row.rank });
          }

          // Cross-field AND: when query has multiple words spread across different readable fields.
          if (query.words.length > 1 && sameField.length < limit * 2) {
            let shared: Map<number, { kind: number; rank: number }> | undefined;
            for (const word of query.words) {
              const hits = yield* runFts([word], 500);
              const next = new Map<number, { kind: number; rank: number }>();
              for (const row of hits) {
                const prev = next.get(row.rid);
                if (prev === undefined || row.rank < prev.rank)
                  next.set(row.rid, { kind: row.kind, rank: row.rank });
              }
              if (shared === undefined) {
                shared = next;
              } else {
                for (const [rid, entry] of shared) {
                  const other = next.get(rid);
                  if (other === undefined) shared.delete(rid);
                  else entry.rank += other.rank;
                }
              }
              if (shared.size === 0) break;
            }
            if (shared !== undefined) {
              for (const [rid, entry] of shared) {
                const kind = kindByNum.get(entry.kind);
                if (kind !== undefined) addCandidate(byKind, kind, rid, { ftsRank: entry.rank });
              }
            }
          }

          // Combined person + text query (e.g. "Zoya banner"): also fetch FTS hits for non-person words.
          if (matchedPeople.size > 0 && query.words.length > 1) {
            const personWords = new Set<string>();
            for (const one of matchedPeople.values()) for (const w of one.words) personWords.add(w);
            const restWords = query.words.filter((_, i) => !personWords.has(query.normWords[i]!));
            if (restWords.length > 0 && restWords.length < query.words.length) {
              for (const row of yield* runFts(restWords, ftsCap)) {
                const kind = kindByNum.get(row.kind);
                if (kind !== undefined) addCandidate(byKind, kind, row.rid, { ftsRank: row.rank });
              }
            }
          }
        }

        // 4. Person field search across openable kinds (viewer-readable person/people fields only).
        if (matchedPeople.size > 0) {
          const personIds = [...matchedPeople.keys()].slice(0, 40);
          const perKindCap = Math.min(120, Math.max(limit * 3, 40));
          for (const kind of openKinds) {
            const fields = Object.values(c.kinds[kind]!.fields).filter(
              (f) => (f.ty.t === "person" || f.ty.t === "people") && rights.reads(kind, f.name),
            );
            if (fields.length === 0) continue;
            const q = makeQuery();
            const a = q.alias();
            const predicates = fields.map((field) => {
              const col = `${a}.${names.column(kind, field.name)}`;
              if (field.ty.t === "person")
                return `${col} IN (${personIds.map((id) => q.bind(id)).join(", ")})`;
              return `(${personIds
                .map((id) => `${col} LIKE ${q.bind(`%"${escapeLike(id)}"%`)} ESCAPE '\\'`)
                .join(" OR ")})`;
            });
            const mine = ctx.who.owner ? undefined : ({ id: "shown", only: new Map() } as const);
            const stmt = q.done(
              `SELECT ${a}.rid AS rid FROM ${names.table(kind)} ${a}
               WHERE ${q.live(kind, a, mine)} AND (${predicates.join(" OR ")})
               LIMIT ${q.bind(perKindCap)}`,
            );
            const found = yield* sql.unsafe<{ rid: number }>(
              stmt.text,
              stmt.values as ReadonlyArray<unknown>,
            );
            for (const row of found) addCandidate(byKind, kind, row.rid);
          }
        }

        if (byKind.size === 0) return { hits: [], more: false };

        // 5. Hydrate every candidate strictly through viewer SQL (`Query.records`).
        const hydrated: Array<{
          readonly rid: number;
          readonly row: RawRow;
          readonly info: Candidate;
        }> = [];
        for (const [kind, candidates] of byKind) {
          const rids = [...candidates.keys()];
          if (rids.length === 0) continue;
          const asked = makeQuery().records(kind, { rids }, searchColumns(c, kind));
          const rawRows = yield* sql.unsafe<Row>(
            asked.text,
            asked.values as ReadonlyArray<unknown>,
          );
          for (const raw of rawRows) {
            const parsed = toRow(c, ctx.who, kind, asked, raw);
            const info = candidates.get(parsed.rid);
            if (info !== undefined) hydrated.push({ rid: parsed.rid, row: parsed.row, info });
          }
        }
        if (hydrated.length === 0) return { hits: [], more: false };

        // Fill alias keys for any hydrated rows that have a kept short key.
        const aliasByRid = new Map<number, string>();
        if (keysTableReady) {
          const rids = hydrated.map((one) => one.rid);
          const rows = yield* sql<{ rid: number; key: string }>`SELECT rid, key FROM kin_engine_keys
            WHERE org_id = ${ctx.org} AND ${sql.in("rid", rids)}`;
          for (const row of rows) if (!aliasByRid.has(row.rid)) aliasByRid.set(row.rid, row.key);
        }

        // Resolve titles of any linked records mentioned in hydrated rows (viewer-filtered).
        const { records: linkedIds } = mentioned(
          c,
          hydrated.map((one) => one.row),
        );
        const titles = new Map<string, string>();
        for (const [kind, some] of Map.groupBy(linkedIds, kindOfId)) {
          if (!catalog.has(kind) || !rights.opens(kind)) continue;
          const titleField = c.kinds[kind]!.d.title;
          const asked = makeQuery().records(
            kind,
            { ids: some },
            titleField === undefined ? [] : [titleField],
          );
          const rawRows = yield* sql.unsafe<Row>(
            asked.text,
            asked.values as ReadonlyArray<unknown>,
          );
          for (const raw of rawRows) {
            const { row } = toRow(c, ctx.who, kind, asked, raw);
            const words = titleField === undefined ? undefined : row.cells[titleField];
            const plain = typeof words === "string" || typeof words === "number";
            titles.set(row.id, plain ? String(words) : "");
          }
        }
        const lookup = { titles, people: peopleMap, home: ctx.home };

        // 6. Verify every hit against viewer-visible cells only, score, rank, and slice.
        const scored: Array<KinEngineSearchHit> = [];
        for (const { rid, row, info } of hydrated) {
          const space = spaceByKind.get(row.kind);
          if (space === undefined) continue;
          const hit = verifyAndScore({
            c,
            row,
            space,
            lookup,
            query,
            matchedPeople,
            ftsRank: info.ftsRank,
            aliasKey: info.aliasKey ?? aliasByRid.get(rid),
            me: ctx.who.id,
            now: ctx.moment,
            includeDone,
          });
          if (hit !== undefined) scored.push(hit);
        }

        scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return {
          hits: scored.slice(0, limit),
          more: scored.length > limit,
        };
      }),
    ),
  );
});

/** Resolves a record id, serial number, or kept short key (E17) to an openable record, or null. */
export const runSqlResolveKey = Effect.fn("SpaceSearch.runSqlResolveKey")(function* (
  ctx: SqlSearchContext,
  key: string,
): Effect.fn.Return<KinEngineResolvedKey | null, SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const trimmed = key.trim();
  if (trimmed === "") return null;

  return yield* NodeSqliteClient.readOnly(
    sql.withTransaction(
      Effect.gen(function* () {
        const catalog = yield* readCatalog(ctx.org);
        if (catalog.size === 0) return null;
        const { c } = ctx.company;
        const outlines = outlinesFor(ctx.company);
        const rights = rightsOf(c, ctx.who);
        const spaceByKind = new Map<string, { readonly space: string; readonly name: string }>();
        for (const outline of outlines)
          for (const kind of outline.kinds)
            spaceByKind.set(kind, { space: outline.space, name: outline.name });

        const kindByNum = new Map<number, string>();
        for (const [name, table] of catalog)
          if (c.kinds[name] !== undefined && rights.opens(name)) kindByNum.set(table.kind, name);
        if (kindByNum.size === 0) return null;

        const names = namesOf(catalog);
        const usedCurrencies = yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
          WHERE org_id = ${ctx.org} ORDER BY code`;
        const codes = usedCurrencies.map((one) => one.code);
        const makeQuery = () => new Query(c, names, ctx.who, ctx.moment, codes);
        const keysTableReady = yield* hasKeysTable();

        let target: {
          readonly kind: string;
          readonly rid: number;
          readonly aliasKey?: string;
        } | null = null;

        // 1. Direct record id match.
        const [byId] = yield* sql<{
          rid: number;
          kind: number;
        }>`SELECT rid, kind FROM kin_engine_ids
          WHERE org_id = ${ctx.org} AND (id = ${trimmed} OR id = ${trimmed.toLowerCase()}) LIMIT 1`;
        if (byId !== undefined && kindByNum.has(byId.kind))
          target = { kind: kindByNum.get(byId.kind)!, rid: byId.rid };

        // 2. Registered short-key alias match (e.g. W-12, C-1).
        if (target === null && keysTableReady) {
          const normalized = normalizeKey(trimmed);
          const [byAlias] = yield* sql<{ rid: number; kind: number; key: string }>`
            SELECT k.rid, i.kind, k.key
            FROM kin_engine_keys k
            JOIN kin_engine_ids i ON i.rid = k.rid
            WHERE k.org_id = ${ctx.org} AND k.key = ${normalized}
            LIMIT 1`;
          if (byAlias !== undefined && kindByNum.has(byAlias.kind))
            target = {
              kind: kindByNum.get(byAlias.kind)!,
              rid: byAlias.rid,
              aliasKey: byAlias.key,
            };
        }

        // 3. Exact serial field match via FTS5.
        if (target === null) {
          const query = parseSearchQuery(trimmed);
          const serialClauses: Array<string> = [];
          const serialParams: Array<number> = [];
          for (const [kindNum, kindName] of kindByNum) {
            const table = catalog.get(kindName)!;
            const fields: Array<number> = [];
            for (const field of Object.values(c.kinds[kindName]!.fields)) {
              if (field.d.type !== "serial" || !rights.reads(kindName, field.name)) continue;
              const col = table.live.get(field.name);
              if (col !== undefined) fields.push(col.field);
            }
            if (fields.length === 0) continue;
            serialClauses.push(`(w.kind = ? AND w.field IN (${fields.map(() => "?").join(", ")}))`);
            serialParams.push(kindNum, ...fields);
          }
          if (query.words.length > 0 && serialClauses.length > 0) {
            const found = yield* sql.unsafe<{ rid: number; kind: number }>(
              `SELECT w.rid, w.kind FROM kin_engine_words
               JOIN kin_engine_words_of w ON w.word_id = kin_engine_words.rowid
               WHERE kin_engine_words MATCH ? AND w.org_id = ? AND (${serialClauses.join(" OR ")})
               LIMIT 10`,
              [ftsPhrase(query.words), ctx.org, ...serialParams],
            );
            for (const candidate of found) {
              const kindName = kindByNum.get(candidate.kind);
              if (kindName === undefined) continue;
              const asked = makeQuery().records(kindName, { rids: [candidate.rid] });
              const [raw] = yield* sql.unsafe<Row>(
                asked.text,
                asked.values as ReadonlyArray<unknown>,
              );
              if (raw === undefined) continue;
              const { row } = toRow(c, ctx.who, kindName, asked, raw);
              const exact = Object.values(c.kinds[kindName]!.fields).some(
                (field) =>
                  field.d.type === "serial" &&
                  typeof row.cells[field.name] === "string" &&
                  (row.cells[field.name] as string).trim().toLowerCase() === trimmed.toLowerCase(),
              );
              if (exact) {
                target = { kind: kindName, rid: candidate.rid };
                break;
              }
            }
          }
        }

        if (target === null) return null;
        const asked = makeQuery().records(target.kind, { rids: [target.rid] });
        const [raw] = yield* sql.unsafe<Row>(asked.text, asked.values as ReadonlyArray<unknown>);
        if (raw === undefined) return null;
        const { row } = toRow(c, ctx.who, target.kind, asked, raw);
        const space = spaceByKind.get(row.kind);
        if (space === undefined) return null;

        let aliasKey = target.aliasKey;
        if (aliasKey === undefined && keysTableReady) {
          const [foundAlias] = yield* sql<{ key: string }>`SELECT key FROM kin_engine_keys
            WHERE org_id = ${ctx.org} AND rid = ${target.rid} LIMIT 1`;
          aliasKey = foundAlias?.key;
        }
        const peopleRows = yield* loadPeople(ctx.org);
        const lookup = {
          titles: new Map<string, string>(),
          people: new Map(peopleRows.map((one) => [one.id, one.name])),
          home: ctx.home,
        };
        return {
          id: row.id,
          key: shortKeyOf(c, row, aliasKey),
          space: space.space,
          spaceName: space.name,
          kind: row.kind,
          kindLabel: kindWords(row.kind, c.kinds[row.kind]!.d as never).one,
          title: titleOf(c, row, lookup),
          rev: row.rev,
        };
      }),
    ),
  );
});
