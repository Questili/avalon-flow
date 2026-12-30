import type {
  AvalonEngineLiveEvent,
  AvalonEngineLiveSubscribeInput,
} from "@t3tools/contracts/avalonEngineLive";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import type { CompanyDetails } from "../companyDetails.ts";
import { eyes, find, type Rec } from "../engine.ts";
import { dayTurns, ownerZone } from "../../work/recordRows.ts";
import { ANY, type C, type CGrant } from "../lang.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { allReads, canHave } from "../sight.ts";
import { Query } from "../sql.ts";
import { toRow, type Row } from "../store/answers.ts";
import { columnOf, namesOf, readCatalog, tableOf, type Catalog } from "../store/catalog.ts";
import { inTurn } from "../store/readTurns.ts";
import type { Company, Raw, SpaceNote, Who } from "../types.ts";
import { climbsFrom, reaches, recordsBelow } from "./climbs.ts";
import type { LiveCursorCodec } from "./cursor.ts";
import { pageScopeFor, sightAffectingFields, type PageScope } from "./scope.ts";
import { loadSightRecords, stateAt } from "./sight.ts";

const BURST_WINDOW = Duration.millis(80);
const BURST_MAX = 512;
/** Rows read at a time. A longer run is read in turns, never cut. */
const PAGE = 500;
const MAX_RECORDS_NAMED = 25;
const CACHE_CAP = 64;

export interface LoggedChange {
  readonly seq: number;
  readonly kindName: string | null;
  readonly rid: number | null;
  readonly id: string | null;
  readonly op: "add" | "edit" | "move" | "reverse" | "publish" | "pause" | "roles";
  readonly was: string;
  readonly became: string;
}

/**
 * Shared short-lived burst cache: when 25 open subscribers wake on the same commit range
 * `(org, afterSeq, upToSeq)`, the change log is read from SQLite once and shared across all 25.
 */
export const makeBurstCache = () => {
  const entries = new Map<string, ReadonlyArray<LoggedChange>>();
  const read = Effect.fn("SpaceLive.readBurst")(function* (
    org: string,
    afterSeq: number,
    upToSeq: number,
  ) {
    const key = `${org}:${afterSeq}:${upToSeq}`;
    const hit = entries.get(key);
    if (hit !== undefined) return hit;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<LoggedChange>`
      SELECT c.seq, k.name AS "kindName", c.rid, i.id, c.op, c.was, c.became
      FROM avalon_engine_changes c
      LEFT JOIN avalon_engine_kinds k ON k.kind = c.kind
      LEFT JOIN avalon_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${org} AND c.seq > ${afterSeq} AND c.seq <= ${upToSeq}
      ORDER BY c.seq
      LIMIT ${PAGE}`;
    if (entries.size >= CACHE_CAP) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    entries.set(key, rows);
    return rows;
  });
  return { read };
};

type BurstCache = ReturnType<typeof makeBurstCache>;

const asJson = (value: unknown) => JSON.stringify(value);
const parseRecordJson = (text: string) => JSON.parse(text) as Record<string, Raw>;
const roleNoteFor = (text: string, personId: string): boolean => {
  try {
    const note = JSON.parse(text) as SpaceNote;
    return note.did === "roles" && (note.person === null || note.person === personId);
  } catch {
    return true;
  }
};

const changedFieldNames = (
  catalog: Catalog,
  kindName: string,
  json: string,
): ReadonlyArray<string> => {
  const table = catalog.get(kindName);
  if (!table) return [];
  const parsed = parseRecordJson(json);
  const out: Array<string> = [];
  for (const key of Object.keys(parsed)) {
    const name = key === "stage" ? "stage" : table.ever.get(Number(key))?.name;
    if (name !== undefined) out.push(name);
  }
  return out;
};

