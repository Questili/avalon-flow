import type { KinEngineLiveEvent, KinEngineLiveSubscribeInput } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { empty, eyes, find, type Rec, type State } from "../engine.ts";
import { ANY, type C } from "../lang.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { allReads, canHave, topKind } from "../sight.ts";
import { Query } from "../sql.ts";
import { columnOf, namesOf, readCatalog, tableOf, type Catalog } from "../store/catalog.ts";
import type { Company, Raw, SpaceNote, Who } from "../types.ts";
import type { LiveCursorCodec } from "./cursor.ts";
import { pageScopeFor, sightAffectingFields, type PageScope } from "./scope.ts";
import { loadSightRecords } from "./sight.ts";

const BURST_WINDOW = Duration.millis(80);
const BURST_MAX = 512;
const SCAN_LIMIT = 500;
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
      FROM kin_engine_changes c
      LEFT JOIN kin_engine_kinds k ON k.kind = c.kind
      LEFT JOIN kin_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${org} AND c.seq > ${afterSeq} AND c.seq <= ${upToSeq}
      ORDER BY c.seq
      LIMIT ${SCAN_LIMIT + 1}`;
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
    return note.did === "roles" && note.person === personId;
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

/** Whether any field or worked-out value the viewer can read on `kind` depends on `changedFields`. */
const touchesVisibleField = (
  c: C,
  who: Who,
  kindName: string,
  changedFields: ReadonlyArray<string>,
): boolean => {
  if (who.owner) return true;
  const k = c.kinds[kindName];
  if (!k) return false;
  for (const field of changedFields) {
    if (canHave(c, who, kindName, field)) return true;
  }
  // A worked-out value the viewer can read may depend on a field they can't read directly.
  for (const [valName, val] of Object.entries(k.values)) {
    if (!canHave(c, who, kindName, valName)) continue;
    for (const read of allReads(c, val.node, kindName)) {
      if (read.kind === kindName && changedFields.includes(read.name)) return true;
    }
  }
  return false;
};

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
 * Checks whether a single non-owner viewer could see any of `candidates` BEFORE the change,
 * using `Loader` + `eyes` on just those records (O(1), never scans the table).
 */
const sawAnyBefore = Effect.fn("SpaceLive.sawAnyBefore")(function* (
  org: string,
  c: C,
  catalog: Catalog,
  who: Who,
  today: string,
  now: string | undefined,
  home: string | undefined,
  candidates: ReadonlyArray<LoggedChange & { readonly id: string; readonly kindName: string }>,
) {
  if (candidates.length === 0) return new Set<string>();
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
  const state: State = {
    ...empty(c, today),
    ...(now === undefined ? {} : { now }),
    ...(home === undefined ? {} : { home }),
  };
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
  const saw = new Set<string>();
  for (const id of byId.keys()) {
    const rec = find(state, id);
    if (rec && !rec.undone && (!at.see || at.see(rec))) saw.add(id);
  }
  return saw;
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
  home: string | undefined,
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
    const k = c.kinds[childKind];
    const table = catalog.get(childKind);
    if (!k || !table) continue;
    const linkFields: Array<number> = [];
    for (const f of k.follows) {
      const col = table.live.get(f);
      const ty = k.fields[f]?.ty;
      if (
        col?.holds === "link" &&
        ty &&
        (ty.t === "link" || ty.t === "links") &&
        (ty.to === parentKind || ty.to === ANY)
      ) {
        linkFields.push(col.field);
      }
    }
    if (k.part && k.part.to === parentKind) {
      const col = table.live.get(k.part.field);
      if (col?.holds === "link") linkFields.push(col.field);
    }
    const top = topKind(c, childKind);
    for (const role of who.roles) {
      const grant = c.roles[role]?.[top];
      if (!grant?.see) continue;
      for (const read of allReads(c, grant.see, top)) {
        const first = read.steps[0];
        if (first && "up" in first && (first.to === parentKind || first.to === ANY)) {
          const col = table.live.get(first.up);
          if (col?.holds === "link") linkFields.push(col.field);
        }
      }
    }
    const childMap = new Map<number, string>();
    for (const fieldNum of new Set(linkFields)) {
      const rows = yield* sql.unsafe<{ rid: number; id: string }>(
        `SELECT t.rid, i.id FROM ${tableOf(table.kind)} t
         JOIN kin_engine_ids i ON i.rid = t.rid
         WHERE t.${columnOf(fieldNum)} IN (SELECT value FROM json_each(?))
           AND t.gone_at IS NULL
         LIMIT 200`,
        [asJson(parentRids)],
      );
      for (const row of rows) childMap.set(row.rid, row.id);
    }
    if (childMap.size === 0) continue;
    const childRids = [...childMap.keys()];
    const childIds = [...childMap.values()];
    const asked = new Query(c, names, who, moment, codes).records(
      childKind,
      { rids: childRids },
      [],
    );
    const nowVisible = new Set(
      (yield* sql.unsafe<{ rid: number }>(asked.text, asked.values as ReadonlyArray<unknown>)).map(
        (one) => one.rid,
      ),
    );
    const loader = yield* loadSightRecords(org, c, catalog, [...childIds, ...parentIds]);
    const beforeState: State = {
      ...empty(c, today),
      ...(now === undefined ? {} : { now }),
      ...(home === undefined ? {} : { home }),
    };
    for (const { rec } of loader.recs.values()) {
      const changes = parentById.get(rec.id);
      let before = rec;
      if (changes) {
        for (const change of [...changes].toReversed()) {
          before = applyWas(catalog, before, change.was, change.op);
        }
      }
      beforeState.by[before.kind]?.push(before);
    }
    const beforeAt = eyes(c, beforeState, who);
    for (const [childRid, childId] of childMap) {
      const childRec = find(beforeState, childId);
      const sawBefore =
        childRec !== undefined && !childRec.undone && (!beforeAt.see || beforeAt.see(childRec));
      const seesNow = nowVisible.has(childRid);
      if (sawBefore !== seesNow) {
        affected.push(childKind);
        break;
      }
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
  linkedFields: ReadonlyMap<string, ReadonlyArray<string>>,
  rows: ReadonlyArray<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  >,
) {
  if (linkedFields.size === 0 || rows.length === 0) return rows;
  const sql = yield* SqlClient.SqlClient;
  const [target] = yield* sql<{ rid: number }>`
    SELECT rid FROM kin_engine_ids WHERE org_id = ${org} AND id = ${targetId}`;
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
            `EXISTS (SELECT 1 FROM kin_engine_links l WHERE l.from_rid = t.rid AND l.field = ? AND l.to_rid = ?)`,
          );
          values.push(col.field, targetRid);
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

/** Evaluates a burst of logged changes for one viewer's open page; returns null if nothing visible changed. */
export const evaluateBurst = Effect.fn("SpaceLive.evaluateBurst")(function* (params: {
  readonly asker: SpaceAsker;
  readonly company: Company;
  readonly scope: PageScope;
  readonly rows: ReadonlyArray<LoggedChange>;
  readonly upToSeq: number;
  readonly codec: LiveCursorCodec;
}): Effect.fn.Return<KinEngineLiveEvent | null, SqlError, SqlClient.SqlClient> {
  const { asker, company, scope, rows, upToSeq, codec } = params;
  const cursor = codec.seal(asker.org, asker.person.personId, upToSeq);
  if (rows.length === 0) return null;
  if (rows.length > SCAN_LIMIT) {
    return { _tag: "changed", cursor, kinds: [], records: [], definition: true, reload: true };
  }

  let definition = false;
  const recordRows: Array<
    LoggedChange & { readonly rid: number; readonly id: string; readonly kindName: string }
  > = [];
  for (const row of rows) {
    if (row.rid === null || row.id === null || row.kindName === null) {
      if (row.op === "publish" || row.op === "pause") {
        definition = true;
      } else if (row.op === "roles" && roleNoteFor(row.became, asker.person.personId)) {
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
          scope.record.linkedFields,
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
    const codes = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
        WHERE org_id = ${asker.org} ORDER BY code`).map((one) => one.code);
    const moment = asker.now ?? `${asker.today}T00:00`;

    for (const [kindName, group] of Map.groupBy(narrowedRows, (row) => row.kindName)) {
      if (scope.fullKinds.has(kindName)) {
        visibleKinds.add(kindName);
      }
      const opensKind = rights.opens(kindName);
      if (opensKind) {
        const rids = [...new Set(group.map((one) => one.rid))];
        const query = new Query(c, names, asker.who, moment, codes);
        const asked = query.records(kindName, { rids }, []);
        const found = yield* sql.unsafe<{ rid: number; id: string }>(
          asked.text,
          asked.values as ReadonlyArray<unknown>,
        );
        const nowVisibleRids = new Set(found.map((one) => one.rid));
        const sightFields = sightAffectingFields(c, kindName);

        const maybeLost: Array<LoggedChange & { readonly id: string; readonly kindName: string }> =
          [];
        for (const row of group) {
          const changed = changedFieldNames(catalog, kindName, row.became);
          if (nowVisibleRids.has(row.rid)) {
            if (
              row.op !== "edit" ||
              touchesVisibleField(c, asker.who, kindName, changed) ||
              changed.some((f) => sightFields.has(f))
            ) {
              visibleKinds.add(kindName);
              if (visibleRecords.size < MAX_RECORDS_NAMED) visibleRecords.add(row.id);
            }
          } else if (
            row.op === "reverse" ||
            ((row.op === "edit" || row.op === "move") && changed.some((f) => sightFields.has(f)))
          ) {
            maybeLost.push(row);
          }
        }
        if (maybeLost.length > 0) {
          const lost = yield* sawAnyBefore(
            asker.org,
            c,
            catalog,
            asker.who,
            asker.today,
            asker.now,
            asker.home,
            maybeLost,
          );
          for (const id of lost) {
            visibleKinds.add(kindName);
            if (visibleRecords.size < MAX_RECORDS_NAMED) visibleRecords.add(id);
          }
        }
      } else {
        // Viewer doesn't open this parent kind directly, but an open kind on this page may depend on it.
        const childKinds = scope.sightParentKinds.get(kindName);
        if (childKinds && childKinds.size > 0) {
          const sightFields = sightAffectingFields(c, kindName);
          const relevantParentRows = group.filter(
            (row) =>
              row.op === "reverse" ||
              changedFieldNames(catalog, kindName, row.became).some((f) => sightFields.has(f)),
          );
          if (relevantParentRows.length > 0) {
            const affected = yield* affectsVisibleChildren(
              asker.org,
              c,
              catalog,
              names,
              asker.who,
              asker.today,
              asker.now,
              asker.home,
              moment,
              codes,
              kindName,
              relevantParentRows,
              childKinds,
            );
            for (const childKind of affected) visibleKinds.add(childKind);
          }
        }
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

/**
 * Exact, leak-free live stream for one viewer's open Space page or Spaces list.
 * Coalesces bursts over 80ms and emits zero events for hidden records or unrelated Spaces.
 */
export const makeLiveStream = <E>(params: {
  readonly resolveAsker: Effect.Effect<SpaceAsker, E>;
  readonly input: KinEngineLiveSubscribeInput;
  readonly codec: LiveCursorCodec;
  readonly burstCache: BurstCache;
  readonly onError: (error: unknown) => E;
}): Stream.Stream<KinEngineLiveEvent, E, SqlClient.SqlClient> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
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

      let opening: KinEngineLiveEvent;
      if (params.input.after === undefined) {
        opening = {
          _tag: "ready",
          cursor: params.codec.seal(initial.org, initial.person.personId, nowSeq),
        };
      } else {
        const afterSeq = params.codec.open(
          initial.org,
          initial.person.personId,
          params.input.after,
        );
        if (afterSeq === undefined) {
          // Cursor from before a host restart (or invalid): ask client for one clean reload.
          opening = {
            _tag: "changed",
            cursor: params.codec.seal(initial.org, initial.person.personId, nowSeq),
            kinds: [],
            records: [],
            definition: true,
            reload: true,
          };
        } else if (afterSeq >= nowSeq) {
          opening = {
            _tag: "ready",
            cursor: params.codec.seal(initial.org, initial.person.personId, nowSeq),
          };
        } else {
          const missedRows = yield* params.burstCache
            .read(initial.org, afterSeq, nowSeq)
            .pipe(Effect.mapError(params.onError));
          const caught = yield* evaluateBurst({
            asker: initial,
            company: company0,
            scope: initialScope,
            rows: missedRows,
            upToSeq: nowSeq,
            codec: params.codec,
          }).pipe(Effect.mapError(params.onError));
          opening = caught ?? {
            _tag: "ready",
            cursor: params.codec.seal(initial.org, initial.person.personId, nowSeq),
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
            const rows = yield* params.burstCache
              .read(asker.org, prevSeq, topSeq)
              .pipe(Effect.mapError(params.onError));
            return yield* evaluateBurst({
              asker,
              company,
              scope: cachedScope,
              rows,
              upToSeq: topSeq,
              codec: params.codec,
            }).pipe(Effect.mapError(params.onError));
          }),
        ),
        Stream.filter((event): event is KinEngineLiveEvent => event !== null),
      );

      return Stream.concat(Stream.succeed(opening), updates).pipe(
        Stream.provideService(SqlClient.SqlClient, sql),
      );
    }),
  );
