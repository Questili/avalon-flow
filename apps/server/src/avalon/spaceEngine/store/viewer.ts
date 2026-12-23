import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { kindOfId } from "../engine.ts";
import { companyFacts } from "../service/companyFacts.ts";
import type { Drawing } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import { mentioned, titleOf } from "../service/shapes.ts";
import { grantsOf, shows, topKind } from "../sight.ts";
import { Query, type Statement } from "../sql.ts";
import type { Company, RawRow } from "../types.ts";
import { toRow, type Row } from "./answers.ts";
import { namesOf, readCatalog } from "./catalog.ts";
import { filesNamed } from "./held.ts";

export type ViewerOf = Pick<Drawing, "org" | "who" | "today" | "now" | "home" | "people">;
type Which = { readonly rids: ReadonlyArray<number> } | { readonly ids: ReadonlyArray<string> };
export type Held = { readonly rid: number; readonly row: RawRow };

/**
 * The company's tables as one person may read them, for the readers that write their own SQL.
 * What a person may not open has to leave a statement before its LIMIT, its order and its counts.
 */
export const openViewer = Effect.fn("SpaceStore.openViewer")(function* (
  one: ViewerOf,
  company: Company,
) {
  const sql = yield* SqlClient.SqlClient;
  const { c } = company;
  const { who } = one;
  const catalog = yield* readCatalog(one.org);
  const names = namesOf(catalog);
  const codes = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
    WHERE org_id = ${one.org} ORDER BY code`).map((row) => row.code);
  const facts = yield* companyFacts(one.org);
  const now = one.now ?? `${one.today}T00:00`;
  const home = one.home ?? AVALON_DEFAULT_HOME_CURRENCY;
  const rights = rightsOf(c, who);

  const query = () => new Query(c, names, who, now, codes, facts);
  const run = <A extends object>(asked: Statement) =>
    sql.unsafe<A>(asked.text, asked.values as ReadonlyArray<unknown>);
  const opens = (kind: string) =>
    c.kinds[kind] !== undefined && catalog.has(kind) && rights.opens(kind);

  /** Whether row `a` stands and some role of theirs shows it. */
  const seen = (q: Query, kind: string, a: string) =>
    q.live(kind, a, who.owner ? undefined : { id: "shown", only: new Map() });
  /** Whether row `a` shows them this field: undefined when every row does, false when none can. */
  const gate = (q: Query, kind: string, a: string, name: string): string | undefined | false => {
    if (!rights.reads(kind, name)) return false;
    if (who.owner) return undefined;
    const every = grantsOf(c, who, kind);
    const giving = every.filter((grant) => shows(c, grant, kind, name));
    if (giving.length === every.length) return undefined;
    return q.live(kind, a, { id: `for ${name}`, only: new Map([[topKind(c, kind), giving]]) });
  };

  const rows = Effect.fnUntraced(function* (
    kind: string,
    pick: Which,
    only?: ReadonlyArray<string>,
  ): Effect.fn.Return<ReadonlyArray<Held>, SqlError> {
    if (!opens(kind)) return [];
    const asked = query().records(kind, pick, only);
    return (yield* run<Row>(asked)).map((row) => toRow(c, who, kind, asked, row));
  });

  /** What these records are called, for those they can open. A record named by its link has that one's name. */
  const titles = Effect.fnUntraced(function* (
    ids: Iterable<string>,
  ): Effect.fn.Return<ReadonlyMap<string, string>, SqlError> {
    const found: Array<RawRow> = [];
    const asked = new Set<string>();
    const people = new Set<string>();
    const files = new Set<string>();
    let wanted = new Set(ids);
    while (wanted.size > 0) {
      const next = new Set<string>();
      for (const id of wanted) asked.add(id);
      for (const [kind, some] of Map.groupBy(wanted, kindOfId)) {
        const title = c.kinds[kind]?.d.title;
        const held = yield* rows(kind, { ids: some }, title === undefined ? [] : [title]);
        const named = mentioned(
          c,
          held.map(({ row }) => row),
        );
        for (const { row } of held) found.push(row);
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
      files: yield* filesNamed(one.org, [...files]).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
      home,
    };
    // What a name leans on was found after it, so the last found is named first.
    for (const row of found.toReversed()) out.set(row.id, titleOf(c, row, lookup));
    return out;
  });

  return {
    c,
    who,
    catalog,
    names,
    facts,
    rights,
    now,
    home,
    query,
    run,
    opens,
    seen,
    gate,
    rows,
    titles,
  };
});
export type Viewer = Effect.Success<ReturnType<typeof openViewer>>;