/** What the viewer can read somewhere on `kind` that these fields are, or that is worked out from them. */
const standingOn = (
  c: C,
  who: Who,
  kindName: string,
  changedFields: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...changedFields.filter((name) => canHave(c, who, kindName, name)),
  ...Object.entries(c.kinds[kindName]!.values).flatMap(([name, value]) =>
    canHave(c, who, kindName, name) &&
    allReads(c, value.node, kindName).some(
      (read) => read.kind === kindName && changedFields.includes(read.name),
    )
      ? [name]
      : [],
  ),
];

/** What these grants give together on a record: what they show, and what they let someone do. */
const givenOn = (grants: ReadonlyArray<CGrant>) =>
  [
    ...new Set(
      grants.flatMap((one) => [...(one.show ?? ["*"]), ...[...one.do].map((act) => `do ${act}`)]),
    ),
  ]
    .toSorted()
    .join();

/** Applies `was` field values onto a loaded record to reconstruct its pre-change state. */
const applyWas = (catalog: Catalog, rec: Rec, wasJson: string, op: LoggedChange["op"]): Rec => {
  const table = catalog.get(rec.kind);
  const was = JSON.parse(wasJson) as Record<string, Raw>;
  const fields: Record<string, Raw> = { ...rec.f };
  let stage = rec.stage;
  for (const [key, value] of Object.entries(was)) {
    if (key === "stage") {
      stage = typeof value === "string" ? value : "";
      continue;
    }
    const col = table?.ever.get(Number(key));
    if (!col) continue;
    if (value === null || value === undefined) {
      delete fields[col.name];
    } else {
      fields[col.name] = value;
    }
  }
  const { undone: _undone, ...withoutUndone } = rec;
  return {
    ...(op === "reverse" ? withoutUndone : rec),
    stage,
    f: fields,
  };
};

/**
 * What a single non-owner viewer had of each of `candidates` BEFORE the change, for those they saw,
 * using `Loader` + `eyes` on just those records (O(1), never scans the table).
 */
const hadBefore = Effect.fn("SpaceLive.hadBefore")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  who: Who,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
  candidates: ReadonlyArray<LoggedChange & { readonly id: string; readonly kindName: string }>,
) {
  if (candidates.length === 0) return new Map<string, string>();
  const ids = [...new Set(candidates.map((one) => one.id))];
  const loader = yield* loadSightRecords(org, c, catalog, ids);
  // Also ensure any link targets that appeared in `was` are loaded so `follows`/`see:` can evaluate them.
  const extraIds: Array<string> = [];
  for (const item of candidates) {
    const table = catalog.get(item.kindName);
    if (!table) continue;
    const was = parseRecordJson(item.was);
    for (const [key, value] of Object.entries(was)) {
      const col = table.ever.get(Number(key));
      if (!col || (col.holds !== "link" && col.holds !== "links")) continue;
      if (typeof value === "string") extraIds.push(value);
      else if (Array.isArray(value)) {
        for (const v of value) if (typeof v === "string") extraIds.push(v);
      }
    }
  }
  if (extraIds.length > 0) yield* loadSightRecords(org, c, catalog, extraIds, loader);

  // Reconstruct each record's pre-burst state by reverse-applying every change to it in the burst.
  const byId = Map.groupBy(candidates, (item) => item.id);
  const state = stateAt(c, today, now, facts);
  for (const { rec } of loader.recs.values()) {
    const changes = byId.get(rec.id);
    let before = rec;
    if (changes) {
      for (const change of [...changes].toReversed()) {
        before = applyWas(catalog, before, change.was, change.op);
      }
    }
    state.by[before.kind]?.push(before);
  }
  const at = eyes(c, state, who);
  const had = new Map<string, string>();
  for (const id of byId.keys()) {
    const rec = find(state, id);
    const through = rec && !rec.undone ? at.through(rec) : [];
    if (through.length > 0) had.set(id, givenOn(through));
  }
  return had;
});

/**
 * Checks whether a parent kind change (where the viewer doesn't open the parent kind directly)
 * actually changed visibility (`sawBefore !== seesNow`) of any child record in `childKinds`.
 * Edits to secret parents that never affected this viewer's children emit zero events.
 */
