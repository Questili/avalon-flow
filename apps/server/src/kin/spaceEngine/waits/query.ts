import type { KinEngineWaitItem, KinEngineWaitsResult } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import type { CompanyDetails } from "../companyDetails.ts";
import { compile, type C, type CKind, type Def, type Node, type Wait } from "../lang.ts";
import { heldIn, withHeldRoles } from "../roles.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { outlinesFor, type SpaceOutline } from "../service/compose.ts";
import { kindWords } from "../service/words.ts";
import * as Sight from "../sight.ts";
import { Query, type Names, type Statement } from "../sql.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import type { Source, Who } from "../types.ts";

type Lens = { readonly id: string; readonly only: Sight.Lens };
const SHOWN: Lens = { id: "shown", only: new Map() };

export type LiveSpaces = {
  readonly c: C;
  readonly sources: ReadonlyArray<Source>;
  readonly definition: number;
  readonly paused: ReadonlySet<string>;
  readonly outlines: ReadonlyArray<SpaceOutline>;
  readonly catalog: Catalog;
  readonly names: Names;
  readonly currencies: ReadonlyArray<string>;
  readonly facts: CompanyDetails;
};

export type ActiveWaitRow = {
  readonly space: string;
  readonly spaceName: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly recordId: string;
  readonly wait: string;
  readonly title: string;
  readonly addedBy: string;
  readonly rev: number;
  readonly who: string | null;
  readonly by: string | undefined;
  readonly say: string | undefined;
};

const compiledCaches = new WeakMap<
  SqlClient.SqlClient,
  Map<
    string,
    { readonly definition: number; readonly live: Omit<LiveSpaces, "currencies" | "facts"> }
  >
>();
const cacheFor = (sql: SqlClient.SqlClient) => {
  let map = compiledCaches.get(sql);
  if (map === undefined) {
    map = new Map();
    compiledCaches.set(sql, map);
  }
  return map;
};

const lensFor = (
  c: C,
  who: Who,
  node: Node,
  kind: string,
): { readonly lens: Lens | undefined } | undefined => {
  if (who.owner) return { lens: undefined };
  const only = Sight.lensOf(c, who, node, kind);
  if (!only) return undefined;
  const narrowed = [...only].flatMap(([top, grants]) => {
    const every = Sight.grantsOf(c, who, top);
    return grants.length < every.length
      ? [`${top}:${grants.map((g) => every.indexOf(g)).join()}`]
      : [];
  });
  return { lens: narrowed.length === 0 ? SHOWN : { id: narrowed.join(";"), only } };
};

/**
 * Builds the viewer-scoped SQL for one `waits` rule on one kind, matching `visibleWaits` in
 * `view.ts`. Returns `undefined` when this viewer may not read the kind, `done`, `while` or `on`.
 */
export function buildWaitStatement(
  c: C,
  names: Names,
  who: Who,
  moment: string,
  currencies: ReadonlyArray<string>,
  facts: CompanyDetails,
  kind: CKind,
  wait: Wait,
  options?: { readonly onlyWho?: string | undefined; readonly recordId?: string | undefined },
): Statement | undefined {
  if (!kind.done) return undefined;
  if (!who.owner && Sight.grantsOf(c, who, kind.name).length === 0) return undefined;
  const doneHave = lensFor(c, who, kind.done, kind.name);
  const whoHave = lensFor(c, who, wait.who, kind.name);
  const whileHave = wait.while ? lensFor(c, who, wait.while, kind.name) : { lens: undefined };
  if (!doneHave || !whoHave || !whileHave) return undefined;

  const q = new Query(c, names, who, moment, currencies, facts);
  const untilHave = wait.until ? lensFor(c, who, wait.until, kind.name) : undefined;
  const titleField = kind.d.title;
  const titleNode = titleField === undefined ? undefined : q.node(kind.name, titleField);
  const titleHave = titleNode ? lensFor(c, who, titleNode, kind.name) : undefined;

  const needs: Array<{ readonly node: Node; readonly lens: Lens | undefined }> = [
    { node: kind.done, lens: doneHave.lens },
    { node: wait.who, lens: whoHave.lens },
    ...(wait.while ? [{ node: wait.while, lens: whileHave.lens }] : []),
    ...(wait.until && untilHave ? [{ node: wait.until, lens: untilHave.lens }] : []),
    ...(titleNode && titleHave ? [{ node: titleNode, lens: titleHave.lens }] : []),
  ];
  const mine = who.owner ? undefined : SHOWN;
  const src = q.from(
    kind.name,
    (a) => [
      q.live(kind.name, a, mine),
      doneHave.lens && doneHave.lens !== mine && q.live(kind.name, a, doneHave.lens),
      whoHave.lens && whoHave.lens !== mine && q.live(kind.name, a, whoHave.lens),
      whileHave.lens && whileHave.lens !== mine && q.live(kind.name, a, whileHave.lens),
      options?.recordId !== undefined &&
        `${a}.rid = (SELECT rid FROM kin_engine_ids WHERE kind = ${q.bind(names.kind(kind.name))} AND id = ${q.bind(options.recordId)})`,
    ],
    needs,
  );
  const at = src.place;
  const whoExpr = q.expr(wait.who, at, { lens: whoHave.lens });
  const conds = [
    `COALESCE(${q.expr(kind.done, at, { lens: doneHave.lens })}, 0) <> 1`,
    ...(wait.while ? [`COALESCE(${q.expr(wait.while, at, { lens: whileHave.lens })}, 0) = 1`] : []),
    ...(options?.onlyWho !== undefined ? [`${whoExpr} = ${q.bind(options.onlyWho)}`] : []),
  ];
  const byExpr =
    !wait.until || !untilHave
      ? "NULL"
      : untilHave.lens && untilHave.lens !== mine
        ? `(CASE WHEN ${q.live(kind.name, at.a, untilHave.lens)} THEN ${q.expr(wait.until, at, { lens: untilHave.lens })} END)`
        : q.expr(wait.until, at, { lens: untilHave.lens });
  const titleExpr =
    !titleNode || !titleHave
      ? "NULL"
      : titleHave.lens && titleHave.lens !== mine
        ? `(CASE WHEN ${q.live(kind.name, at.a, titleHave.lens)} THEN ${q.output(titleNode, at, { lens: titleHave.lens })} END)`
        : q.output(titleNode, at, { lens: titleHave.lens });

  return q.done(
    `${src.with}SELECT (SELECT id FROM kin_engine_ids WHERE rid = ${at.a}.rid) AS id, ${at.a}.added_by AS added_by, ${at.a}.rev AS rev, ${whoExpr} AS who, ${byExpr} AS by_val, ${titleExpr} AS title ${src.from} AND ${conds.join(" AND ")}`,
  );
}

