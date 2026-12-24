import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  isRowDone,
  primaryHolder,
  recordParticipantIds,
  resolveRecordForViewer,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { CKind } from "../spaceEngine/lang.ts";
import type { RawRow } from "../spaceEngine/types.ts";

type Turn = { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string };

/**
 * The Space record this agent holds that its turn's record events are about, when they are about
 * one: a card asked there is about it too. Woken by several, a card's own `about` says which.
 */
export const turnTaskKeys = Effect.fn("AvalonCardTask.turnTaskKeys")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT DISTINCT
      json_extract(e.json, '$.recordId') AS "recordId"
    FROM avalon_events e
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag = 'record.changed' AND json_extract(e.json, '$.reason') <> 'withdrawn'
      AND json_extract(e.json, '$.recordId') IS NOT NULL
    ORDER BY 1`;
  if (rows.length === 0) return [];
  const store = yield* spaceStore();
  const company = yield* store.company(turn.orgId);
  const owner = systemWho();
  const held: Array<string> = [];
  for (const { recordId } of rows) {
    const rec = yield* resolveRecordForViewer(turn.orgId, owner, recordId, company);
    if (rec === undefined) continue;
    const holder = primaryHolder(rec.cKind, rec.row);
    const participants = recordParticipantIds(rec.cKind, rec.row);
    if (holder === turn.agentId || participants.includes(turn.agentId)) {
      held.push(rec.id);
    }
  }
  return held.length === 1 ? [held[0]!] : [];
});

/** Picks a move from `row.stage` that leaves the record unfinished according to `cKind.done`. */
const reopenMoveFor = (cKind: CKind, row: RawRow): string | undefined => {
  if (cKind.d.moves === undefined || row.stage === null) return undefined;
  for (const [name, move] of Object.entries(cKind.d.moves)) {
    if (!move.from.includes(row.stage) || move.to === row.stage) continue;
    if (move.asks !== undefined && move.asks.length > 0) continue;
    const probe: RawRow = { ...row, stage: move.to };
    if (!isRowDone(cKind, probe)) return name;
  }
  return undefined;
};

/**
 * A card just asked about a Space record this agent finished earlier in the same turn: the record
 * is not done while that question waits, so it moves back to an unfinished stage if the definition
 * offers such a move.
 */
export const reopenAsked = Effect.fn("AvalonCardTask.reopenAsked")(function* (
  turn: Turn & { readonly personId: string; readonly about: ReadonlyArray<string> },
) {
  if (turn.about.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(turn.orgId);
  const owner = systemWho();
  const asker = yield* whoFor(turn.orgId, turn.personId);

  for (const refInput of turn.about) {
    const rec = yield* resolveRecordForViewer(turn.orgId, owner, refInput, company);
    if (rec === undefined || company.paused.has(rec.space)) continue;
    if (!isRowDone(rec.cKind, rec.row)) continue;
    const [changed] = yield* sql<{ seq: number }>`SELECT c.seq FROM avalon_engine_changes c
      JOIN avalon_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${turn.orgId} AND i.id = ${rec.id}
        AND c.op = 'move' AND c.via = ${`turn:${turn.wakeupId}`}
      ORDER BY c.seq DESC LIMIT 1`;
    if (changed === undefined) continue;
    const move = reopenMoveFor(rec.cKind, rec.row);
    if (move === undefined) continue;
    yield* store.act(turn.orgId, asker, {
      requestId: `reopen-asked:${turn.wakeupId}:${rec.id}`,
      via: `turn:${turn.wakeupId}`,
      commands: [{ do: "move", id: rec.id, rev: rec.row.rev, by: move }],
    });
  }
});
