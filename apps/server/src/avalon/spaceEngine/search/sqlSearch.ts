import type {
  AvalonEngineResolvedKey,
  AvalonEngineSearchHit,
  AvalonEngineSearchInput,
  AvalonEngineSearchResult,
} from "@t3tools/contracts/avalonEngineSearch";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { kindOfId } from "../engine.ts";
import { walk, type C, type Node, type T } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { mentioned } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { Query } from "../sql.ts";
import { filesNamed } from "../store/held.ts";
import { readInTurn } from "../store/readTurns.ts";
import { openViewer, type Held, type Viewer } from "../store/viewer.ts";
import type { Company } from "../types.ts";
import { hasKeysTable, normalizeKey, prefixEnd, shortKeyOf } from "./keys.ts";
import { ringsIn } from "./phones.ts";
import { EXACT_KEY, verifyAndScore } from "./rank.ts";
import { matchedWordsForPerson, parseSearchQuery, type ParsedQuery } from "./typed.ts";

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

/** The kinds a Space keeps, and those its lists show from other Spaces. */
const kindsIn = (company: Company, space: string) => {
  const outline = outlinesFor(company).find((one) => one.space === space);
  return new Set([
    ...(outline?.kinds ?? []),
    ...company.c.lists.flatMap((one) => (one.id.startsWith(`${space}__`) ? [one.kind] : [])),
  ]);
};

const both = (parts: ReadonlyArray<string | undefined>) =>
  parts.filter((part) => part !== undefined).join(" AND ");

/** Whether row `a` is done as its own cells tell this person; undefined when they never can. */
const doneOf = (viewer: Viewer, q: Query, kind: string, a: string): string | undefined => {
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
  const gates = [...names].map((name) => viewer.gate(q, kind, a, name));
  if (!known || gates.includes(false)) return undefined;
  const lens = viewer.who.owner ? undefined : { id: "shown", only: new Map() };
  const done = `COALESCE(${q.expr(k.done, { a, kind, ready: new Map() }, { lens })}, 0)`;
  const open = both(gates.map((gate) => gate || undefined));
  return open === "" ? done : `(CASE WHEN ${open} THEN ${done} ELSE 0 END)`;
};

/** For each word, the records of one kind holding it, by the field they hold it in, as a list's inside. */
type Holding = ReadonlyArray<ReadonlyMap<number, string>>;
/** For each word, the people whose name or handle it begins. */
type Named = ReadonlyArray<ReadonlyArray<string>>;
/** Some hundreds of records, as the length of their list of numbers. */
const A_LOT = 2000;

/**
 * Up to `most` records of a kind that hold every word, best first, or undefined when none could.
 * What the reader may not open or read is out before the order and the limit are.
 */
