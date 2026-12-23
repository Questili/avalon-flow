import { KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { companyFacts } from "../service/companyFacts.ts";
import type { Drawing } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import { grantsOf, shows, topKind } from "../sight.ts";
import { Query, type Statement } from "../sql.ts";
import type { Company, RawRow } from "../types.ts";
import { toRow, type Row } from "./answers.ts";
import { namesOf, readCatalog } from "./catalog.ts";
import { filesNamed } from "./held.ts";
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
  const codes = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${one.org} ORDER BY code`).map((row) => row.code);
  const facts = yield* companyFacts(one.org);
  const now = one.now ?? `${one.today}T00:00`;
  const home = one.home ?? KIN_DEFAULT_HOME_CURRENCY;
  const rights = rightsOf(c, who);

  const query = () => new Query(c, names, who, now, codes, facts);
  const run = <A extends object>(asked: Statement) =>
    sql.unsafe<A>(asked.text, asked.values as ReadonlyArray<unknown>);
  const opens = (kind: string) =>
    c.kinds[kind] !== undefined && catalog.has(kind) && rights.opens(kind);

  /** Whether row `a` stands and some role of theirs shows it. */
  const seen = (q: Query, kind: string, a: string) =>
    q.live(kind, a, who.owner ? undefined : { id: "shown", only: new Map() });
  /** The roles of theirs that show this field: undefined when every one does, false when none can. */
  const givers = (kind: string, name: string) => {
    if (!rights.reads(kind, name)) return false;
    if (who.owner) return undefined;
    const every = grantsOf(c, who, kind);
    const giving = every.filter((grant) => shows(c, grant, kind, name));
    return giving.length === every.length ? undefined : giving;
  };
  /** Whether row `a` shows them this field: undefined when every row does, false when none can. */
  const gate = (q: Query, kind: string, a: string, name: string): string | undefined | false => {
    const giving = givers(kind, name);
    if (giving === undefined || giving === false) return giving;
    return q.live(kind, a, { id: `for ${name}`, only: new Map([[topKind(c, kind), giving]]) });
  };
  /** Fields the same roles show share one gate, so a long kind doesn't ask the same thing for each. */
  const sharedGate = (kind: string, name: string) => {
    const giving = givers(kind, name);
    if (giving === undefined || giving === false) return giving;
    const every = grantsOf(c, who, kind);
    return giving.map((grant) => every.indexOf(grant)).join(",");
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

  const titles = (ids: Iterable<string>) =>
    titlesOf(
      {
        c,
        home,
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
    query,
    run,
    opens,
    seen,
    gate,
    sharedGate,
    rows,
    titles,
  };
});
export type Viewer = Effect.Success<ReturnType<typeof openViewer>>;
