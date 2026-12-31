import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { chaseTitle } from "../lead/OutsideContent.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import type * as Memory from "../memory/Memory.ts";
import { textLocale } from "../work/companyProfile.ts";
import { endOfDay, ownerZone } from "../work/recordRows.ts";

const SHOWN = 8;

/**
 * The open promises an agent's memory holds, for `quietPromises`. Memory takes its own lock before
 * the database, so this is read before a transaction, never in one.
 */
export const openPromises = Effect.fn("AvalonWeekly.openPromises")(
  function* (memory: Memory.Memory["Service"], orgId: AvalonOrgId, agentId: AvalonAgentId) {
    const items = yield* memory.query(
      orgId,
      { kind: "commitment", status: "open", excludeInvalid: true },
      { lead: agentId },
    );
    return items.filter((item) => !item.duplicate);
  },
  Effect.catch((cause) =>
    Effect.logWarning("Avalon weekly promises unavailable", { errorTag: cause._tag }).pipe(
      Effect.as<ReadonlyArray<MemoryItemHead>>([]),
    ),
  ),
);

/**
 * Promises no reminder will bring up again: past their day with no chase open (its promiser isn't
 * one of our people, or it was answered and still isn't done), or with no day at all.
 */
export const quietPromises = Effect.fn("AvalonWeekly.quietPromises")(function* (
  orgId: AvalonOrgId,
  now: number,
  promises: ReadonlyArray<MemoryItemHead>,
) {
  if (promises.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const locale = yield* textLocale(orgId);
  const chased = new Set(
    (yield* sql<{ id: string }>`SELECT item_id AS id FROM avalon_ping_items
      WHERE org_id = ${orgId} AND stopped_at IS NULL`).map(({ id }) => id),
  );
  const dueAt = ({ due }: MemoryItemHead) =>
    due?.length === 10 ? endOfDay(due, zone) : memoryDateMillis(due);
  const quiet = promises
    .filter((item) => !chased.has(item.id) && (item.due === null || dueAt(item) < now))
    // Late ones first, oldest first; then those with no day, newest first.
    .toSorted((a, b) =>
      a.due !== null && b.due !== null
        ? dueAt(a) - dueAt(b)
        : a.due === b.due
          ? memoryDateMillis(b.recorded_at) - memoryDateMillis(a.recorded_at)
          : a.due === null
            ? 1
            : -1,
    );
  const known = yield* sql<{ id: string; name: string }>`SELECT handle AS id, display_name AS name
      FROM avalon_people WHERE org_id = ${orgId} AND display_name <> ''
    UNION ALL SELECT agent_id, display_name FROM avalon_agents WHERE org_id = ${orgId}`;
  const names = new Map(known.map(({ id, name }) => [id, name]));
  const lines = yield* Effect.forEach(quiet.slice(0, SHOWN), (item) =>
    chaseTitle(orgId, item).pipe(
      Effect.map((title) => {
        // An agent's own note says in its title whose promise it is.
        const by = item.owner ?? (item.trust === "agent" ? undefined : item.said_by);
        const when =
          item.due === null
            ? "no date"
            : `was due ${formatAvalonWhen(dueAt(item), "day", { zone, locale })}`;
        return `${title}${by === undefined ? "" : ` (${names.get(by) ?? by})`}, ${when}.`;
      }),
    ),
  );
  return quiet.length > SHOWN ? [...lines, `and ${quiet.length - SHOWN} more`] : lines;
});