const matchesIn = (
  viewer: Viewer,
  q: Query,
  kind: string,
  query: ParsedQuery,
  holding: Holding,
  named: Named,
  includeDone: boolean,
  most: number,
): string | undefined => {
  const { c, names } = viewer;
  const k = c.kinds[kind]!;
  const number = q.bind(names.kind(kind));
  const table = names.table(kind);
  const a = q.alias();
  // A word few records hold is asked of those few. A person can be on thousands.
  const many = query.words.every(
    (_, word) =>
      named[word]!.length > 0 ||
      [...holding[word]!.values()].reduce((all, rids) => all + rids.length, 0) > A_LOT,
  );
  const groups = viewer.gated(kind, Object.keys(k.fields)).map((group) => ({
    on: (row: string) => group.on(q, row, many),
    fields: group.names.map((name) => k.fields[name]!),
  }));
  const fields = groups.flatMap(({ on, fields: some }) =>
    some.map((field) => ({ field, gateOn: on })),
  );
  const isText = ({ ty }: { readonly ty: T }) => ty.t === "text" || ty.t === "texts";
  const texts = fields.filter(({ field }) => isText(field));
  const people = fields.filter(({ field }) => field.ty.t === "person" || field.ty.t === "people");

  const inText = (word: number, only?: string) =>
    groups.flatMap(({ on, fields: some }) => {
      const rids = some.flatMap((field) =>
        isText(field) && (only === undefined || field.name === only)
          ? (holding[word]!.get(names.field(kind, field.name)) ?? [])
          : [],
      );
      if (rids.length === 0) return [];
      const held = `SELECT value FROM json_each(${q.bind(`[${rids.join()}]`)})`;
      const b = q.alias();
      const when = on(b);
      return [
        when === undefined
          ? held
          : `SELECT ${b}.rid FROM ${table} ${b} WHERE ${b}.rid IN (${held}) AND ${when}`,
      ];
    });
  const held = (one: (typeof people)[number], row: string, ids: ReadonlyArray<string>) => {
    const column = `${row}.${names.column(kind, one.field.name)}`;
    const wanted = `(SELECT value FROM json_each(${q.bind(JSON.stringify(ids))}))`;
    return both([
      one.field.ty.t === "person"
        ? `${column} IN ${wanted}`
        : `${column} IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(${column}) WHERE value IN ${wanted})`,
      one.gateOn(row),
    ]);
  };
  const byPerson = (word: number) =>
    named[word]!.length === 0
      ? []
      : people.map((one) => {
          const b = q.alias();
          return `SELECT ${b}.rid FROM ${table} ${b} WHERE ${held(one, b, named[word]!)}`;
        });
  const isIn = (sets: ReadonlyArray<string>) =>
    sets.length === 0 ? "0" : `${a}.rid IN (${sets.join(" UNION ALL ")})`;

  const every = query.words.map((_, word) => [...inText(word), ...byPerson(word)]);
  const worded = every.length > 0 && every.every((sets) => sets.length > 0);
  const { phone } = query;
  const rings =
    phone === undefined
      ? []
      : texts.flatMap(({ field, gateOn }) => {
          if (field.d.as !== "phone") return [];
          return [
            `(${both([ringsIn(`${a}.${names.column(kind, field.name)}`, q.bind(phone)), gateOn(a)])})`,
          ];
        });
  if (!worded && rings.length === 0) return undefined;
  const holds = [...(worded ? [`(${both(every.map(isIn))})`] : []), ...rings].join(" OR ");

  const raw = q.bind(query.raw);
  const shown = (name: string) => {
    const one = texts.find(({ field }) => field.name === name);
    if (one === undefined) return undefined;
    const column = `lower(${a}.${names.column(kind, name)})`;
    const gate = one.gateOn(a);
    return gate === undefined ? column : `(CASE WHEN ${gate} THEN ${column} END)`;
  };
  const begins = (text: string) => `substr(${text}, 1, length(${raw})) = lower(${raw})`;
  const serials = texts.flatMap(({ field }) =>
    field.d.type === "serial" ? [shown(field.name)!] : [],
  );
  const anyone = named.flat();
  const { who: waitsOn } = k.waits[0] ?? {};
  const waiting = waitsOn?.op === "field" ? waitsOn.name : undefined;
  const first = people.find(({ field }) => field.name === waiting);
  const [titled] = k.title;
  const title = titled === undefined ? undefined : shown(titled);
  // The order `verifyAndScore` puts them in, near enough that a page never drops a better one.
  const ranks = [
    ...serials.map((text) => `${text} = lower(${raw})`),
    ...(title === undefined ? [] : [`${title} = lower(${raw})`]),
    ...serials.map(begins),
    ...(title === undefined
      ? []
      : [begins(title), query.words.map((_, word) => isIn(inText(word, titled))).join(" AND ")]),
    ...(anyone.length === 0 || first === undefined ? [] : [held(first, a, anyone)]),
    ...(anyone.length === 0
      ? []
      : [`NOT (${query.words.map((_, word) => isIn(inText(word))).join(" AND ")})`]),
  ];
  const rank =
    ranks.length === 0
      ? undefined
      : `CASE ${ranks.map((when, at) => `WHEN ${when} THEN ${at}`).join(" ")} ELSE ${ranks.length} END`;
  const done = doneOf(viewer, q, kind, a);
  // Finished ones come after all others, but for the one whose number was typed.
  const unfinished =
    done === undefined
      ? undefined
      : `(${[`NOT ${done}`, ...serials.map((text) => `${text} = lower(${raw})`)].join(" OR ")})`;
  const open = includeDone ? undefined : unfinished;
  return `SELECT * FROM (SELECT ${number} AS kind, ${a}.rid AS rid FROM ${table} ${a} WHERE ${both([
    `(${holds})`,
    viewer.seen(q, kind, a, many),
    open,
  ])} ORDER BY ${[unfinished && `COALESCE(${unfinished}, 0) DESC`, rank, `${a}.rid DESC`].filter((by) => by !== undefined).join(", ")} LIMIT ${q.bind(most)})`;
};

/** Finished, and not the very one asked for by its number. */
const isPast = ({ done, matchBy, score }: AvalonEngineSearchHit) =>
  Number(done === true && !(matchBy === "key" && score >= EXACT_KEY));

type Found = { readonly kind: number; readonly rid: number };

