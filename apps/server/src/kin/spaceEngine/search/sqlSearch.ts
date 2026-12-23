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
import { mentioned } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { Query } from "../sql.ts";
import { filesNamed } from "../store/held.ts";
import { openViewer, type Held, type Viewer } from "../store/viewer.ts";
import type { Company } from "../types.ts";
import { hasKeysTable, normalizeKey, prefixEnd, shortKeyOf } from "./keys.ts";
import {
  matchedWordsForPerson,
  parseSearchQuery,
  verifyAndScore,
  type ParsedQuery,
} from "./rank.ts";

const DEFAULT_LIMIT = 20;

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

const spacesOf = (company: Company) =>
  new Map(
    outlinesFor(company).flatMap((outline) =>
      outline.kinds.map((kind) => [kind, { space: outline.space, name: outline.name }] as const),
    ),
  );

const both = (parts: ReadonlyArray<string | undefined>) =>
  parts.filter((part) => part !== undefined).join(" AND ");

/** Whether a field may be read on the row at hand: undefined when always, false when never. */
type Gate = (name: string) => string | undefined | false;

/** Whether row `a` is done as its own cells tell this person; undefined when they never can. */
const doneOf = (
  viewer: Viewer,
  q: Query,
  kind: string,
  a: string,
  gate: Gate,
): string | undefined => {
  const k = viewer.c.kinds[kind]!;
  if (k.done === undefined) return undefined;
  const names = new Set<string>();
  let known = true;
  const look = (node: Node) =>
    walk(node, (one) => {
      if (one.op === "agg" || one.op === "via" || one.op === "fact") known = false;
      if (one.op === "stage") names.add("stage");
      if (one.op === "field") names.add(one.name);
      if (one.op === "value") {
        if (viewer.rights.reads(kind, one.name)) names.add(one.name);
        else look(k.values[one.name]!.node);
      }
    });
  look(k.done);
  const gates = [...names].map(gate);
  if (!known || gates.includes(false)) return undefined;
  const lens = viewer.who.owner ? undefined : { id: "shown", only: new Map() };
  const done = `COALESCE(${q.expr(k.done, { a, kind, ready: new Map() }, { lens })}, 0)`;
  const open = both(gates.map((one) => one || undefined));
  return open === "" ? done : `(CASE WHEN ${open} THEN ${done} ELSE 0 END)`;
};

/** For each word, the people whose name or handle it begins. */
type Named = ReadonlyArray<ReadonlyArray<string>>;

/**
 * Up to `most` records of a kind that hold every word, best first, or undefined when none could.
 * What the reader may not open or read is out before the order and the limit are.
 */