/** Loads compiled live Spaces and table catalog for one org, cached by its `definition` number. */
export const loadLiveSpaces = Effect.fn("SpaceWaits.loadLiveSpaces")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [company] = yield* sql<{ definition: number }>`SELECT definition
    FROM kin_engine_companies WHERE org_id = ${orgId}`;
  if (company === undefined) return undefined;
  const used = yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`;
  const currencies = used.map((one) => one.code);
  const facts = yield* companyFacts(orgId);
  const cache = cacheFor(sql);
  const cached = cache.get(orgId);
  if (cached !== undefined && cached.definition === company.definition)
    return { ...cached.live, currencies, facts };
  const spaces = yield* sql<Source & { paused: number }>`SELECT s.space, v.version, v.body, s.paused
    FROM kin_engine_spaces s JOIN kin_engine_versions v
      ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
    WHERE s.org_id = ${orgId} ORDER BY s.space`;
  if (spaces.length === 0) return undefined;
  const sources = spaces.map(({ space, version, body }) => ({ space, version, body }));
  const compiled = compile(sources.map((source) => parse(source.body) as Def));
  if (compiled.problems.length > 0) return undefined;
  const c = withHeldRoles(compiled.c);
  const catalog = yield* readCatalog(orgId);
  const outlines = outlinesFor({ c, sources });
  const live = {
    c,
    sources,
    definition: company.definition,
    paused: new Set(spaces.filter((one) => one.paused === 1).map((one) => one.space)),
    outlines,
    catalog,
    names: namesOf(catalog),
  };
  cache.set(orgId, { definition: company.definition, live });
  return { ...live, currencies, facts };
});

/** Resolves a person's Space roles for `orgId`. */
export const viewerWho = Effect.fn("SpaceWaits.viewerWho")(function* (
  orgId: string,
  person: { readonly id: string; readonly owner: boolean },
) {
  if (person.owner) return { id: person.id, owner: true, roles: [] } satisfies Who;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ space: string; role: string }>`SELECT r.space, r.role
    FROM kin_engine_roles r JOIN kin_engine_spaces s
      ON s.org_id = r.org_id AND s.space = r.space
    WHERE r.org_id = ${orgId} AND r.person = ${person.id} ORDER BY r.space, r.role`;
  return {
    id: person.id,
    owner: false,
    roles: rows.map((row) => heldIn(row.space, row.role)),
  } satisfies Who;
});

/** All active waits visible to `who` across live, unpaused Spaces. */
export const readVisibleWaits = Effect.fn("SpaceWaits.readVisibleWaits")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly moment: string;
  readonly onlyWho?: string | undefined;
  readonly recordId?: string | undefined;
  readonly live?: LiveSpaces | undefined;
}) {
  const live = input.live ?? (yield* loadLiveSpaces(input.orgId));
  if (live === undefined) return [] as ReadonlyArray<ActiveWaitRow>;
  const sql = yield* SqlClient.SqlClient;
  const spaceNameOf = new Map(live.outlines.map((outline) => [outline.space, outline.name]));
  const rows: Array<ActiveWaitRow> = [];
  for (const kind of Object.values(live.c.kinds)) {
    if (kind.waits.length === 0 || kind.done === undefined) continue;
    if (live.paused.has(kind.space)) continue;
    if (!live.catalog.has(kind.name)) continue;
    const spaceName = spaceNameOf.get(kind.space) ?? kind.space;
    const kindLabel = kindWords(kind.name, kind.d as never).one;
    for (const wait of kind.waits) {
      const statement = buildWaitStatement(
        live.c,
        live.names,
        input.who,
        input.moment,
        live.currencies,
        live.facts,
        kind,
        wait,
        {
          ...(input.onlyWho === undefined ? {} : { onlyWho: input.onlyWho }),
          ...(input.recordId === undefined ? {} : { recordId: input.recordId }),
        },
      );
      if (statement === undefined) continue;
      const found = yield* sql.unsafe<{
        id: string;
        added_by: string;
        rev: number;
        who: string | null;
        by_val: string | null;
        title: string | number | null;
      }>(statement.text, statement.values as ReadonlyArray<unknown>);
      for (const one of found) {
        const by = typeof one.by_val === "string" && one.by_val.length > 0 ? one.by_val : undefined;
        const titleText =
          one.title === null || one.title === undefined ? "" : String(one.title).trim();
        rows.push({
          space: kind.space,
          spaceName,
          kind: kind.name,
          kindLabel,
          recordId: one.id,
          wait: wait.name,
          title: titleText,
          addedBy: one.added_by,
          rev: one.rev,
          who: typeof one.who === "string" && one.who.length > 0 ? one.who : null,
          by,
          say: wait.say,
        });
      }
    }
  }
  return rows;
});

const orderItems = (a: KinEngineWaitItem, b: KinEngineWaitItem) =>
  Number(b.late) - Number(a.late) ||
  Number(a.by === undefined) - Number(b.by === undefined) ||
  (a.by !== undefined && b.by !== undefined && a.by !== b.by ? (a.by < b.by ? -1 : 1) : 0) ||
  (a.space < b.space ? -1 : a.space > b.space ? 1 : 0) ||
  (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0) ||
  (a.wait < b.wait ? -1 : a.wait > b.wait ? 1 : 0);

/** Records waiting on `who` across every live, unpaused Space, formatted for Waiting on you and badges. */
export const readMySpaceWaits = Effect.fn("SpaceWaits.readMySpaceWaits")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly moment: string;
}) {
  const today = input.moment.slice(0, 10);
  const raw = yield* readVisibleWaits({
    orgId: input.orgId,
    who: input.who,
    moment: input.moment,
    onlyWho: input.who.id,
  });
  const bySpace: Record<string, number> = {};
  const seenRecordsBySpace = new Map<string, Set<string>>();
  let lateCount = 0;
  const items: Array<KinEngineWaitItem> = [];
  for (const row of raw) {
    const late = row.by !== undefined && row.by < input.moment.slice(0, row.by.length);
    const dueToday = row.by !== undefined && !late && row.by.slice(0, 10) === today;
    if (late) lateCount += 1;
    const set = seenRecordsBySpace.get(row.space) ?? new Set<string>();
    set.add(row.recordId);
    seenRecordsBySpace.set(row.space, set);
    items.push({
      space: row.space,
      spaceName: row.spaceName,
      kind: row.kind,
      kindLabel: row.kindLabel,
      recordId: row.recordId,
      wait: row.wait,
      title: row.title || row.kindLabel,
      ...(row.say === undefined ? {} : { say: row.say }),
      ...(row.by === undefined ? {} : { by: row.by }),
      late,
      dueToday,
    });
  }
  items.sort(orderItems);
  for (const [space, records] of seenRecordsBySpace) bySpace[space] = records.size;
  return {
    asOf: input.moment,
    total: items.length,
    late: lateCount,
    bySpace,
    items,
  } satisfies KinEngineWaitsResult;
});

/** Checks if `recordId` is currently live and `done = true` under full company sight, returning metadata. */
export const readRecordDoneState = Effect.fn("SpaceWaits.readRecordDoneState")(function* (input: {
  readonly orgId: string;
  readonly live: LiveSpaces;
  readonly kindName: string;
  readonly recordId: string;
  readonly moment: string;
}) {
  const { live, kindName, recordId, moment } = input;
  const kind = live.c.kinds[kindName];
  if (kind === undefined || kind.done === undefined || !live.catalog.has(kindName))
    return undefined;
  const owner: Who = { id: "", owner: true, roles: [] };
  const q = new Query(live.c, live.names, owner, moment, live.currencies, live.facts);
  const titleField = kind.d.title;
  const titleNode = titleField === undefined ? undefined : q.node(kindName, titleField);
  const src = q.from(
    kindName,
    (a) => [
      `${a}.gone_at IS NULL`,
      `${a}.rid = (SELECT rid FROM kin_engine_ids WHERE kind = ${q.bind(live.names.kind(kindName))} AND id = ${q.bind(recordId)})`,
    ],
    [
      { node: kind.done, lens: undefined },
      ...(titleNode ? [{ node: titleNode, lens: undefined }] : []),
    ],
  );
  const at = src.place;
  const titleExpr = titleNode ? q.output(titleNode, at, {}) : "NULL";
  const statement = q.done(
    `${src.with}SELECT ${at.a}.rid AS rid, ${at.a}.rev AS rev, ${at.a}.added_by AS added_by, COALESCE(${q.expr(kind.done, at, {})}, 0) AS is_done, ${titleExpr} AS title ${src.from}`,
  );
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql.unsafe<{
    rid: number;
    rev: number;
    added_by: string;
    is_done: number;
    title: string | number | null;
  }>(statement.text, statement.values as ReadonlyArray<unknown>);
  if (row === undefined) return undefined;
  const spaceName =
    live.outlines.find((outline) => outline.space === kind.space)?.name ?? kind.space;
  const kindLabel = kindWords(kind.name, kind.d as never).one;
  return {
    rid: row.rid,
    rev: row.rev,
    addedBy: row.added_by,
    done: row.is_done === 1,
    title: row.title === null || row.title === undefined ? "" : String(row.title).trim(),
    space: kind.space,
    spaceName,
    kind: kind.name,
    kindLabel,
  };
});

/**
 * Checks if `who` can open `recordId` of `kindName` and observe `done = true` within their own
 * sight, returning their visible title (never leaks hidden records, titles, or completion state).
 */
export const readVisibleRecordTitle = Effect.fn("SpaceWaits.readVisibleRecordTitle")(
  function* (input: {
    readonly live: LiveSpaces;
    readonly who: Who;
    readonly kindName: string;
    readonly recordId: string;
    readonly moment: string;
  }) {
    const { live, who, kindName, recordId, moment } = input;
    const kind = live.c.kinds[kindName];
    if (kind === undefined || kind.done === undefined || !live.catalog.has(kindName))
      return undefined;
    if (!who.owner && Sight.grantsOf(live.c, who, kindName).length === 0) return undefined;
    const doneHave = lensFor(live.c, who, kind.done, kindName);
    if (!doneHave) return undefined;
    const q = new Query(live.c, live.names, who, moment, live.currencies, live.facts);
    const titleField = kind.d.title;
    const titleNode = titleField === undefined ? undefined : q.node(kindName, titleField);
    const titleHave = titleNode ? lensFor(live.c, who, titleNode, kindName) : undefined;
    const mine = who.owner ? undefined : SHOWN;
    const src = q.from(
      kindName,
      (a) => [
        q.live(kindName, a, mine),
        doneHave.lens && doneHave.lens !== mine && q.live(kindName, a, doneHave.lens),
        `${a}.rid = (SELECT rid FROM kin_engine_ids WHERE kind = ${q.bind(live.names.kind(kindName))} AND id = ${q.bind(recordId)})`,
      ],
      [
        { node: kind.done, lens: doneHave.lens },
        ...(titleNode && titleHave ? [{ node: titleNode, lens: titleHave.lens }] : []),
      ],
    );
    const at = src.place;
    const titleExpr =
      !titleNode || !titleHave
        ? "NULL"
        : titleHave.lens && titleHave.lens !== mine
          ? `(CASE WHEN ${q.live(kindName, at.a, titleHave.lens)} THEN ${q.output(titleNode, at, { lens: titleHave.lens })} END)`
          : q.output(titleNode, at, { lens: titleHave.lens });
    const statement = q.done(
      `${src.with}SELECT ${titleExpr} AS title ${src.from} AND COALESCE(${q.expr(kind.done, at, { lens: doneHave.lens })}, 0) = 1`,
    );
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql.unsafe<{ title: string | number | null }>(
      statement.text,
      statement.values as ReadonlyArray<unknown>,
    );
    if (row === undefined) return undefined;
    const kindLabel = kindWords(kind.name, kind.d as never).one;
    const text = row.title === null || row.title === undefined ? "" : String(row.title).trim();
    return text || kindLabel;
  },
);

/** Runs `readMySpaceWaits` inside a read-only transaction if called standalone. */
export const readMySpaceWaitsReadOnly = (input: Parameters<typeof readMySpaceWaits>[0]) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    NodeSqliteClient.readOnly(sql.withTransaction(readMySpaceWaits(input))),
  );