/** One ranked search over every Space, answered from only what this person may read. */
export const runSqlSearch = Effect.fn("SpaceSearch.runSqlSearch")(function* (
  one: SpaceAsker,
  input: Omit<AvalonEngineSearchInput, "orgId">,
): Effect.fn.Return<AvalonEngineSearchResult, SqlError.SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const query = parseSearchQuery(input.text);
  if (query.raw === "") return { hits: [], more: false };
  const limit = input.limit ?? DEFAULT_LIMIT;
  const includeDone = input.includeDone ?? true;
  const company = yield* one.store.company(one.org);

  return yield* readInTurn(
    sql,
    one.org,
    Effect.gen(function* () {
      const viewer = yield* openViewer(one, company);
      const { c, catalog, names } = viewer;
      const spaceOf = spacesOf(company);
      const within = input.space === undefined ? undefined : kindsIn(company, input.space);
      const kinds = Object.keys(c.kinds).filter(
        (kind) => viewer.opens(kind) && (within === undefined || within.has(kind)),
      );
      if (kinds.length === 0) return { hits: [], more: false };
      const kindOf = new Map(kinds.map((kind) => [catalog.get(kind)!.kind, kind]));

      const everyone = yield* sql<{ id: string; name: string; handle: string }>`
          SELECT person_id AS id, display_name AS name, handle AS handle FROM avalon_people
            WHERE org_id = ${one.org}
          UNION ALL
          SELECT agent_id AS id, display_name AS name, '' AS handle FROM avalon_agents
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
            q.done(`SELECT i.kind, ${a}.rid FROM avalon_engine_ids i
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
            FROM avalon_engine_keys k JOIN avalon_engine_ids i ON i.rid = k.rid
            WHERE k.org_id = ${one.org} AND k.key >= ${key} AND k.key < ${prefixEnd(key)}`;
        for (const { kind: number } of withKey) {
          const kind = kindOf.get(number);
          if (kind === undefined) continue;
          const q = viewer.query();
          const a = q.alias();
          const rows = yield* viewer.run<Found & { readonly key: string }>(
            q.done(`SELECT ${q.bind(number)} AS kind, ${a}.rid, k.key FROM avalon_engine_keys k
                JOIN ${names.table(kind)} ${a} ON ${a}.rid = k.rid
                WHERE k.org_id = ${q.bind(one.org)} AND k.key >= ${q.bind(key)}
                  AND k.key < ${q.bind(prefixEnd(key))} AND ${viewer.seen(q, kind, a)}
                ORDER BY length(k.key), k.key LIMIT ${q.bind(most)}`),
          );
          found.push(...rows);
          for (const row of rows) if (!aliases.has(row.rid)) aliases.set(row.rid, row.key);
        }
      }

      const holding = yield* Effect.forEach(query.words, (word) =>
        Effect.map(
          sql<{ readonly kind: number; readonly field: number; readonly rids: string }>`
              SELECT o.kind, o.field, group_concat(o.rid) AS rids FROM avalon_engine_words w
              JOIN avalon_engine_words_of o ON o.word_id = w.rowid
              WHERE avalon_engine_words MATCH ${`"${word}"*`} AND o.org_id = ${one.org}
              GROUP BY o.kind, o.field`,
          (rows) => Map.groupBy(rows, (row) => row.kind),
        ),
      );
      // A kind at a time: all of them together pass what SQLite takes in one statement.
      for (const kind of kinds) {
        const q = viewer.query();
        const here = holding.map(
          (of) => new Map((of.get(names.kind(kind)) ?? []).map((row) => [row.field, row.rids])),
        );
        const matches = matchesIn(viewer, q, kind, query, here, named, includeDone, most);
        if (matches !== undefined) found.push(...(yield* viewer.run<Found>(q.done(matches))));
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
        const rows = yield* sql<{
          rid: number;
          key: string;
        }>`SELECT rid, key FROM avalon_engine_keys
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
        locale: viewer.locale,
      };
      const scored: Array<{ readonly rid: number; readonly hit: AvalonEngineSearchHit }> = [];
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
      scored.sort(
        (x, y) => isPast(x.hit) - isPast(y.hit) || y.hit.score - x.hit.score || y.rid - x.rid,
      );
      return {
        hits: scored.slice(0, limit).map(({ hit }) => hit),
        more: scored.length > limit || full,
      };
    }),
  );
});

/** Resolves a record id, a kept short key or a serial number to a record they can open, or null. */
export const runSqlResolveKey = Effect.fn("SpaceSearch.runSqlResolveKey")(function* (
  one: SpaceAsker,
  key: string,
): Effect.fn.Return<AvalonEngineResolvedKey | null, SqlError.SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const trimmed = key.trim();
  if (trimmed === "") return null;
  const company = yield* one.store.company(one.org);

  return yield* readInTurn(
    sql,
    one.org,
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
        const [kept] = yield* sql<Found>`SELECT k.rid, i.kind FROM avalon_engine_keys k
            JOIN avalon_engine_ids i ON i.rid = k.rid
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
        ? yield* sql<{ key: string }>`SELECT key FROM avalon_engine_keys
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
    true,
  );
});
