import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import { localeOf } from "@t3tools/contracts/avalonRegion";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { companyFacts } from "../service/companyFacts.ts";
import type { Drawing } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import { givers, grantsOf, topKind } from "../sight.ts";
import { Query, type Statement } from "../sql.ts";
import type { Company, RawRow } from "../types.ts";
import { toRow, type Row } from "./answers.ts";
import { namesOf, readCatalog } from "./catalog.ts";
import { filesNamed } from "./held.ts";
import { withinLimit } from "./readTurns.ts";
import { titlesOf } from "./titles.ts";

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
  const home = one.home ?? AVALON_NO_CURRENCY;
  const locale = localeOf(facts.country);
  const rights = rightsOf(c, who);

  const query = () => new Query(c, names, who, now, codes, facts);
  const run = <A extends object>(asked: Statement) =>
    withinLimit(sql, sql.unsafe<A>(asked.text, asked.values as ReadonlyArray<unknown>));
  const opens = (kind: string) =>
    c.kinds[kind] !== undefined && catalog.has(kind) && rights.opens(kind);

  /** Whether row `a` stands and some role of theirs shows it. `many` when it is asked of hundreds. */
  const seen = (q: Query, kind: string, a: string, many = false) =>
    q.live(kind, a, who.owner ? undefined : { id: "shown", only: new Map() }, many);
  const sameSight = query();
  /** The grants that show them a field: undefined when every row does, none when no row can. */
  const giving = (kind: string, name: string) => {
    if (who.owner) return undefined;
    const some = givers(c, who, kind, name);
    return some.length > 0 && sameSight.showsAll(topKind(c, kind), some) ? undefined : some;
  };
  /** Whether row `a` shows them this field: undefined when every row does, false when none can. */
  const gate = (
    q: Query,
    kind: string,
    a: string,
    name: string,
    many = false,
  ): string | undefined | false => {
    const by = giving(kind, name);
    if (by === undefined) return undefined;
    if (by.length === 0) return false;
    return q.live(kind, a, { id: `for ${name}`, only: new Map([[topKind(c, kind), by]]) }, many);
  };
  /**
   * The fields among these they may ever read, those shown on the same rows together, so that a
   * statement asks each question once. SQLite refuses one that looks into some 1,000 tables.
   */
  const gated = (kind: string, among: ReadonlyArray<string>) => {
    const grants = grantsOf(c, who, kind);
    const together = new Map<string, Array<string>>();
    for (const name of among) {
      const by = giving(kind, name);
      if (by?.length === 0) continue;
      const which = by === undefined ? "" : by.map((grant) => grants.indexOf(grant)).join();
      const had = together.get(which);
      if (had) had.push(name);
      else together.set(which, [name]);
    }
    return [...together.values()].map((some) => ({
      names: some,
      on: (q: Query, a: string, many = false) => gate(q, kind, a, some[0]!, many) || undefined,
    }));
  };

  const rows = Effect.fnUntraced(function* (
    kind: string,
    pick: Which,
    only?: ReadonlyArray<string>,
  ): Effect.fn.Return<ReadonlyArray<Held>, SqlError.SqlError> {
    if (!opens(kind)) return [];
    const asked = query().records(kind, pick, only);
    return (yield* run<Row>(asked)).map((row) => toRow(c, who, kind, asked, row));
  });

  const titles = (ids: Iterable<string>) =>
    titlesOf(
      {
        c,
        home,
        locale,
        people: one.people,
        files: (some) =>
          filesNamed(one.org, some).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        rows: (kind, some, only) =>
          Effect.map(rows(kind, { ids: some }, only), (held) => held.map(({ row }) => row)),
      },
      ids,
    );

  return {
    c,
    who,
    catalog,
    names,
    facts,
    rights,
    now,
    home,
    locale,
    query,
    run,
    opens,
    seen,
    gate,
    gated,
    rows,
    titles,
  };
});
export type Viewer = Effect.Success<ReturnType<typeof openViewer>>;