const matchesIn = (
  viewer: Viewer,
  q: Query,
  kind: string,
  query: ParsedQuery,
  named: Named,
  includeDone: boolean,
  most: number,
): { readonly own: string; readonly rest: string } | undefined => {
  const { c, names } = viewer;
  const k = c.kinds[kind]!;
  const number = q.bind(names.kind(kind));
  const table = names.table(kind);
  const a = q.alias();
  // Fields the same roles show share one column of `own`, worked out once a row.
  const columns = new Map<string, { readonly first: string; readonly as: string }>();
  const gate: Gate = (name) => {
    const shared = viewer.sharedGate(kind, name);
    if (shared === undefined || shared === false) return shared;
    const column = columns.get(shared) ?? { first: name, as: `may_${columns.size}` };
    columns.set(shared, column);
    return `own.${column.as}`;
  };
  const fields = Object.values(k.fields).filter(
    ({ name }) => viewer.sharedGate(kind, name) !== false,
  );
  const texts = fields.filter(({ ty }) => ty.t === "text" || ty.t === "texts");
  const people = fields.filter(({ ty }) => ty.t === "person" || ty.t === "people");
  if (query.words.length === 0) return undefined;
  if (texts.length === 0 && (people.length === 0 || named.some((ids) => ids.length === 0)))
    return undefined;

  const holding = (word: number, list: typeof texts) =>
    `SELECT rid FROM word_${word} WHERE kind = ${number} AND field IN (${list.map(({ name }) => q.bind(names.field(kind, name))).join(", ")})`;
  const either = (parts: ReadonlyArray<string>) =>
    parts.length === 0 ? "0" : `(${parts.join(" OR ")})`;
  const inText = (word: number, only?: string) =>
    either(
      [
        ...Map.groupBy(
          texts.filter(({ name }) => only === undefined || name === only),
          ({ name }) => gate(name) || undefined,
        ),
      ].map(([may, list]) => `(${both([may, `${a}.rid IN (${holding(word, list)})`])})`),
    );
  const held = (field: (typeof people)[number], row: string, ids: ReadonlyArray<string>) => {
    const column = `${row}.${names.column(kind, field.name)}`;
    const wanted = `(SELECT value FROM json_each(${q.bind(JSON.stringify(ids))}))`;
    return field.ty.t === "person"
      ? `${column} IN ${wanted}`
      : `EXISTS (SELECT 1 FROM json_each(${column}) WHERE value IN ${wanted})`;
  };
  const mayHeld = (field: (typeof people)[number], ids: ReadonlyArray<string>) =>
    `(${both([gate(field.name) || undefined, held(field, a, ids)])})`;
  /** Rows holding a word in anything they read on some row: few enough to ask the rest of. */
  const near = (word: number) => {
    const b = q.alias();
    return `rid IN (${[
      ...(texts.length > 0 ? [holding(word, texts)] : []),
      ...(named[word]!.length > 0
        ? people.map(
            (field) => `SELECT ${b}.rid FROM ${table} ${b} WHERE ${held(field, b, named[word]!)}`,
          )
        : []),
    ].join(" UNION ALL ")})`;
  };

  const raw = q.bind(query.raw);
  const shown = (name: string) => {
    if (!texts.some((field) => field.name === name)) return undefined;
    const column = `lower(${a}.${names.column(kind, name)})`;
    const may = gate(name);
    return may ? `(CASE WHEN ${may} THEN ${column} END)` : column;
  };
  const begins = (text: string) => `substr(${text}, 1, length(${raw})) = lower(${raw})`;
  const serials = texts.flatMap(({ name, d }) => (d.type === "serial" ? [shown(name)!] : []));
  const anyone = named.flat();
  const waiting = k.waits[0]?.who.op === "field" ? k.waits[0].who.name : undefined;
  const first = people.find(({ name }) => name === waiting);
  const title = k.d.title === undefined ? undefined : shown(k.d.title);
  // The order `verifyAndScore` puts them in, near enough that a page never drops a better one.
  const ranks = [
    ...serials.map((text) => `${text} = lower(${raw})`),
    ...(title === undefined ? [] : [`${title} = lower(${raw})`]),
    ...serials.map(begins),
    ...(title === undefined
      ? []
      : [begins(title), query.words.map((_, word) => inText(word, k.d.title)).join(" AND ")]),
    ...(anyone.length === 0 || first === undefined ? [] : [mayHeld(first, anyone)]),
    ...(anyone.length === 0
      ? []
      : [`NOT (${query.words.map((_, word) => inText(word)).join(" AND ")})`]),
  ];
  const rank =
    ranks.length === 0
      ? undefined
      : `CASE ${ranks.map((when, at) => `WHEN ${when} THEN ${at}`).join(" ")} ELSE ${ranks.length} END`;
  const done = doneOf(viewer, q, kind, a, gate);
  const open =
    includeDone || done === undefined
      ? undefined
      : `(${[`NOT ${done}`, ...serials.map((text) => `${text} = lower(${raw})`)].join(" OR ")})`;
  const rest = `SELECT ${number} AS kind, ${a}.rid AS rid FROM own CROSS JOIN ${table} ${a} ON ${a}.rid = own.rid WHERE ${both(
    [
      ...query.words.map((_, word) =>
        either([
          inText(word),
          ...(named[word]!.length > 0 ? people.map((one) => mayHeld(one, named[word]!)) : []),
        ]),
      ),
      open,
    ],
  )} ORDER BY ${[rank, done, `${a}.rid DESC`].filter((by) => by !== undefined).join(", ")} LIMIT ${q.bind(most)}`;
  const o = q.alias();
  const mays = [...columns.values()].map(
    ({ first: name, as }) => `, (${viewer.gate(q, kind, o, name) as string}) AS ${as}`,
  );
  return {
    own: `own AS MATERIALIZED (SELECT ${o}.rid AS rid${mays.join("")} FROM ${table} ${o} WHERE ${both([...query.words.map((_, word) => `${o}.${near(word)}`), viewer.seen(q, kind, o)])})`,
    rest,
  };
};

