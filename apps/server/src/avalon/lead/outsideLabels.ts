import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { MemoryItem } from "../memory/MemoryCache.ts";

export type LabelledItemKind = "memory" | "record" | "project_note" | "doc" | "file";

// A labelled read-back is recorded per agent and item beside outside reads without marking the
// turn outside-read (0c-label only) and without touching `avalon_lead_tool_calls`. It stays across
// wakeups (provider sessions carry context) until the item's label is cleared or the item is gone.
const labelledReadPrefix = (kind: LabelledItemKind, id: string) =>
  `read-labelled:${kind}:${encodeURIComponent(id)}:`;
const labelledReadKey = (agentId: AvalonAgentId, kind: LabelledItemKind, id: string) =>
  `${labelledReadPrefix(kind, id)}${encodeURIComponent(agentId)}`;

export type LabelledReadMark = {
  readonly turn: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId };
  readonly kind: LabelledItemKind;
  readonly id: string;
};
/** Set while a read tool runs on a reader (`mcp/readTools.ts`), which writes these after it. */
export const heldLabelledMarks = Context.Reference<Array<LabelledReadMark> | undefined>(
  "t3/avalon/lead/outsideLabels/heldLabelledMarks",
  { defaultValue: () => undefined },
);

export const markLabelledRead = Effect.fn("AvalonOutsideContent.markLabelledRead")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId },
  kind: LabelledItemKind,
  id: string,
) {
  const held = yield* heldLabelledMarks;
  if (held !== undefined) {
    held.push({ turn: { orgId: turn.orgId, agentId: turn.agentId }, kind, id });
    return;
  }
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${turn.orgId}, ${labelledReadKey(turn.agentId, kind, id)}, ${kind})
    ON CONFLICT (org_id, event_id) DO NOTHING`;
});

export const labelledReadByAgent = Effect.fn("AvalonOutsideContent.labelledReadByAgent")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId },
  kind: LabelledItemKind,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ source: string }>`SELECT outside_from AS source
    FROM avalon_event_outside
    WHERE org_id = ${turn.orgId} AND event_id = ${labelledReadKey(turn.agentId, kind, id)}`;
  return row !== undefined;
});

/** Drops all per-agent `read-labelled:*` markers for an item once its label is cleared or it is deleted. */
export const clearLabelledItemReads = Effect.fn("AvalonOutsideContent.clearLabelledItemReads")(
  function* (orgId: AvalonOrgId, kind: LabelledItemKind, id: string) {
    const sql = yield* SqlClient.SqlClient;
    const prefix = labelledReadPrefix(kind, id);
    yield* sql`DELETE FROM avalon_event_outside
      WHERE org_id = ${orgId} AND substr(event_id, 1, ${prefix.length}) = ${prefix}`;
  },
);

const FILE_OUTSIDE_PREFIX = "file-outside:";
const fileOutsideKey = (fileId: string) => `${FILE_OUTSIDE_PREFIX}${fileId}`;

/** Records or updates the outside-read stamp for a file saved after reading outside text. */
export const setFileOutsideStamp = Effect.fn("AvalonOutsideContent.setFileOutsideStamp")(function* (
  orgId: AvalonOrgId,
  fileId: string,
  source: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${orgId}, ${fileOutsideKey(fileId)}, ${source})
    ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = excluded.outside_from`;
});

/** Clears a file's outside-read stamp and per-agent read-back markers (on hand edit or purge). */
export const clearFileOutsideStamp = Effect.fn("AvalonOutsideContent.clearFileOutsideStamp")(
  function* (orgId: AvalonOrgId, fileId: string) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM avalon_event_outside
      WHERE org_id = ${orgId} AND event_id = ${fileOutsideKey(fileId)}`;
    yield* clearLabelledItemReads(orgId, "file", fileId);
  },
);

/** The stored outside-read stamp for one file, if any. */
export const fileOutsideStamp = Effect.fn("AvalonOutsideContent.fileOutsideStamp")(function* (
  orgId: AvalonOrgId,
  fileId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ source: string }>`SELECT outside_from AS source
    FROM avalon_event_outside
    WHERE org_id = ${orgId} AND event_id = ${fileOutsideKey(fileId)}`;
  return row?.source;
});

/** Stored outside-read stamps for a batch of files, keyed by `fileId`. */
export const fileOutsideStamps = Effect.fn("AvalonOutsideContent.fileOutsideStamps")(function* (
  orgId: AvalonOrgId,
  fileIds: ReadonlyArray<string>,
) {
  if (fileIds.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const keys = [...new Set(fileIds)].map(fileOutsideKey);
  const rows = yield* sql<{
    key: string;
    source: string;
  }>`SELECT event_id AS key, outside_from AS source
    FROM avalon_event_outside
    WHERE org_id = ${orgId} AND event_id IN ${sql.in(keys)}`;
  return new Map(
    rows.map((row) => [row.key.slice(FILE_OUTSIDE_PREFIX.length), row.source] as const),
  );
});

/**
 * The one rule for an agent's stored words once a turn has read outside text: they open an
 * address only when an earlier turn wrote them, that turn has finished, and it read no outside
 * text. `column` names the writing turn; none, the asking turn, or a running turn never counts.
 */
export const writtenByEarlierCleanTurn = (
  sql: SqlClient.SqlClient,
  turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
  column: string,
) => {
  const writer = sql.literal(column);
  return sql`(${writer} IS NOT NULL AND ${writer} <> ${turn.wakeupId}
    AND EXISTS (SELECT 1 FROM avalon_wakeups writer_turn WHERE writer_turn.org_id = ${turn.orgId}
      AND writer_turn.wakeup_id = ${writer} AND writer_turn.status <> 'running')
    AND NOT EXISTS (SELECT 1 FROM avalon_wakeup_outside_reads writer_read
      WHERE writer_read.org_id = ${turn.orgId} AND writer_read.wakeup_id = ${writer}))`;
};

export interface StoredWebFileFinder {
  readonly findWebAddress: (
    orgId: AvalonOrgId,
    actor: {
      readonly _tag: "agent";
      readonly agentId: AvalonAgentId;
      readonly people: ReadonlyArray<AvalonPersonId>;
      readonly wakeupId: string;
      readonly chatId?: string | undefined;
    },
    host: string,
    match: (text: string, allowBare?: boolean) => string | undefined,
  ) => Effect.Effect<string | undefined, SqlError.SqlError>;
}

export interface StoredWebMemoryReader {
  readonly currentItems: (orgId: AvalonOrgId) => Effect.Effect<ReadonlyArray<MemoryItem>>;
}

export const storedWebFileFinder = Context.Reference<StoredWebFileFinder | undefined>(
  "t3/avalon/lead/outsideLabels/storedWebFileFinder",
  { defaultValue: () => undefined },
);

export const storedWebMemoryReader = Context.Reference<StoredWebMemoryReader | undefined>(
  "t3/avalon/lead/outsideLabels/storedWebMemoryReader",
  { defaultValue: () => undefined },
);
