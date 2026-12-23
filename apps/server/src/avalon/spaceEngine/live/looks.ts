import {
  AvalonChatError,
  type AvalonEngineLookInput,
  type AvalonEngineLookResult,
  type AvalonEngineSinceItem,
  type AvalonEngineSinceLookedInput,
  type AvalonEngineSinceLookedResult,
  type AvalonEngineSpaceSince,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { SqlError } from "effect/sql/SqlError";

import { eyes, find } from "../engine.ts";
import type { C } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { titleFields } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { ownTitle } from "../service/shapes.ts";
import { kindWords, labelOf, partLabel, readable } from "../service/words.ts";
import { fieldFor } from "../sight.ts";
import type { Catalog } from "../store/catalog.ts";
import { openViewer } from "../store/viewer.ts";
import type { Company, Raw } from "../types.ts";
import { loadSightRecords, stateAt } from "./sight.ts";

const CAP = 100;
const ITEMS_SHOWN = 5;
/** Changes read at a time, until enough of them are ones they can see. */
const PAGE = 500;
const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });

/**
 * Per-person, per-Space (and optional per-record) last-looked watermark. Created on SpaceLive
 * startup outside read-only transactions so read RPCs never write.
 */
export const ensureLooksTable = Effect.fn("SpaceLive.ensureLooksTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_looks (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    space TEXT NOT NULL,
    record_id TEXT NOT NULL DEFAULT '',
    looked_seq INTEGER NOT NULL,
    looked_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, space, record_id)
  ) STRICT, WITHOUT ROWID`;
});

const openSpaceOutline = (company: Company, who: SpaceAsker["who"], space: string) => {
  const rights = rightsOf(company.c, who);
  const outline = outlinesFor(company).find((one) => one.space === space);
  if (!outline) return undefined;
  const openKinds = outline.kinds.filter((kind) => rights.opens(kind));
  if (openKinds.length === 0 && !who.owner) return undefined;
  return { outline, openKinds };
};

/** Records that this person looked at a Space (or one record in it) up to now. */
export const markLooked = Effect.fn("SpaceLive.markLooked")(function* (
  asker: SpaceAsker,
  input: Pick<AvalonEngineLookInput, "space" | "record">,
): Effect.fn.Return<AvalonEngineLookResult, AvalonChatError | SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const opened = openSpaceOutline(company, asker.who, input.space);
  if (!opened) return yield* notTheirs;
  if (input.record !== undefined) {
    const row = yield* asker.store.record(asker.org, asker.who, input.record);
    if (!row) return yield* notTheirs;
  }
  const [last] = yield* sql<{ seq: number }>`
    SELECT COALESCE(MAX(seq), 0) AS seq FROM avalon_engine_changes WHERE org_id = ${asker.org}`;
  const seq = last?.seq ?? 0;
  const now = yield* Clock.currentTimeMillis;
  const recordKey = input.record ?? "";
  yield* sql`INSERT INTO avalon_engine_looks (org_id, person_id, space, record_id, looked_seq, looked_at)
    VALUES (${asker.org}, ${asker.person.personId}, ${input.space}, ${recordKey}, ${seq}, ${now})
    ON CONFLICT (org_id, person_id, space, record_id)
    DO UPDATE SET
      looked_seq = MAX(avalon_engine_looks.looked_seq, excluded.looked_seq),
      looked_at = MAX(avalon_engine_looks.looked_at, excluded.looked_at)`;
  return { lookedAt: now };
});

interface ChangeRow {
  readonly seq: number;
  readonly kind: number;
  readonly kindName: string;
  readonly rid: number;
  readonly id: string;
  readonly at: number;
  readonly by: string;
  readonly via: string;
  readonly op: "add" | "edit" | "move" | "reverse";
  readonly was: string;
  readonly became: string;
}

const isDirectSelf = (viewerId: string, row: ChangeRow) =>
  row.by === viewerId && (row.via === "rpc" || row.via === "app");

const visibleChangedFields = (
  catalog: Catalog,
  kindName: string,
  row: ChangeRow,
  owner: boolean,
  visibleCells: Readonly<Record<string, Raw>>,
): ReadonlyArray<string> => {
  const table = catalog.get(kindName);
  if (!table) return [];
  const became = JSON.parse(row.became) as Record<string, Raw>;
  const fields: Array<string> = [];
  for (const key of Object.keys(became)) {
    const name = key === "stage" ? "stage" : table.ever.get(Number(key))?.name;
    if (name !== undefined && (owner || name in visibleCells)) fields.push(name);
  }
  return fields;
};

const summarizeChange = (
  c: C,
  row: ChangeRow,
  title: string,
  byName: string,
  viaName: string | undefined,
  forViewer: boolean,
  fields: ReadonlyArray<string>,
  stageLabel: string | undefined,
): string => {
  const actor = viaName
    ? forViewer
      ? `${viaName}, for you,`
      : `${byName}, via ${viaName},`
    : byName;
  const k = c.kinds[row.kindName];
  const subject =
    title !== "" ? title : k ? kindWords(row.kindName, k.d as never).one.toLowerCase() : "record";
  if (row.op === "add") return `${actor} added ${subject}`;
  if (row.op === "reverse") return `${actor} removed ${subject}`;
  if (row.op === "move") {
    return stageLabel
      ? `${actor} moved ${subject} to ${stageLabel}`
      : `${actor} updated ${subject}`;
  }
  const labels = fields
    .filter((f) => f !== "stage")
    .slice(0, 2)
    .map((f) => (k === undefined ? readable(f) : partLabel(k, f)).toLowerCase());
  if (labels.length === 0) return `${actor} updated ${subject}`;
  return `${actor} changed ${labels.join(" and ")} on ${subject}`;
};

/**
 * E13: "New since you last looked" per person per Space (or per record), strictly in their sight.
 * Hidden records and edits that only touched hidden fields are never counted or returned.
 */
export const readSinceLooked = Effect.fn("SpaceLive.sinceLooked")(function* (
  asker: SpaceAsker,
  input: Pick<AvalonEngineSinceLookedInput, "space" | "record">,
): Effect.fn.Return<
  AvalonEngineSinceLookedResult,
  AvalonChatError | SqlError,
  SqlClient.SqlClient
> {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const { c } = company;
  const rights = rightsOf(c, asker.who);
  const allOutlines = outlinesFor(company);
  const targets =
    input.space === undefined
      ? allOutlines
          .map((outline) => ({
            outline,
            openKinds: outline.kinds.filter((kind) => rights.opens(kind)),
          }))
          .filter((one) => one.openKinds.length > 0 || asker.who.owner)
      : (() => {
          const opened = openSpaceOutline(company, asker.who, input.space);
          return opened ? [opened] : null;
        })();
  if (targets === null) return yield* notTheirs;
  if (input.record !== undefined) {
    if (input.space === undefined) return yield* notTheirs;
    const rec = yield* asker.store.record(asker.org, asker.who, input.record);
    if (!rec) return yield* notTheirs;
  }

  const recordKey = input.record ?? "";
  const marks = yield* sql<{ space: string; lookedSeq: number; lookedAt: number }>`
    SELECT space, looked_seq AS "lookedSeq", looked_at AS "lookedAt"
    FROM avalon_engine_looks
    WHERE org_id = ${asker.org} AND person_id = ${asker.person.personId} AND record_id = ${recordKey}`;
  const markBySpace = new Map(marks.map((m) => [m.space, m]));

  const viewer = yield* openViewer(asker, company);
  const { catalog } = viewer;

  const spaces: Array<AvalonEngineSpaceSince> = [];
  for (const { outline, openKinds } of targets) {
    const mark = markBySpace.get(outline.space);
    if (mark === undefined) {
      spaces.push({
        space: outline.space,
        lookedAt: null,
        total: 0,
        added: 0,
        changed: 0,
        capped: false,
        items: [],
      });
      continue;
    }
    const kindNums = openKinds.flatMap((kind) => {
      const table = catalog.get(kind);
      return table ? [table.kind] : [];
    });
    if (kindNums.length === 0) {
      spaces.push({
        space: outline.space,
        lookedAt: mark.lookedAt,
        total: 0,
        added: 0,
        changed: 0,
        capped: false,
        items: [],
      });
      continue;
    }
    const visibleEvents: Array<{
      readonly row: ChangeRow;
      readonly title: string;
      readonly fields: ReadonlyArray<string>;
    }> = [];
    const touched = new Set<string>();
    let below = Number.MAX_SAFE_INTEGER;
    let isMore = true;
    while (isMore) {
      const rawRows: ReadonlyArray<ChangeRow> = yield* sql<ChangeRow>`
      SELECT c.seq, c.kind, k.name AS "kindName", c.rid, i.id, c.at,
        c.by_id AS "by", c.via, c.op, c.was, c.became
      FROM avalon_engine_changes c
      JOIN avalon_engine_kinds k ON k.kind = c.kind
      JOIN avalon_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${asker.org} AND c.seq > ${mark.lookedSeq} AND c.seq < ${below}
        AND c.rid IS NOT NULL
        AND ${input.record === undefined ? sql.in("c.kind", kindNums) : sql`i.id = ${input.record}`}
      ORDER BY c.seq DESC LIMIT ${PAGE}`;
      const candidates = rawRows.filter((row) => !isDirectSelf(asker.person.personId, row));

      // Batch-check visibility and readable cells via the store's own viewer SQL.
      const visibleById = new Map<
        string,
        { readonly cells: Readonly<Record<string, Raw>>; readonly title: string }
      >();
      for (const [kindName, group] of Map.groupBy(candidates, (row) => row.kindName)) {
        const k = c.kinds[kindName];
        if (!k) continue;
        const rids = [...new Set(group.map((row) => row.rid))];
        const held = yield* viewer.rows(kindName, { rids });
        const titles = yield* viewer.titles(held.map(({ row }) => row.id));
        for (const { row } of held) {
          const named = titleFields(k).some((name) => (row.cells[name] ?? null) !== null);
          visibleById.set(row.id, {
            cells: row.cells,
            title: named ? (titles.get(row.id) ?? "") : "",
          });
        }
      }

      // For reversed records (gone_at IS NOT NULL), check whether this viewer could see them before reversal.
      const reversedIds = [
        ...new Set(
          candidates
            .filter((row) => row.op === "reverse" && !visibleById.has(row.id))
            .map((row) => row.id),
        ),
      ];
      const visibleReversed = new Map<string, { readonly title: string }>();
      if (reversedIds.length > 0) {
        const loader = yield* loadSightRecords(asker.org, c, catalog, reversedIds);
        const state = stateAt(c, asker.today, asker.now, viewer.facts);
        for (const { rec } of loader.recs.values()) {
          // Clear `undone` on the candidate records to test pre-reversal visibility.
          const { undone: _undone, ...rest } = rec;
          const activeRec = reversedIds.includes(rec.id) ? rest : rec;
          state.by[activeRec.kind]?.push(activeRec);
        }
        const at = eyes(c, state, asker.who);
        for (const id of reversedIds) {
          const rec = find(state, id);
          if (!rec) continue;
          if (asker.who.owner || !at.see || at.see(rec)) {
            const held = c.kinds[rec.kind]!;
            const shown = held.title.filter((name) => held.fields[name]?.ty.t === "text");
            const title = ownTitle(
              held,
              Object.fromEntries(shown.map((name) => [name, fieldFor(at, rec, name)])),
            );
            visibleReversed.set(id, { title });
          }
        }
      }

      // Filter to genuinely visible changes (non-empty visible diff for edits and moves).
      for (const row of candidates) {
        const live = visibleById.get(row.id);
        if (live) {
          const fields = visibleChangedFields(
            catalog,
            row.kindName,
            row,
            asker.who.owner,
            live.cells,
          );
          if ((row.op === "edit" || row.op === "move") && fields.length === 0) continue;
          visibleEvents.push({ row, title: live.title, fields });
        } else if (row.op === "reverse") {
          const rev = visibleReversed.get(row.id);
          if (rev) visibleEvents.push({ row, title: rev.title, fields: [] });
        }
      }
      for (const { row } of visibleEvents) touched.add(row.id);
      isMore = rawRows.length >= PAGE && touched.size <= CAP;
      below = rawRows.at(-1)?.seq ?? below;
    }

    // Deduplicate per record for `added` vs `changed` counts, keeping newest change first for items.
    const seenRecords = new Map<string, "add" | "change">();
    for (const event of visibleEvents) {
      const prev = seenRecords.get(event.row.id);
      if (event.row.op === "add") {
        seenRecords.set(event.row.id, "add");
      } else if (prev === undefined) {
        seenRecords.set(event.row.id, "change");
      }
    }
    let added = 0;
    let changed = 0;
    for (const kind of seenRecords.values()) {
      if (kind === "add") added += 1;
      else changed += 1;
    }
    const rawTotal = added + changed;
    const capped = rawTotal > CAP;
    const total = Math.min(CAP, rawTotal);

    const topEvents = visibleEvents.slice(0, ITEMS_SHOWN);
    const actorIds = [
      ...new Set(
        topEvents.flatMap((event) => [
          event.row.by,
          ...(event.row.via !== "rpc" && event.row.via !== "app" ? [event.row.via] : []),
        ]),
      ),
    ];
    const actorNames = yield* asker.people(actorIds);

    const items: Array<AvalonEngineSinceItem> = topEvents.map(({ row, title, fields }) => {
      const byName = actorNames.get(row.by) ?? "Someone";
      const viaName =
        row.via !== "rpc" && row.via !== "app"
          ? (actorNames.get(row.via) ?? (row.via === "agent" ? "Agent" : readable(row.via)))
          : undefined;
      let stageLabel: string | undefined;
      if (row.op === "move" && fields.includes("stage")) {
        const became = JSON.parse(row.became) as Record<string, Raw>;
        const stage = typeof became.stage === "string" ? became.stage : undefined;
        const stageDef = stage ? c.kinds[row.kindName]?.d.stages?.[stage] : undefined;
        stageLabel = stage ? labelOf(stage, stageDef as never) : undefined;
      }
      const summary = summarizeChange(
        c,
        row,
        title,
        byName,
        viaName,
        row.by === asker.person.personId,
        fields,
        stageLabel,
      );
      return {
        id: row.id,
        kind: row.kindName,
        title,
        op: row.op,
        by: { id: row.by, name: byName },
        ...(viaName === undefined ? {} : { via: viaName }),
        at: row.at,
        summary,
      };
    });

    spaces.push({
      space: outline.space,
      lookedAt: mark.lookedAt,
      total,
      added: Math.min(CAP, added),
      changed: Math.min(CAP, changed),
      capped,
      items,
    });
  }

  return { spaces };
});