type Found = { readonly kind: number; readonly rid: number };

/** One ranked search over every Space, answered from only what this person may read. */
export const runSqlSearch = Effect.fn("SpaceSearch.runSqlSearch")(function* (
  one: SpaceAsker,
  input: Omit<KinEngineSearchInput, "orgId">,
): Effect.fn.Return<KinEngineSearchResult, SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const query = parseSearchQuery(input.text);
  if (query.raw === "") return { hits: [], more: false };
  const limit = input.limit ?? DEFAULT_LIMIT;
  const includeDone = input.includeDone ?? true;
  const company = yield* one.store.company(one.org);

  return yield* NodeSqliteClient.readOnly(
    sql.withTransaction(
      Effect.gen(function* () {
        const viewer = yield* openViewer(one, company);
        const { c, catalog, names } = viewer;
        const spaceOf = spacesOf(company);
        const kinds = Object.keys(c.kinds).filter(
          (kind) =>
            viewer.opens(kind) &&
            (input.space === undefined || spaceOf.get(kind)?.space === input.space),
        );
        if (kinds.length === 0) return { hits: [], more: false };
        const kindOf = new Map(kinds.map((kind) => [catalog.get(kind)!.kind, kind]));

        const everyone = yield* sql<{ id: string; name: string; handle: string }>`
          SELECT person_id AS id, display_name AS name, handle AS handle FROM kin_people
            WHERE org_id = ${one.org}
          UNION ALL
          SELECT agent_id AS id, display_name AS name, '' AS handle FROM kin_agents
            WHERE org_id = ${one.org}`;
        const matchedPeople = new Map(
          everyone.flatMap((person) => {
            const words = matchedWordsForPerson(person, query.normWords);
            return words.length === 0
              ? []
              : [[person.id, { name: person.name, words: new Set(words) }] as const];
          }),
        );
        const named = query.normWords.map((word) =>
          [...matchedPeople].flatMap(([id, person]) => (person.words.has(word) ? [id] : [])),
        );

        // One more than asked for from each kind, so a full page always knows there is more.
        const most = limit + 1;
        const found: Array<Found> = [];
        const aliases = new Map<number, string>();

        const idLower = query.raw.toLowerCase();
        const idKind = kindOfId(idLower);
        if (idLower.includes(":") && kinds.includes(idKind)) {
          const q = viewer.query();
          const a = q.alias();
          found.push(
            ...(yield* viewer.run<Found>(
              q.done(`SELECT i.kind, ${a}.rid FROM kin_engine_ids i
                JOIN ${names.table(idKind)} ${a} ON ${a}.rid = i.rid
                WHERE i.org_id = ${q.bind(one.org)} AND i.id >= ${q.bind(idLower)}
                  AND i.id < ${q.bind(prefixEnd(idLower))} AND ${viewer.seen(q, idKind, a)}
                ORDER BY length(i.id), i.id LIMIT ${q.bind(most)}`),
            )),
          );
        }

        const keyed = yield* hasKeysTable();
        if (keyed) {
          const key = normalizeKey(query.raw);
          const withKey = yield* sql<{ kind: number }>`SELECT DISTINCT i.kind
            FROM kin_engine_keys k JOIN kin_engine_ids i ON i.rid = k.rid
            WHERE k.org_id = ${one.org} AND k.key >= ${key} AND k.key < ${prefixEnd(key)}`;
          for (const { kind: number } of withKey) {
            const kind = kindOf.get(number);
            if (kind === undefined) continue;
            const q = viewer.query();
            const a = q.alias();
            const rows = yield* viewer.run<Found & { readonly key: string }>(
              q.done(`SELECT ${q.bind(number)} AS kind, ${a}.rid, k.key FROM kin_engine_keys k
                JOIN ${names.table(kind)} ${a} ON ${a}.rid = k.rid
                WHERE k.org_id = ${q.bind(one.org)} AND k.key >= ${q.bind(key)}
                  AND k.key < ${q.bind(prefixEnd(key))} AND ${viewer.seen(q, kind, a)}
                ORDER BY length(k.key), k.key LIMIT ${q.bind(most)}`),
            );
            found.push(...rows);
            for (const row of rows) if (!aliases.has(row.rid)) aliases.set(row.rid, row.key);
          }
        }

        // One statement a kind: SQLite stops at about a thousand subqueries, and someone with many
        // roles brings their rules for every kind.
        for (const kind of kinds) {
          const q = viewer.query();
          const matches = matchesIn(viewer, q, kind, query, named, includeDone, most);
          if (matches === undefined) continue;
          const words = query.words.map(
            (word, at) =>
              `word_${at} AS MATERIALIZED (SELECT o.rid, o.kind, o.field FROM kin_engine_words w JOIN kin_engine_words_of o ON o.word_id = w.rowid WHERE kin_engine_words MATCH ${q.bind(`"${word}"*`)} AND o.org_id = ${q.bind(one.org)})`,
          );
          found.push(
            ...(yield* viewer.run<Found>(
              q.done(`WITH ${[...words, matches.own].join(", ")} ${matches.rest}`),
            )),
          );
        }

        const byKind = Map.groupBy(found, (row) => row.kind);
        const full = [...byKind.values()].some((some) => some.length >= most);
        const hydrated: Array<Held> = [];
        for (const [number, some] of byKind) {
          const kind = kindOf.get(number)!;
          const rids = [...new Set(some.map((row) => row.rid))];
          hydrated.push(...(yield* viewer.rows(kind, { rids }, searchColumns(c, kind))));
        }
        if (hydrated.length === 0) return { hits: [], more: false };
        if (keyed) {
          const rows = yield* sql<{ rid: number; key: string }>`SELECT rid, key FROM kin_engine_keys
            WHERE org_id = ${one.org} AND ${sql.in(
              "rid",
              hydrated.map((row) => row.rid),
            )}`;
          for (const row of rows) if (!aliases.has(row.rid)) aliases.set(row.rid, row.key);
        }

        const inThem = mentioned(
          c,
          hydrated.map(({ row }) => row),
        );
        const lookup = {
          titles: yield* viewer.titles(inThem.records),
          files: yield* filesNamed(one.org, [...inThem.files]),
          people: new Map(everyone.map((person) => [person.id, person.name])),
          home: viewer.home,
        };
        const scored: Array<{ readonly rid: number; readonly hit: KinEngineSearchHit }> = [];
        for (const { rid, row } of hydrated) {
          const space = spaceOf.get(row.kind);
          if (space === undefined) continue;
          const hit = verifyAndScore({
            c,
            row,
            space,
            lookup,
            query,
            matchedPeople,
            aliasKey: aliases.get(rid),
            me: one.who.id,
            now: viewer.now,
            includeDone,
          });
          if (hit !== undefined) scored.push({ rid, hit });
        }
        scored.sort((x, y) => y.hit.score - x.hit.score || y.rid - x.rid);
        return {
          hits: scored.slice(0, limit).map(({ hit }) => hit),
          more: scored.length > limit || full,
        };
      }),
    ),
  );
});