const affectsVisibleChildren = Effect.fn("SpaceLive.affectsVisibleChildren")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  names: ReturnType<typeof namesOf>,
  who: Who,
  today: string,
  now: string | undefined,
  facts: CompanyDetails,
  moment: string,
  codes: ReadonlyArray<string>,
  parentKind: string,
  parentRows: ReadonlyArray<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  >,
  childKinds: ReadonlySet<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const parentRids = [...new Set(parentRows.map((row) => row.rid))];
  const parentIds = [...new Set(parentRows.map((row) => row.id))];
  const parentById = Map.groupBy(parentRows, (row) => row.id);
  const affected: Array<string> = [];
  for (const childKind of childKinds) {
    const climbs = reaches(climbsFrom(c, childKind, who.roles), parentKind);
    let after: number | undefined = 0;
    while (after !== undefined) {
      const below: Effect.Success<ReturnType<typeof recordsBelow>> = yield* recordsBelow(
        catalog,
        childKind,
        climbs,
        parentRids,
        {
          after,
          size: PAGE,
        },
      );
      if (below.length === 0) break;
      const asked = new Query(c, names, who, moment, codes, facts).records(
        childKind,
        { rids: below.map((one) => one.rid) },
        [],
      );
      const nowVisible = new Set(
        (yield* inTurn(
          sql,
          org,
          sql.unsafe<{ rid: number }>(asked.text, asked.values as ReadonlyArray<unknown>),
          true,
        )).map((one) => one.rid),
      );
      const loader = yield* loadSightRecords(org, c, catalog, [
        ...below.map((one) => one.id),
        ...parentIds,
      ]);
      const beforeState = stateAt(c, today, now, facts);
      const before = new Map<string, Rec>();
      for (const { rec } of loader.recs.values()) {
        const was = (parentById.get(rec.id) ?? []).reduceRight(
          (one, change) => applyWas(catalog, one, change.was, change.op),
          rec,
        );
        before.set(was.id, was);
        beforeState.by[was.kind]?.push(was);
      }
      const at = eyes(c, beforeState, who);
      const differs = below.some(({ rid, id }) => {
        const rec = before.get(id);
        const saw = rec !== undefined && !rec.undone && (!at.see || at.see(rec));
        return saw !== nowVisible.has(rid);
      });
      if (differs) {
        affected.push(childKind);
        break;
      }
      after = below.length < PAGE ? undefined : below.at(-1)!.rid;
    }
  }
  return affected;
});

/**
 * Narrows child-kind rows on a record page to those that actually point at `targetId` now or did
 * before the change (`was`), so unrelated sibling records never trigger a refetch.
 */
