import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { kindOfId } from "../engine.ts";
import type { C } from "../lang.ts";
import { mentioned, titleOf } from "../service/shapes.ts";
import { titleFields } from "../service/titleFields.ts";
import type { RawRow } from "../types.ts";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export type PeopleNames = (
  ids: ReadonlyArray<string>,
) => Effect.Effect<ReadonlyMap<string, string>, SqlError.SqlError>;

/** Records brought over from before Spaces, and their history, write an agent this way. */
const plainId = (id: string) => (id.startsWith("agent:") ? id.slice("agent:".length) : id);

/** What the people and agents with these ids are called. */
export const peopleNames = Effect.fn("SpaceStore.peopleNames")(function* (
  org: string,
  ids: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyMap<string, string>, SqlError.SqlError, SqlClient.SqlClient> {
  if (ids.length === 0) return new Map();
  const sql = yield* SqlClient.SqlClient;
  const asked = encodeIds(ids.map(plainId));
  const rows = yield* sql<{ id: string; name: string }>`
    SELECT person_id AS id, display_name AS name FROM avalon_people
      WHERE org_id = ${org} AND person_id IN (SELECT value FROM json_each(${asked}))
    UNION ALL
    SELECT agent_id AS id, display_name AS name FROM avalon_agents
      WHERE org_id = ${org} AND agent_id IN (SELECT value FROM json_each(${asked}))`;
  const names = new Map(rows.map(({ id, name }) => [id, name]));
  return new Map(
    ids.flatMap((id) => {
      const name = names.get(plainId(id));
      return name === undefined ? [] : [[id, name] as const];
    }),
  );
});

/** Everyone and every agent of a company by name, for a search through what records are called. */
export const everyoneNamed = Effect.fn("SpaceStore.everyoneNamed")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly id: string; readonly name: string }>`
    SELECT person_id AS id, display_name AS name FROM avalon_people WHERE org_id = ${org}
    UNION ALL
    SELECT agent_id AS id, display_name AS name FROM avalon_agents WHERE org_id = ${org}`;
});

/** What these records are called, for those that can be opened. A record named by its link has that one's name. */
export const titlesOf = Effect.fnUntraced(function* (
  one: {
    readonly c: C;
    readonly home: string;
    readonly locale: string | undefined;
    readonly people: PeopleNames;
    readonly files: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, AvalonEngineFile>, SqlError.SqlError>;
    /** The records among these the reader may open, holding at least the field asked for. */
    readonly rows: (
      kind: string,
      ids: ReadonlyArray<string>,
      only: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<RawRow>, SqlError.SqlError>;
  },
  ids: Iterable<string>,
): Effect.fn.Return<ReadonlyMap<string, string>, SqlError.SqlError> {
  const { c } = one;
  const found: Array<RawRow> = [];
  const asked = new Set<string>();
  const people = new Set<string>();
  const files = new Set<string>();
  const these = new Set(ids);
  let wanted = these;
  while (wanted.size > 0) {
    const next = new Set<string>();
    for (const id of wanted) asked.add(id);
    for (const [kind, some] of Map.groupBy(wanted, kindOfId)) {
      const known = c.kinds[kind];
      const held = yield* one.rows(kind, some, known === undefined ? [] : titleFields(known));
      const named = mentioned(c, held);
      for (const row of held) found.push(row);
      for (const id of named.records) if (!asked.has(id)) next.add(id);
      for (const id of named.people) people.add(id);
      for (const id of named.files) files.add(id);
    }
    wanted = next;
  }
  const out = new Map<string, string>();
  const lookup = {
    titles: out,
    people: yield* one.people([...people]),
    files: yield* one.files([...files]),
    home: one.home,
    locale: one.locale,
  };
  const rows = new Map(found.map((row) => [row.id, row]));
  /** Names what a record is called after first. Taken out as it is named, so a circle ends. */
  const name = (id: string) => {
    const row = rows.get(id);
    if (row === undefined || !rows.delete(id)) return;
    for (const other of mentioned(c, [row]).records) name(other);
    out.set(id, titleOf(c, row, lookup));
  };
  for (const { id } of found) name(id);
  return new Map([...out].filter(([id]) => these.has(id)));
});
