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
import { walk, type C, type CKind, type Node } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { mentioned, PRIVATE, titleOf } from "../service/shapes.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { kindWords } from "../service/words.ts";
import { canHave, grantsOf } from "../sight.ts";
import { readCatalog, tableOf } from "../store/catalog.ts";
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

const PAGE_SIZE = 200;
const DEFAULT_KIND_CAP = 500;
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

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
    if (one.op === "fact" && (facts === undefined || !canHave(c, who, row.kind, one.name))) {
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
 * Isolated here so swapping onto `spaceEngine/waits` once merged is a single adapter change.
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
  if (company.sources.length === 0) return [];
  const outlines = outlinesFor(company);
  const now = timeIn(input.at, input.zone).slice(0, 16);
  const today = now.slice(0, 10);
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
      if (!input.who.owner && grantsOf(company.c, input.who, kindName).length === 0) continue;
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

  if (pending.length === 0) return [];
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
  if (input.viewers.length === 0) return [];
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0) return [];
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