const filterLinkedToRecord = Effect.fn("SpaceLive.filterLinkedToRecord")(function* (
  org: string,
  catalog: Catalog,
  targetId: string,
  { linkedFields, linkedParts }: NonNullable<PageScope["record"]>,
  partFieldOf: (part: string) => string,
  rows: ReadonlyArray<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  >,
) {
  if (linkedFields.size === 0 || rows.length === 0) return rows;
  const sql = yield* SqlClient.SqlClient;
  const [target] = yield* sql<{ rid: number }>`
    SELECT rid FROM avalon_engine_ids WHERE org_id = ${org} AND id = ${targetId}`;
  if (!target) return rows;
  const targetRid = target.rid;

  const kept: Array<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  > = [];
  for (const [kindName, group] of Map.groupBy(rows, (row) => row.kindName)) {
    const fields = linkedFields.get(kindName);
    if (!fields || fields.length === 0) {
      kept.push(...group);
      continue;
    }
    const table = catalog.get(kindName);
    if (!table) {
      kept.push(...group);
      continue;
    }
    // Check `was` first so a child moved AWAY from `targetId` still notifies `targetId`.
    const fromWas = new Set<number>();
    const fieldNums = fields.flatMap((name) => {
      const col = table.live.get(name);
      return col ? [col] : [];
    });
    for (const row of group) {
      const was = parseRecordJson(row.was);
      for (const col of fieldNums) {
        const prev = was[String(col.field)];
        if (prev === targetId || (Array.isArray(prev) && prev.includes(targetId))) {
          fromWas.add(row.rid);
        }
      }
    }
    const checkRids = [...new Set(group.filter((r) => !fromWas.has(r.rid)).map((r) => r.rid))];
    const linkedNow = new Set<number>();
    if (checkRids.length > 0 && fieldNums.length > 0) {
      const clauses: Array<string> = [];
      const values: Array<unknown> = [asJson(checkRids)];
      for (const col of fieldNums) {
        if (col.holds === "link") {
          clauses.push(`t.${columnOf(col.field)} = ?`);
          values.push(targetRid);
        } else if (col.holds === "links") {
          clauses.push(
            `EXISTS (SELECT 1 FROM avalon_engine_links l WHERE l.from_rid = t.rid AND l.field = ? AND l.to_rid = ?)`,
          );
          values.push(col.field, targetRid);
        }
      }
      for (const part of linkedParts.get(kindName) ?? []) {
        const its = catalog.get(part);
        const up = its?.live.get(partFieldOf(part));
        if (!its || !up) continue;
        for (const name of linkedFields.get(part) ?? []) {
          const col = its.live.get(name);
          if (col?.holds !== "link" && col?.holds !== "links") continue;
          clauses.push(
            `EXISTS (SELECT 1 FROM ${tableOf(its.kind)} p WHERE p.${columnOf(up.field)} = t.rid AND p.gone_at IS NULL AND ${
              col.holds === "link"
                ? `p.${columnOf(col.field)} = ?`
                : `EXISTS (SELECT 1 FROM avalon_engine_links l WHERE l.from_rid = p.rid AND l.field = ${col.field} AND l.to_rid = ?)`
            })`,
          );
          values.push(targetRid);
        }
      }
      if (clauses.length > 0) {
        const matched = yield* sql.unsafe<{ rid: number }>(
          `SELECT t.rid FROM ${tableOf(table.kind)} t
           WHERE t.rid IN (SELECT value FROM json_each(?)) AND (${clauses.join(" OR ")})`,
          values,
        );
        for (const one of matched) linkedNow.add(one.rid);
      }
    }
    for (const row of group) {
      if (fromWas.has(row.rid) || linkedNow.has(row.rid)) kept.push(row);
    }
  }
  return kept;
});

