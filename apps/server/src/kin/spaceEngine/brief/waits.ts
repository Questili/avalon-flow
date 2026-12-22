import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../../durations.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { cx, empty, run, type Rec } from "../engine.ts";
import { walk, type C, type CKind, type Node, type Wait } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { mentioned, PRIVATE, titleOf } from "../service/shapes.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { kindWords } from "../service/words.ts";
import * as Sight from "../sight.ts";
import { Query, type Names, type Statement } from "../sql.ts";
import { namesOf, readCatalog, tableOf } from "../store/catalog.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";

/** One active wait on a Space record, always evaluated inside its viewer's sight. */
export interface SpaceWaitItem {
  readonly space: string;
  readonly spaceName: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly id: string;
  readonly title: string;
  readonly wait: string;
  readonly who: ReadonlyArray<string>;
  readonly by: string | null;
  readonly say: string | undefined;
  readonly state: "late" | "today" | "coming" | "open";
  readonly daysOverdue: number | null;
}

type RecordFacts = {
  readonly by: string;
  readonly at: string;
  readonly changed: string;
  readonly since: string;
};

type Lens = { readonly id: string; readonly only: Sight.Lens };
const SHOWN_LENS: Lens = { id: "shown", only: new Map() };
const PAGE_SIZE = 200;
const DEFAULT_KIND_CAP = 500;
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeStringArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

export const waitKey = (item: Pick<SpaceWaitItem, "space" | "id" | "wait">) =>
  `space_wait:${item.space}:${item.id}:${item.wait}`;

const daysBetween = (fromDay: string, toDay: string) =>
  Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);

/** Uses the host's `SpaceRecords` when provided, else builds a reader over `SqlClient`. */
export const spaceStoreForBrief = Effect.fn("SpaceBrief.store")(function* () {
  const existing = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(existing)) return existing.value;
  const sql = yield* SqlClient.SqlClient;
  const moment = Effect.fn("SpaceBrief.moment")(
    function* (org: string) {
      const zone = yield* ownerZone(org as KinOrgId);
      return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const home = (org: string) =>
    homeCurrency(org as KinOrgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  return yield* makeSqlSpaceStore({ moment, home });
});

const readPeopleNames = Effect.fn("SpaceBrief.peopleNames")(function* (
  orgId: string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; name: string }>`
    SELECT person_id AS id, display_name AS name FROM kin_people
      WHERE org_id = ${orgId} AND ${sql.in("person_id", ids)}
    UNION ALL
    SELECT agent_id AS id, display_name AS name FROM kin_agents
      WHERE org_id = ${orgId} AND ${sql.in("agent_id", ids)}`;
  return new Map(rows.map(({ id, name }) => [id, name]));
});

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
  return { lens: narrowed.length === 0 ? SHOWN_LENS : { id: narrowed.join(";"), only } };
};

/**
 * Builds viewer-scoped SQL for one `waits` rule on one kind, matching `spaceEngine/waits/query.ts`.
 * Returns `undefined` when this viewer may not read the kind, `done`, `while`, or `on`.
 */
