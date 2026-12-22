import { KinChatError, type KinEngineTransferUndoInput } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { affected, cx, empty, find, type Rec, type State } from "../engine.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import { columnOf, readCatalog, tableOf } from "../store/catalog.ts";
import { Loader } from "../store/load.ts";

type BatchMeta = {
  readonly batch: string;
  readonly space: string;
  readonly kind: string;
  readonly file: string | null;
  readonly by: string;
  readonly added: number;
  readonly ids: ReadonlyArray<string>;
};

type UndoMeta = {
  readonly by: string;
  readonly at: number;
  readonly removed: number;
  readonly kept: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly reason: string;
  }>;
};

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const parseJson = <T>(text: string): T | undefined => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
};

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const notFound = new KinChatError({ reason: "not_found", message: "You can't open this." });
const notAllowed = (message: string) => new KinChatError({ reason: "not_allowed", message });

export const listTransferRuns = Effect.fn("SpaceTransfer.runs")(function* (
  asker: SpaceAsker,
  input: { readonly space: string; readonly kind?: string | undefined },
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const outline = outlinesFor(company).find((one) => one.space === input.space);
  if (outline === undefined) return yield* notFound;
  const rights = rightsOf(company.c, asker.who);

  const metaRows = yield* sql<{ requestId: string; asked: string; at: number }>`
    SELECT request_id AS "requestId", asked, at FROM kin_engine_requests
    WHERE org_id = ${asker.orgId} AND request_id LIKE 'transfer-meta:%'
    ORDER BY at DESC LIMIT 100`;
  const undoRows = yield* sql<{ requestId: string; asked: string; at: number }>`
    SELECT request_id AS "requestId", asked, at FROM kin_engine_requests
    WHERE org_id = ${asker.orgId} AND request_id LIKE 'transfer-undo:%'`;

  const undos = new Map<string, UndoMeta>();
  for (const row of undoRows) {
    const batch = row.requestId.slice("transfer-undo:".length);
    const parsed = parseJson<UndoMeta>(row.asked);
    if (parsed !== undefined) undos.set(batch, parsed);
  }

  const parsedRuns: Array<{
    readonly meta: BatchMeta;
    readonly at: number;
    readonly undo?: UndoMeta;
  }> = [];
  const personIds = new Set<string>();
  for (const row of metaRows) {
    const meta = parseJson<BatchMeta>(row.asked);
    if (meta === undefined || meta.space !== input.space) continue;
    if (input.kind !== undefined && meta.kind !== input.kind) continue;
    // Owners see every batch in the Space; teammates see only their own batches in kinds they open.
    if (!asker.who.owner && (meta.by !== asker.person.personId || !rights.opens(meta.kind))) {
      continue;
    }
    const undo = undos.get(meta.batch);
    personIds.add(meta.by);
    if (undo !== undefined) personIds.add(undo.by);
    parsedRuns.push({ meta, at: row.at, ...(undo === undefined ? {} : { undo }) });
  }

  const names = yield* asker.people([...personIds]);
  return parsedRuns.map(({ meta, at, undo }) => {
    const def = company.c.kinds[meta.kind];
    const kindLabel = def ? kindWords(meta.kind, def.d as { words?: unknown }).many : meta.kind;
    return {
      batch: meta.batch,
      space: meta.space,
      kind: meta.kind,
      kindLabel,
      file: meta.file,
      by: meta.by,
      byName: names.get(meta.by) ?? "Someone",
      at,
      added: meta.added,
      undone:
        undo === undefined
          ? null
          : {
              at: undo.at,
              by: undo.by,
              byName: names.get(undo.by) ?? "Someone",
              removed: undo.removed,
              kept: undo.kept.length,
            },
    };
  });
});