/** Evaluates one page of logged changes for one viewer's open page; null if nothing visible changed. */
const evaluatePage = Effect.fn("SpaceLive.evaluatePage")(function* (params: {
  readonly asker: SpaceAsker;
  readonly company: Company;
  readonly scope: PageScope;
  readonly rows: ReadonlyArray<LoggedChange>;
  readonly upToSeq: number;
  readonly codec: LiveCursorCodec;
}): Effect.fn.Return<AvalonEngineLiveEvent | null, SqlError.SqlError, SqlClient.SqlClient> {
  const { asker, company, scope, rows, upToSeq, codec } = params;
  const cursor = codec.seal(asker.org, asker.person.personId, asker.today, upToSeq);
  if (rows.length === 0) return null;

  let definition = false;
  const recordRows: Array<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  > = [];
  for (const row of rows) {
    if (row.rid === null || row.id === null || row.kindName === null) {
      if (row.op === "publish" || row.op === "pause") {
        definition = true;
      } else if (
        row.op === "roles" &&
        // An owner's lists of who has which role hang on everyone's, not only their own.
        ((asker.who.owner && scope.definitionsOnly) ||
          roleNoteFor(row.became, asker.person.personId))
      ) {
        definition = true;
      }
      continue;
    }
    if (!scope.definitionsOnly && scope.kinds.has(row.kindName)) {
      recordRows.push(
        row as LoggedChange & {
          readonly rid: number;
          readonly id: string;
          readonly kindName: string;
        },
      );
    }
  }

  if (scope.definitionsOnly || recordRows.length === 0) {
    return definition
      ? { _tag: "changed", cursor, kinds: [], records: [], definition: true }
      : null;
  }

  const { c } = company;
  const rights = rightsOf(c, asker.who);
  const visibleKinds = new Set<string>();
  const visibleRecords = new Set<string>();

  // Record-page narrowing: ignore unrelated records of the same kind (unless self-linked)
  // and ignore child records that link to a different parent record.
  const sameKindFiltered =
    scope.record === undefined
      ? recordRows
      : recordRows.filter((row) => {
          if (row.id === scope.record!.id) return true;
          if (row.kindName !== scope.record!.kind) return true;
          const k = c.kinds[row.kindName];
          if (!k) return false;
          return Object.values(k.fields).some(
            (f) =>
              (f.ty.t === "link" || f.ty.t === "links") &&
              (f.ty.to === row.kindName || f.ty.to === ANY),
          );
        });

  const catalog = yield* readCatalog(asker.org);
  const narrowedRows =
    scope.record === undefined
      ? sameKindFiltered
      : yield* filterLinkedToRecord(
          asker.org,
          catalog,
          scope.record.id,
          scope.record,
          (part) => c.kinds[part]!.part!.field,
          sameKindFiltered,
        );

  if (asker.who.owner) {
    for (const row of narrowedRows) {
      visibleKinds.add(row.kindName);
      if (visibleRecords.size < MAX_RECORDS_NAMED) visibleRecords.add(row.id);
    }
  } else {
    const sql = yield* SqlClient.SqlClient;
    const names = namesOf(catalog);
    const codes = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
        WHERE org_id = ${asker.org} ORDER BY code`).map((one) => one.code);
    const moment = asker.now ?? `${asker.today}T00:00`;
    const facts = yield* companyFacts(asker.org);

    for (const [kindName, group] of Map.groupBy(narrowedRows, (row) => row.kindName)) {
      if (scope.fullKinds.has(kindName)) {
        visibleKinds.add(kindName);
      }
      const sightFields = sightAffectingFields(c, kindName);
      const changedIn = (row: LoggedChange) => changedFieldNames(catalog, kindName, row.became);
      const movesSight = (row: LoggedChange) => changedIn(row).some((f) => sightFields.has(f));
      let toParts = group.filter((row) => row.op === "reverse" || movesSight(row));
      if (rights.opens(kindName)) {
        const announce = (id: string) => {
          visibleKinds.add(kindName);
          if (visibleRecords.size < MAX_RECORDS_NAMED) visibleRecords.add(id);
        };
        const rids = [...new Set(group.map((one) => one.rid))];
        const touched = new Map(
          group.map((row) => [
            row.seq,
            row.op === "edit" || row.op === "move"
              ? standingOn(c, asker.who, kindName, changedIn(row))
              : [],
          ]),
        );
        const query = new Query(c, names, asker.who, moment, codes, facts);
        const asked = query.records(kindName, { rids }, [...new Set([...touched.values()].flat())]);
        const found = yield* inTurn(
          sql,
          asker.org,
          sql.unsafe<Row>(asked.text, asked.values as ReadonlyArray<unknown>),
          true,
        );
        const seesNow = new Map(
          found.map((one) => {
            const { rid, row } = toRow(c, asker.who, kindName, asked, one);
            const through = asked.grants.filter((grant) => row.through?.includes(grant.at));
            return [rid, { cells: row.cells, given: givenOn(through) }];
          }),
        );

        // Nothing they read changed here, but what they may read or open may have.
        const unsaid: typeof group = [];
        for (const row of group) {
          const now = seesNow.get(row.rid);
          if (now === undefined) {
            if (row.op === "reverse" || (row.op !== "add" && movesSight(row))) unsaid.push(row);
          } else if (
            row.op === "add" ||
            row.op === "reverse" ||
            touched.get(row.seq)!.some((name) => name in now.cells)
          )
            announce(row.id);
          else if (movesSight(row)) unsaid.push(row);
        }
        const had = yield* hadBefore(
          asker.org,
          c,
          catalog,
          asker.who,
          asker.today,
          asker.now,
          facts,
          unsaid,
        );
        toParts = [];
        for (const row of unsaid) {
          const now = seesNow.get(row.rid)?.given;
          if (had.get(row.id) !== now) announce(row.id);
          else if (now !== undefined) toParts.push(row);
        }
      }
      // What the viewer isn't told of itself may still decide which records of an open kind they see.
      const childKinds = scope.sightParentKinds.get(kindName);
      if (childKinds && childKinds.size > 0 && toParts.length > 0) {
        const affected = yield* affectsVisibleChildren(
          asker.org,
          c,
          catalog,
          names,
          asker.who,
          asker.today,
          asker.now,
          facts,
          moment,
          codes,
          kindName,
          toParts,
          childKinds,
        );
        for (const childKind of affected) visibleKinds.add(childKind);
      }
    }
  }

  if (!definition && visibleKinds.size === 0) return null;
  return {
    _tag: "changed",
    cursor,
    kinds: [...visibleKinds],
    records: [...visibleRecords],
    definition,
  };
});

/** Everything a run of changes did to one viewer's open page, however long the run is. */
const evaluateBurst = Effect.fn("SpaceLive.evaluateBurst")(function* (
  burstCache: BurstCache,
  afterSeq: number,
  params: Omit<Parameters<typeof evaluatePage>[0], "rows">,
): Effect.fn.Return<AvalonEngineLiveEvent | null, SqlError.SqlError, SqlClient.SqlClient> {
  const kinds = new Set<string>();
  const records = new Set<string>();
  let definition = false;
  let after: number | undefined = afterSeq;
  while (after !== undefined) {
    const rows: Effect.Success<ReturnType<BurstCache["read"]>> = yield* burstCache.read(
      params.asker.org,
      after,
      params.upToSeq,
    );
    const event = yield* evaluatePage({ ...params, rows });
    if (event?._tag === "changed") {
      definition ||= event.definition;
      for (const kind of event.kinds) kinds.add(kind);
      for (const id of event.records) if (records.size < MAX_RECORDS_NAMED) records.add(id);
    }
    after = rows.length < PAGE ? undefined : rows.at(-1)!.seq;
  }
  if (!definition && kinds.size === 0) return null;
  return {
    _tag: "changed",
    cursor: params.codec.seal(
      params.asker.org,
      params.asker.person.personId,
      params.asker.today,
      params.upToSeq,
    ),
    // A total they may read can count records they can't: the page reloads, without naming those.
    kinds: [...kinds].filter(rightsOf(params.company.c, params.asker.who).opens),
    records: [...records],
    definition,
  };
});

/**
 * Exact, leak-free live stream for one viewer's open Space page or Spaces list.
 * Coalesces bursts over 80ms and emits zero events for hidden records or unrelated Spaces.
 */
export const makeLiveStream = <E>(params: {
  readonly resolveAsker: Effect.Effect<SpaceAsker, E>;
  readonly input: AvalonEngineLiveSubscribeInput;
  readonly drafts: Stream.Stream<unknown>;
  readonly codec: LiveCursorCodec;
  readonly burstCache: BurstCache;
  readonly onError: (error: unknown) => E;
}): Stream.Stream<AvalonEngineLiveEvent, E, SqlClient.SqlClient> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const seal = ({ org, person, today }: SpaceAsker, seq: number) =>
        params.codec.seal(org, person.personId, today, seq);
      const reload = (asker: SpaceAsker, seq: number): AvalonEngineLiveEvent => ({
        _tag: "changed",
        cursor: seal(asker, seq),
        kinds: [],
        records: [],
        definition: true,
        reload: true,
      });
      const initial = yield* params.resolveAsker;
      const company0 = yield* initial.store
        .company(initial.org)
        .pipe(Effect.mapError(params.onError));
      const nowSeq = company0.seq ?? 0;
      const target = {
        space: params.input.space,
        screen: params.input.screen,
        record: params.input.record,
      };
      const initialScope = pageScopeFor(company0, initial.who, target);

      // Start listening before inspecting missed changes so nothing slips between.
      const rawChanges = initial.store
        .changes(initial.org, nowSeq)
        .pipe(Stream.mapError(params.onError));

      const { after, seq } = params.input;
      let opening: AvalonEngineLiveEvent;
      if (after === undefined && seq === undefined) {
        opening = {
          _tag: "ready",
          cursor: seal(initial, nowSeq),
        };
      } else {
        const afterSeq =
          after === undefined
            ? seq
            : params.codec.open(initial.org, initial.person.personId, initial.today, after);
        if (afterSeq === undefined) {
          // Cursor from before a host restart or on an earlier day (or invalid): ask client for one clean reload.
          opening = reload(initial, nowSeq);
        } else if (afterSeq >= nowSeq) {
          opening = {
            _tag: "ready",
            cursor: seal(initial, nowSeq),
          };
        } else {
          const caught = yield* evaluateBurst(params.burstCache, afterSeq, {
            asker: initial,
            company: company0,
            scope: initialScope,
            upToSeq: nowSeq,
            codec: params.codec,
          }).pipe(Effect.mapError(params.onError));
          opening = caught ?? {
            _tag: "ready",
            cursor: seal(initial, nowSeq),
          };
        }
      }

      let lastSeq = nowSeq;
      let cachedDef = company0.definition;
      let cachedRoleKey = `${initial.who.owner ? "1" : "0"}:${initial.who.roles.join(",")}`;
      let cachedScope = initialScope;

      const updates = rawChanges.pipe(
        Stream.groupedWithin(BURST_MAX, BURST_WINDOW),
        Stream.mapEffect((chunk) =>
          Effect.gen(function* () {
            const items = [...chunk];
            const topSeq = Math.max(lastSeq, ...items.map((one) => one.seq));
            if (topSeq <= lastSeq) return null;
            const prevSeq = lastSeq;
            lastSeq = topSeq;
            // Re-resolve viewer per burst so removed people or revoked roles stop hearing at once.
            const asker = yield* params.resolveAsker;
            const company = yield* asker.store
              .company(asker.org)
              .pipe(Effect.mapError(params.onError));
            const roleKey = `${asker.who.owner ? "1" : "0"}:${asker.who.roles.join(",")}`;
            if (company.definition !== cachedDef || roleKey !== cachedRoleKey) {
              cachedDef = company.definition;
              cachedRoleKey = roleKey;
              cachedScope = pageScopeFor(company, asker.who, target);
            }
            return yield* evaluateBurst(params.burstCache, prevSeq, {
              asker,
              company,
              scope: cachedScope,
              upToSeq: topSeq,
              codec: params.codec,
            }).pipe(Effect.mapError(params.onError));
          }),
        ),
        Stream.filter((event): event is AvalonEngineLiveEvent => event !== null),
      );

      // What is late or due moves with the company's day, though no record did.
      const turns = dayTurns(ownerZone(initial.orgId)).pipe(
        Stream.mapEffect(() => Effect.map(params.resolveAsker, (asker) => reload(asker, lastSeq))),
      );
      // The list of Spaces names what waits to go live too, which only owners are told.
      const waiting =
        params.input.space !== undefined
          ? Stream.empty
          : params.drafts.pipe(
              Stream.groupedWithin(BURST_MAX, BURST_WINDOW),
              Stream.mapEffect(() => params.resolveAsker),
              Stream.filter((asker) => asker.who.owner),
              Stream.map((asker): AvalonEngineLiveEvent => ({
                _tag: "changed",
                cursor: seal(asker, lastSeq),
                kinds: [],
                records: [],
                definition: true,
              })),
            );
      const all = Stream.merge(Stream.merge(updates, turns), waiting);
      return Stream.concat(Stream.succeed(opening), all).pipe(
        Stream.provideService(SqlClient.SqlClient, sql),
      );
    }),
  );