/** Resolves a record id, a kept short key or a serial number to a record they can open, or null. */
export const runSqlResolveKey = Effect.fn("SpaceSearch.runSqlResolveKey")(function* (
  one: SpaceAsker,
  key: string,
): Effect.fn.Return<KinEngineResolvedKey | null, SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const trimmed = key.trim();
  if (trimmed === "") return null;
  const company = yield* one.store.company(one.org);

  return yield* NodeSqliteClient.readOnly(
    sql.withTransaction(
      Effect.gen(function* () {
        const viewer = yield* openViewer(one, company);
        const { c, catalog, names } = viewer;
        const keyed = yield* hasKeysTable();

        const byId = Effect.map(
          viewer.rows(kindOfId(trimmed.toLowerCase()), { ids: [trimmed, trimmed.toLowerCase()] }),
          (rows) => rows[0],
        );
        const byAlias = Effect.gen(function* () {
          if (!keyed) return undefined;
          const [kept] = yield* sql<Found>`SELECT k.rid, i.kind FROM kin_engine_keys k
            JOIN kin_engine_ids i ON i.rid = k.rid
            WHERE k.org_id = ${one.org} AND k.key = ${normalizeKey(trimmed)}`;
          const kind = [...catalog.values()].find((table) => table.kind === kept?.kind)?.name;
          return kept && kind ? (yield* viewer.rows(kind, { rids: [kept.rid] }))[0] : undefined;
        });
        const bySerial = Effect.gen(function* () {
          const q = viewer.query();
          const wanted = `lower(${q.bind(trimmed)})`;
          const found = Object.values(c.kinds).flatMap((kind) => {
            if (!viewer.opens(kind.name)) return [];
            const a = q.alias();
            const holding = Object.values(kind.fields).flatMap((field) => {
              const gate =
                field.d.type === "serial" ? viewer.gate(q, kind.name, a, field.name) : false;
              if (gate === false) return [];
              const same = `lower(${a}.${names.column(kind.name, field.name)}) = ${wanted}`;
              return [gate === undefined ? same : `(${same} AND ${gate})`];
            });
            if (holding.length === 0) return [];
            return [
              `SELECT ${q.bind(names.kind(kind.name))} AS kind, ${a}.rid AS rid FROM ${names.table(kind.name)} ${a} WHERE (${holding.join(" OR ")}) AND ${viewer.seen(q, kind.name, a)}`,
            ];
          });
          if (found.length === 0) return undefined;
          const [row] = yield* viewer.run<Found>(q.done(`${found.join(" UNION ALL ")} LIMIT 1`));
          const kind = [...catalog.values()].find((table) => table.kind === row?.kind)?.name;
          return row && kind ? (yield* viewer.rows(kind, { rids: [row.rid] }))[0] : undefined;
        });
        const target = (yield* byId) ?? (yield* byAlias) ?? (yield* bySerial);
        if (target === undefined) return null;
        const { row, rid } = target;
        const space = spacesOf(company).get(row.kind);
        if (space === undefined) return null;
        const [alias] = keyed
          ? yield* sql<{ key: string }>`SELECT key FROM kin_engine_keys
              WHERE org_id = ${one.org} AND rid = ${rid} LIMIT 1`
          : [];
        return {
          id: row.id,
          key: shortKeyOf(c, row, alias?.key),
          space: space.space,
          spaceName: space.name,
          kind: row.kind,
          kindLabel: kindWords(row.kind, c.kinds[row.kind]!.d as never).one,
          title: (yield* viewer.titles([row.id])).get(row.id)!,
          rev: row.rev,
        };
      }),
    ),
  );
});