export const undoTransferBatch = Effect.fn("SpaceTransfer.undo")(function* (
  asker: SpaceAsker,
  input: KinEngineTransferUndoInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const [metaRow] = yield* sql<{ asked: string }>`
    SELECT asked FROM kin_engine_requests
    WHERE org_id = ${asker.orgId} AND request_id = ${`transfer-meta:${input.batch}`}`;
  const meta = metaRow === undefined ? undefined : parseJson<BatchMeta>(metaRow.asked);
  if (meta === undefined) return yield* notFound;

  const company = yield* asker.store.company(asker.org);
  const kind = company.c.kinds[meta.kind];
  if (kind === undefined) {
    return yield* invalid("This Space changed and no longer has that kind.");
  }
  const kindLabel = kindWords(meta.kind, kind.d as { words?: unknown }).many;
  const rights = rightsOf(company.c, asker.who);

  // Only an owner or the person who imported the batch may undo it.
  if (!asker.who.owner) {
    if (meta.by !== asker.person.personId) {
      return yield* notAllowed("Only an owner or the person who imported this batch can undo it.");
    }
    if (kind.d.posted && !rights.may(meta.kind, "reverse")) {
      return yield* notAllowed("You can't reverse records here.");
    }
    if (!kind.d.posted && !rights.may(meta.kind, "add")) {
      return yield* notAllowed("You can't change records here.");
    }
  }

  const pausedName = isPausedFor(company, meta.kind);
  if (pausedName !== undefined) {
    return yield* invalid(`${pausedName} is paused, so this batch can't be undone right now.`);
  }

  const [priorUndo] = yield* sql<{ asked: string }>`
    SELECT asked FROM kin_engine_requests
    WHERE org_id = ${asker.orgId} AND request_id = ${`transfer-undo:${input.batch}`}`;
  if (priorUndo !== undefined) {
    const parsed = parseJson<UndoMeta>(priorUndo.asked);
    return {
      batch: input.batch,
      space: meta.space,
      kind: meta.kind,
      kindLabel,
      removed: parsed?.removed ?? 0,
      kept: [...(parsed?.kept ?? [])],
      alreadyUndone: true,
    };
  }

  const titles = yield* asker.store.titles(asker.org, asker.who, meta.ids);
  const titleFor = (id: string) => titles.get(id) ?? id;
  const now = yield* Clock.currentTimeMillis;

  // Posted kinds reverse through the engine's own `reverse` command so every ledger rule runs.
  if (kind.d.posted) {
    const activeIds: Array<string> = [];
    for (const id of meta.ids) {
      const rec = yield* asker.store.record(asker.org, asker.who, id);
      if (rec !== undefined) activeIds.push(id);
    }
    const kept: Array<{ readonly id: string; readonly title: string; readonly reason: string }> =
      [];
    let removed = 0;

    if (activeIds.length > 0) {
      const allOutcome = yield* asker.store.act(asker.org, asker.who, {
        requestId: `transfer-undo-all:${input.batch}`,
        via: `import-undo:${input.batch}`,
        commands: activeIds.map((id) => ({ do: "reverse" as const, id })),
      });
      if ("ok" in allOutcome) {
        removed = activeIds.length;
      } else {
        // Fall back to reversing each reversible record and reporting the ones a rule kept.
        for (const id of activeIds) {
          const single = yield* asker.store.act(asker.org, asker.who, {
            requestId: `transfer-undo-one:${input.batch}:${id}`,
            via: `import-undo:${input.batch}`,
            commands: [{ do: "reverse", id }],
          });
          if ("ok" in single) {
            removed += 1;
          } else if ("no" in single) {
            kept.push({ id, title: titleFor(id), reason: single.no });
          }
        }
      }
    }

    const undoRecord: UndoMeta = {
      by: asker.person.personId,
      at: now,
      removed,
      kept,
    };
    const [last] = yield* sql<{ seq: number }>`
      SELECT COALESCE(MAX(seq), 0) AS seq FROM kin_engine_changes WHERE org_id = ${asker.orgId}`;
    yield* sql`INSERT INTO kin_engine_requests (org_id, request_id, asked, seq, wrote, at)
      VALUES (${asker.orgId}, ${`transfer-undo:${input.batch}`}, ${toJson(undoRecord)}, ${last?.seq ?? 0}, '[]', ${now})
      ON CONFLICT (org_id, request_id) DO NOTHING`;

    return {
      batch: input.batch,
      space: meta.space,
      kind: meta.kind,
      kindLabel,
      removed,
      kept,
      alreadyUndone: false,
    };
  }

  // Non-posted kinds: check changed, foreign links, and Space rules in one transaction, then
  // soft-remove via `gone_at` + append-only `kin_engine_changes` (preserving history & FKs).
  const result = yield* sql.withTransaction(
    Effect.gen(function* () {
      const catalog = yield* readCatalog(asker.orgId);
      const table = catalog.get(meta.kind);
      if (table === undefined) {
        return yield* invalid("This Space no longer has a table for that kind.");
      }

      const idRows =
        meta.ids.length === 0
          ? []
          : yield* sql<{ rid: number; id: string }>`
              SELECT rid, id FROM kin_engine_ids
              WHERE org_id = ${asker.orgId} AND kind = ${table.kind}
                AND id IN (SELECT value FROM json_each(${toJson(meta.ids)}))`;
      if (idRows.length === 0) {
        return { removed: 0, kept: [] as Array<{ id: string; title: string; reason: string }> };
      }

      const ridToId = new Map(idRows.map((r) => [r.rid, r.id]));
      const allRids = idRows.map((r) => r.rid);

      const liveRows = yield* sql.unsafe<{ rid: number; rev: number; stage: string | null }>(
        `SELECT rid, rev, stage FROM ${tableOf(table.kind)}
         WHERE gone_at IS NULL AND rid IN (SELECT value FROM json_each(?))`,
        [toJson(allRids)],
      );
      const activeRids = new Set(liveRows.map((r) => r.rid));
      const revByRid = new Map(liveRows.map((r) => [r.rid, r.rev]));
      const stageByRid = new Map(liveRows.map((r) => [r.rid, r.stage]));

      // 1. Find records edited or moved after the import.
      const importVia = `import:${input.batch}`;
      const editedRows =
        activeRids.size === 0
          ? []
          : yield* sql<{ rid: number }>`
              SELECT DISTINCT rid FROM kin_engine_changes
              WHERE org_id = ${asker.orgId} AND via <> ${importVia}
                AND rid IN (SELECT value FROM json_each(${toJson([...activeRids])}))`;
      const editedRids = new Set(editedRows.map((r) => r.rid));

      const removing = new Set<number>();
      const keptReasons = new Map<number, string>();
      for (const rid of activeRids) {
        if (!input.includeChanged && editedRids.has(rid)) {
          keptReasons.set(rid, "Someone changed it since the import.");
        } else {
          removing.add(rid);
        }
      }

      // 2. Find live records in any kind that link to a record in `removing`, to fixed point.
      const refs: Array<{ readonly target: number; readonly from: number }> = [];
      if (removing.size > 0) {
        const targetJson = toJson([...activeRids]);
        for (const otherTable of catalog.values()) {
          for (const col of otherTable.live.values()) {
            if (col.holds === "link" && (col.toKind === table.kind || col.toKind === null)) {
              const rows = yield* sql.unsafe<{ target: number; from: number }>(
                `SELECT ${columnOf(col.field)} AS target, rid AS "from"
                 FROM ${tableOf(otherTable.kind)}
                 WHERE gone_at IS NULL AND ${columnOf(col.field)} IN (SELECT value FROM json_each(?))`,
                [targetJson],
              );
              refs.push(...rows);
            }
          }
        }
        const multiRows = yield* sql<{ target: number; from: number }>`
          SELECT l.to_rid AS target, l.from_rid AS "from"
          FROM kin_engine_links l
          WHERE l.org_id = ${asker.orgId}
            AND l.to_rid IN (SELECT value FROM json_each(${targetJson}))`;
        // Only count live referencing records in kin_engine_links.
        for (const ref of multiRows) {
          const [refInfo] = yield* sql<{ kind: number }>`
            SELECT kind FROM kin_engine_ids WHERE rid = ${ref.from}`;
          if (refInfo === undefined) continue;
          const [stillLive] = yield* sql.unsafe<{ rid: number }>(
            `SELECT rid FROM ${tableOf(refInfo.kind)} WHERE rid = ? AND gone_at IS NULL`,
            [ref.from],
          );
          if (stillLive !== undefined) refs.push(ref);
        }

        let moved = true;
        while (moved) {
          moved = false;
          for (const ref of refs) {
            if (!removing.has(ref.target) || removing.has(ref.from)) continue;
            removing.delete(ref.target);
            keptReasons.set(ref.target, "Another record links to it.");
            moved = true;
          }
        }
      }

      // 3. Check Space rules if removing these records would leave any surviving record invalid.
      if (removing.size > 0) {
        const loader = new Loader(sql, asker.orgId, company.c, catalog, {
          id: asker.person.personId,
          owner: true,
          roles: [],
        });
        const removingIds = [...removing].map((rid) => ridToId.get(rid)!);
        yield* Effect.gen(() => loader.ensure(removingIds));
        const stamp = asker.now ?? `${asker.today}T00:00`;
        const beforeState: State = {
          ...empty(company.c, asker.today),
          now: stamp,
          ...(asker.home === undefined ? {} : { home: asker.home }),
          company: yield* companyFacts(asker.orgId),
        };
        for (const { rec } of loader.recs.values()) beforeState.by[rec.kind]?.push(rec);

        const removeSet = new Set(removingIds);
        const afterState: State = {
          ...beforeState,
          by: Object.fromEntries(
            Object.entries(beforeState.by).map(([k, list]) => [
              k,
              list.map((rec): Rec =>
                removeSet.has(rec.id) ? { ...rec, rev: rec.rev + 1, undone: stamp } : rec,
              ),
            ]),
          ),
        };
        const x = cx(company.c, afterState, asker.person.personId);
        const candidates = Array.from(removing);
        for (const rid of candidates) {
          const id = ridToId.get(rid)!;
          const was = find(beforeState, id);
          const nowRec = find(afterState, id);
          if (!was || !nowRec) continue;
          const hits = affected(company.c, beforeState, afterState, was, nowRec);
          const broken = hits.find(({ check, rec }) => !rec.undone && check.bad(x, rec));
          if (broken !== undefined) {
            removing.delete(rid);
            keptReasons.set(rid, "Removing it would break a rule on another record.");
          }
        }
      }

      // 4. Soft-remove remaining records, clear FTS & multi-links, append audit log.
      const stamp = asker.now ?? `${asker.today}T00:00`;
      let seq = 0;
      for (const rid of removing) {
        const nextRev = (revByRid.get(rid) ?? 0) + 1;
        yield* sql.unsafe(
          `UPDATE ${tableOf(table.kind)}
           SET rev = ?, changed_at = ?, gone_at = ?
           WHERE rid = ? AND gone_at IS NULL`,
          [nextRev, stamp, stamp, rid],
        );
        yield* sql`DELETE FROM kin_engine_words WHERE rowid IN (
          SELECT word_id FROM kin_engine_words_of WHERE rid = ${rid})`;
        yield* sql`DELETE FROM kin_engine_words_of WHERE rid = ${rid}`;
        yield* sql`DELETE FROM kin_engine_links WHERE from_rid = ${rid}`;
        const was = toJson(stageByRid.get(rid) === null ? {} : { stage: stageByRid.get(rid) });
        const [change] = yield* sql<{ seq: number }>`
          INSERT INTO kin_engine_changes
            (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
          VALUES (${asker.orgId}, ${table.kind}, ${rid}, ${nextRev}, ${now},
            ${asker.person.personId}, ${`import-undo:${input.batch}`}, 'reverse',
            ${company.definition}, ${was}, '{}')
          RETURNING seq`;
        seq = change!.seq;
      }

      if (seq === 0) {
        const [last] = yield* sql<{ seq: number }>`
          SELECT COALESCE(MAX(seq), 0) AS seq FROM kin_engine_changes WHERE org_id = ${asker.orgId}`;
        seq = last?.seq ?? 0;
      }

      const kept = [...keptReasons.entries()].map(([rid, reason]) => {
        const id = ridToId.get(rid)!;
        return { id, title: titleFor(id), reason };
      });
      const undoRecord: UndoMeta = {
        by: asker.person.personId,
        at: now,
        removed: removing.size,
        kept,
      };
      yield* sql`INSERT INTO kin_engine_requests (org_id, request_id, asked, seq, wrote, at)
        VALUES (${asker.orgId}, ${`transfer-undo:${input.batch}`}, ${toJson(undoRecord)}, ${seq}, '[]', ${now})
        ON CONFLICT (org_id, request_id) DO NOTHING`;

      return { removed: removing.size, kept };
    }),
  );

  return {
    batch: input.batch,
    space: meta.space,
    kind: meta.kind,
    kindLabel,
    removed: result.removed,
    kept: result.kept,
    alreadyUndone: false,
  };
});