const buildWaitStatement = (
  c: C,
  names: Names,
  who: Who,
  moment: string,
  currencies: ReadonlyArray<string>,
  kind: CKind,
  wait: Wait,
): { readonly statement: Statement; readonly titleType: string | undefined } | undefined => {
  if (!kind.done) return undefined;
  if (!who.owner && Sight.grantsOf(c, who, kind.name).length === 0) return undefined;
  const doneHave = lensFor(c, who, kind.done, kind.name);
  const whoHave = lensFor(c, who, wait.who, kind.name);
  const whileHave = wait.while ? lensFor(c, who, wait.while, kind.name) : { lens: undefined };
  if (!doneHave || !whoHave || !whileHave) return undefined;

  const q = new Query(c, names, who, moment, currencies);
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
  const mine = who.owner ? undefined : SHOWN_LENS;
  const src = q.from(
    kind.name,
    (a) => [
      q.live(kind.name, a, mine),
      doneHave.lens && doneHave.lens !== mine && q.live(kind.name, a, doneHave.lens),
      whoHave.lens && whoHave.lens !== mine && q.live(kind.name, a, whoHave.lens),
      whileHave.lens && whileHave.lens !== mine && q.live(kind.name, a, whileHave.lens),
    ],
    needs,
  );
  const at = src.place;
  const whoExpr = q.expr(wait.who, at, { lens: whoHave.lens });
  const conds = [
    `COALESCE(${q.expr(kind.done, at, { lens: doneHave.lens })}, 0) <> 1`,
    ...(wait.while ? [`COALESCE(${q.expr(wait.while, at, { lens: whileHave.lens })}, 0) = 1`] : []),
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

  return {
    statement: q.done(
      `${src.with}SELECT (SELECT id FROM kin_engine_ids WHERE rid = ${at.a}.rid) AS id, ${whoExpr} AS who, ${byExpr} AS by_val, ${titleExpr} AS title ${src.from} AND ${conds.join(" AND ")}`,
    ),
    titleType: titleNode?.ty.t,
  };
};

const holdersFromSql = (value: unknown): ReadonlyArray<string> => {
  if (typeof value !== "string" || value.trim() === "") return [];
  if (value.startsWith("[")) {
    const parsed = Option.getOrUndefined(decodeStringArray(value));
    if (parsed !== undefined) return parsed.filter((one) => one.trim() !== "");
  }
  return [value];
};

const readRecordFacts = Effect.fn("SpaceBrief.recordFacts")(function* (
  orgId: string,
  kind: string,
  ids: ReadonlyArray<string>,
) {
  const out = new Map<string, RecordFacts>();
  if (ids.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const table = catalog.get(kind);
  if (table === undefined) return out;
  for (let start = 0; start < ids.length; start += 250) {
    const chunk = ids.slice(start, start + 250);
    const rows = yield* sql.unsafe<{
      id: string;
      added_by: string;
      added_at: string;
      changed_at: string;
      stage_since: string;
    }>(
      `SELECT i.id, t.added_by, t.added_at, t.changed_at, t.stage_since
        FROM ${tableOf(table.kind)} t
        JOIN kin_engine_ids i ON i.rid = t.rid
        WHERE i.org_id = ? AND i.kind = ? AND i.id IN (SELECT value FROM json_each(?))`,
      [orgId, table.kind, encodeIds(chunk)],
    );
    for (const row of rows)
      out.set(row.id, {
        by: row.added_by,
        at: row.added_at,
        changed: row.changed_at,
        since: row.stage_since,
      });
  }
  return out;
});

const plainCell = (value: Raw | undefined): Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.values(value).reduce((sum, minor) => sum + minor, 0)
    : (value ?? null);

const buildEvalRecord = (
  c: C,
  row: RawRow,
  facts: RecordFacts | undefined,
  now: string,
  me: string,
) => {
  const cells = Object.fromEntries(
    Object.entries(row.cells).map(([name, value]) => [name, plainCell(value)]),
  );
  const record: Rec = {
    id: row.id,
    kind: row.kind,
    stage: row.stage ?? "",
    rev: row.rev,
    cur: row.currency ?? "",
    f: cells,
    by: facts?.by ?? "",
    at: facts?.at ?? "2000-01-01T00:00",
    changed: facts?.changed ?? "2000-01-01T00:00",
    since: facts?.since ?? "2000-01-01T00:00",
  };
  const evalCx = cx(c, { ...empty(c, now.slice(0, 10)), now }, me);
  const worked: Array<Raw> = [];
  for (const value of Object.values(c.kinds[row.kind]!.values)) {
    if (Object.hasOwn(row.cells, value.name)) worked[value.i] = cells[value.name] ?? null;
  }
  evalCx.memo.set(record, worked);
  return { evalCx, record };
};

/** Evaluates a formula strictly over cells and facts this viewer may read; undefined if any read is hidden. */
const evalVisible = (
  c: C,
  who: Who,
  row: RawRow,
  facts: RecordFacts | undefined,
  node: Node,
  evalCx: ReturnType<typeof cx>,
  record: Rec,
): Raw | undefined => {
  if (node.op === "if") {
    const cond = evalVisible(c, who, row, facts, node.c, evalCx, record);
    if (cond === undefined) return undefined;
    return evalVisible(c, who, row, facts, cond === true ? node.a : node.b, evalCx, record);
  }
  if (node.op === "and") {
    const left = evalVisible(c, who, row, facts, node.a, evalCx, record);
    if (left === false) return false;
    if (left === undefined) return undefined;
    return evalVisible(c, who, row, facts, node.b, evalCx, record);
  }
  if (node.op === "or") {
    const left = evalVisible(c, who, row, facts, node.a, evalCx, record);
    if (left === true) return true;
    if (left === undefined) return undefined;
    return evalVisible(c, who, row, facts, node.b, evalCx, record);
  }
  let readable = true;
  walk(node, (one) => {
    if (!readable) return;
    if (one.op === "agg" || one.op === "via") {
      readable = false;
      return;
    }
    if (one.op === "stage" && row.stage === null) {
      readable = false;
      return;
    }
    if (one.op === "field" && !Object.hasOwn(row.cells, one.name)) {
      readable = false;
      return;
    }
    if (one.op === "value" && !Object.hasOwn(row.cells, one.name)) {
      readable = false;
      return;
    }
    if (one.op === "fact" && (facts === undefined || !Sight.canHave(c, who, row.kind, one.name))) {
      readable = false;
    }
  });
  if (!readable) return undefined;
  return run(evalCx, node, record);
};

const holdersFrom = (value: Raw | undefined): ReadonlyArray<string> => {
  if (typeof value === "string" && value.trim() !== "") return [value];
  if (Array.isArray(value))
    return value.filter((one): one is string => typeof one === "string" && one.trim() !== "");
  return [];
};

const classifyWait = (
  by: string | null,
  today: string,
  now: string,
): { readonly state: SpaceWaitItem["state"]; readonly daysOverdue: number | null } => {
  if (by === null || by === "") return { state: "open", daysOverdue: null };
  const day = by.slice(0, 10);
  if (by < now.slice(0, by.length)) {
    const days = Math.max(0, daysBetween(day, today));
    return { state: "late", daysOverdue: days };
  }
  if (day === today) return { state: "today", daysOverdue: null };
  return { state: "coming", daysOverdue: null };
};

const kindNeedsFacts = (kind: CKind) => {
  let needed = false;
  const inspect = (node: Node | undefined) => {
    if (!node || needed) return;
    walk(node, (one) => {
      if (one.op === "fact") needed = true;
    });
  };
  inspect(kind.done);
  for (const wait of kind.waits) {
    inspect(wait.who);
    inspect(wait.until);
    inspect(wait.while);
  }
  return needed;
};

const pageVisibleRows = Effect.fn("SpaceBrief.pageRows")(function* (
  store: SpaceStore,
  orgId: string,
  who: Who,
  kind: string,
  cap: number,
) {
  const rows: Array<RawRow> = [];
  let cursor: string | undefined;
  while (rows.length < cap) {
    const answer = yield* store.list(orgId, who, {
      kind,
      size: Math.min(PAGE_SIZE, cap - rows.length),
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined || answer.rows.length === 0) break;
    rows.push(...answer.rows);
    if (answer.next === undefined) break;
    cursor = answer.next;
  }
  return rows;
});

/**
 * Reads every active wait across all live, non-paused Spaces visible to `who`.
 * Uses viewer-scoped SQL (`Query`, matching `spaceEngine/waits/query.ts`) on SQLite and falls back
 * to `SpaceStore.list` for in-memory stores without SQLite tables.
 */
export const readSpaceWaits = Effect.fn("SpaceBrief.readWaits")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly at: number;
  readonly zone: string;
  readonly home?: string | undefined;
  readonly store?: SpaceStore | undefined;
  readonly company?: Company | undefined;
  readonly forPersonId?: string | undefined;
  readonly capPerKind?: number | undefined;
}) {
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = input.company ?? (yield* store.company(input.orgId));
  if (company.sources.length === 0) return [] as ReadonlyArray<SpaceWaitItem>;
  const outlines = outlinesFor(company);
  const now = timeIn(input.at, input.zone).slice(0, 16);
  const today = now.slice(0, 10);
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(input.orgId);

  if (catalog.size > 0) {
    const names = namesOf(catalog);
    const currencies = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
      WHERE org_id = ${input.orgId} ORDER BY code`).map((row) => row.code);
    type SqlPending = {
      readonly space: string;
      readonly spaceName: string;
      readonly kind: string;
      readonly kindLabel: string;
      readonly id: string;
      readonly rawTitle: string | number | null;
      readonly titleType: string | undefined;
      readonly wait: string;
      readonly who: ReadonlyArray<string>;
      readonly by: string | null;
      readonly say: string | undefined;
      readonly state: SpaceWaitItem["state"];
      readonly daysOverdue: number | null;
    };
    const pending: Array<SqlPending> = [];
    const linkIds = new Set<string>();
    const personIds = new Set<string>();

    for (const outline of outlines) {
      if (company.paused.has(outline.space)) continue;
      for (const kindName of outline.kinds) {
        const kind = company.c.kinds[kindName];
        if (kind === undefined || kind.waits.length === 0 || !catalog.has(kindName)) continue;
        const kindLabel = kindWords(kindName, kind.d as never).one;
        for (const wait of kind.waits) {
          const built = buildWaitStatement(
            company.c,
            names,
            input.who,
            now,
            currencies,
            kind,
            wait,
          );
          if (built === undefined) continue;
          const found = yield* sql.unsafe<{
            id: string;
            who: unknown;
            by_val: string | null;
            title: string | number | null;
          }>(built.statement.text, built.statement.values as ReadonlyArray<unknown>);
          for (const row of found) {
            const holders = holdersFromSql(row.who);
            if (holders.length === 0) continue;
            if (input.forPersonId !== undefined && !holders.includes(input.forPersonId)) continue;
            const by = typeof row.by_val === "string" && row.by_val !== "" ? row.by_val : null;
            const { state, daysOverdue } = classifyWait(by, today, now);
            if (typeof row.title === "string" && row.title !== "") {
              if (built.titleType === "link") linkIds.add(row.title);
              else if (built.titleType === "links") {
                for (const id of holdersFromSql(row.title)) linkIds.add(id);
              } else if (built.titleType === "person") personIds.add(row.title);
              else if (built.titleType === "people") {
                for (const id of holdersFromSql(row.title)) personIds.add(id);
              }
            }
            pending.push({
              space: outline.space,
              spaceName: outline.name,
              kind: kindName,
              kindLabel,
              id: row.id,
              rawTitle: row.title,
              titleType: built.titleType,
              wait: wait.name,
              who: holders,
              by,
              say: wait.say,
              state,
              daysOverdue,
            });
          }
        }
      }
    }

    if (pending.length === 0) return [] as ReadonlyArray<SpaceWaitItem>;
    const resolvedTitles =
      linkIds.size === 0
        ? new Map<string, string>()
        : yield* store.titles(input.orgId, input.who, [...linkIds]);
    const resolvedPeople = yield* readPeopleNames(input.orgId, [...personIds]);

    return pending.map(({ rawTitle, titleType, ...item }): SpaceWaitItem => {
      let title = item.kindLabel;
      if (rawTitle !== null && rawTitle !== undefined) {
        if (titleType === "link" && typeof rawTitle === "string") {
          title = resolvedTitles.get(rawTitle) ?? PRIVATE;
        } else if (titleType === "links" && typeof rawTitle === "string") {
          const ids = holdersFromSql(rawTitle);
          title = ids.length === 0 ? item.kindLabel : (resolvedTitles.get(ids[0]!) ?? PRIVATE);
        } else if (titleType === "person" && typeof rawTitle === "string") {
          title = resolvedPeople.get(rawTitle) ?? item.kindLabel;
        } else if (titleType === "people" && typeof rawTitle === "string") {
          const namesText = holdersFromSql(rawTitle)
            .map((id) => resolvedPeople.get(id) ?? "Someone")
            .join(", ");
          title = namesText || item.kindLabel;
        } else {
          const text = String(rawTitle).trim();
          if (text !== "") title = text;
        }
      }
      return { ...item, title };
    });
  }

  // Fallback for in-memory stores without SQLite engine tables.
  const cap = input.capPerKind ?? DEFAULT_KIND_CAP;
  const home = input.home ?? (yield* homeCurrency(input.orgId as KinOrgId));

  type Pending = {
    readonly space: string;
    readonly spaceName: string;
    readonly kind: string;
    readonly kindLabel: string;
    readonly row: RawRow;
    readonly wait: string;
    readonly who: ReadonlyArray<string>;
    readonly by: string | null;
    readonly say: string | undefined;
    readonly state: SpaceWaitItem["state"];
    readonly daysOverdue: number | null;
  };
  const pending: Array<Pending> = [];
  const rowsForLookup: Array<RawRow> = [];

  for (const outline of outlines) {
    if (company.paused.has(outline.space)) continue;
    for (const kindName of outline.kinds) {
      const kind = company.c.kinds[kindName];
      if (kind === undefined || kind.waits.length === 0) continue;
      if (!input.who.owner && Sight.grantsOf(company.c, input.who, kindName).length === 0) continue;
      const rows = yield* pageVisibleRows(store, input.orgId, input.who, kindName, cap);
      if (rows.length === 0) continue;
      const factsMap = kindNeedsFacts(kind)
        ? yield* readRecordFacts(
            input.orgId,
            kindName,
            rows.map((row) => row.id),
          )
        : new Map<string, RecordFacts>();
      const kindLabel = kindWords(kindName, kind.d as never).one;

      for (const row of rows) {
        const facts = factsMap.get(row.id);
        const { evalCx, record } = buildEvalRecord(company.c, row, facts, now, input.who.id);
        if (kind.done !== undefined) {
          const done = evalVisible(company.c, input.who, row, facts, kind.done, evalCx, record);
          if (done === undefined || done === true) continue;
        }
        let addedRow = false;
        for (const wait of kind.waits) {
          if (wait.while !== undefined) {
            const active = evalVisible(
              company.c,
              input.who,
              row,
              facts,
              wait.while,
              evalCx,
              record,
            );
            if (active !== true) continue;
          }
          const holders = holdersFrom(
            evalVisible(company.c, input.who, row, facts, wait.who, evalCx, record),
          );
          if (holders.length === 0) continue;
          if (input.forPersonId !== undefined && !holders.includes(input.forPersonId)) continue;
          const dueVal =
            wait.until === undefined
              ? null
              : evalVisible(company.c, input.who, row, facts, wait.until, evalCx, record);
          const by = typeof dueVal === "string" && dueVal !== "" ? dueVal : null;
          const { state, daysOverdue } = classifyWait(by, today, now);
          if (!addedRow) {
            rowsForLookup.push(row);
            addedRow = true;
          }
          pending.push({
            space: outline.space,
            spaceName: outline.name,
            kind: kindName,
            kindLabel,
            row,
            wait: wait.name,
            who: holders,
            by,
            say: wait.say,
            state,
            daysOverdue,
          });
        }
      }
    }
  }

  if (pending.length === 0) return [] as ReadonlyArray<SpaceWaitItem>;
  const { records, people } = mentioned(company.c, rowsForLookup);
  people.add(input.who.id);
  const titles = yield* store.titles(input.orgId, input.who, [...records]);
  const peopleNames = yield* readPeopleNames(input.orgId, [...people]);
  const lookup = { titles, people: peopleNames, home };

  return pending.map(({ row, ...item }) => ({
    ...item,
    id: row.id,
    title: titleOf(company.c, row, lookup),
  }));
});

/**
 * Only waits visible to EVERY viewer in a group message, with no field or title any of them
 * cannot open.
 */
export const readSharedSpaceWaits = Effect.fn("SpaceBrief.readSharedWaits")(function* (input: {
  readonly orgId: string;
  readonly viewers: ReadonlyArray<Who>;
  readonly at: number;
  readonly zone: string;
  readonly home?: string | undefined;
  readonly store?: SpaceStore | undefined;
  readonly forPersonId?: string | undefined;
}) {
  if (input.viewers.length === 0) return [] as ReadonlyArray<SpaceWaitItem>;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0) return [] as ReadonlyArray<SpaceWaitItem>;
  if (input.viewers.length === 1)
    return yield* readSpaceWaits({
      orgId: input.orgId,
      who: input.viewers[0]!,
      at: input.at,
      zone: input.zone,
      home: input.home,
      store,
      company,
      forPersonId: input.forPersonId,
    });
  const perViewer = yield* Effect.forEach(input.viewers, (who) =>
    readSpaceWaits({
      orgId: input.orgId,
      who,
      at: input.at,
      zone: input.zone,
      home: input.home,
      store,
      company,
      forPersonId: input.forPersonId,
    }),
  );
  const first = perViewer[0] ?? [];
  const maps = perViewer
    .slice(1)
    .map((items) => new Map(items.map((item) => [waitKey(item), item])));
  const shared: Array<SpaceWaitItem> = [];
  for (const item of first) {
    const key = waitKey(item);
    const matches = maps.map((map) => map.get(key));
    if (matches.some((other) => other === undefined)) continue;
    const all = [item, ...(matches as ReadonlyArray<SpaceWaitItem>)];
    // Never reveal a linked title or due date hidden from any viewer in the chat.
    const safeTitle = all.some((one) => one.title === PRIVATE)
      ? item.kindLabel
      : all.every((one) => one.title === item.title)
        ? item.title
        : item.kindLabel;
    const sameDue = all.every((one) => one.by === item.by);
    shared.push(
      sameDue
        ? { ...item, title: safeTitle }
        : { ...item, title: safeTitle, by: null, state: "open", daysOverdue: null },
    );
  }
  return shared;
});
