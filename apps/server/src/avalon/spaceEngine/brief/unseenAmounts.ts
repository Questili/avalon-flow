import type { AvalonChatId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS, HOUR_MS } from "../../durations.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { recentChanges } from "../history/recent.ts";
import { rightsOf } from "../service/rights.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { EVERYTHING } from "../waits/query.ts";

const READ = 500;
const SHOWN = 5;
/** A brief made again the same morning still says what the first one did. */
const SAME_BRIEF_MS = 12 * HOUR_MS;

type Brief = {
  readonly orgId: AvalonOrgId;
  readonly now: number;
} & ({ readonly chatId: AvalonChatId } | { readonly personId: AvalonPersonId });

/** When this chat or person last had a morning or weekly brief; a day ago when that isn't known. */
const lastBriefAt = Effect.fn("SpaceBrief.lastBriefAt")(function* (input: Brief) {
  const sql = yield* SqlClient.SqlClient;
  const until = input.now - SAME_BRIEF_MS;
  const [row] = yield* "chatId" in input
    ? // A check-in names its chat only when it isn't the agent's own with its owner.
      sql<{ at: number | null }>`SELECT MAX(e.received_at) AS at FROM avalon_events e
        JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
        WHERE e.org_id = ${input.orgId} AND e.tag = 'pulse' AND e.state = 'done'
          AND e.received_at <= ${until}
          AND json_extract(e.json, '$.checkIn.scheduleId') IN ('checkin-morning', 'checkin-weekly')
          AND COALESCE(json_extract(e.json, '$.chatId'), l.owner_chat_id) = ${input.chatId}`
    : sql<{ at: number | null }>`SELECT MAX(told_at) AS at FROM avalon_pulse_told
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
          AND fact_key GLOB 'person-morning:*' AND told_at <= ${until}`;
  return Math.max(row?.at ?? input.now - DAY_MS, input.now - 7 * DAY_MS);
});

/**
 * Amounts that came to be, since the last brief, by the act of someone whose role doesn't show them
 * that amount, so nobody who can see it has. For owners only. One an owner, or anyone who sees it,
 * has set since is known, and is left out.
 */
export const unseenAmounts = Effect.fn("SpaceBrief.unseenAmounts")(function* (input: Brief) {
  const { orgId } = input;
  const { items } = yield* recentChanges({
    orgId,
    who: EVERYTHING,
    from: yield* lastBriefAt(input),
    until: input.now,
    limit: READ,
  });
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const people = new Map<string, ReturnType<typeof rightsOf> | undefined>();
  const rightsFor = Effect.fnUntraced(function* (id: string) {
    if (!people.has(id)) {
      const sql = yield* SqlClient.SqlClient;
      const [person] = yield* sql`SELECT 1 FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${id}`;
      const blind = person !== undefined && !(yield* ownerLevel(orgId, id as AvalonPersonId));
      people.set(
        id,
        blind ? rightsOf(c, yield* store.who(orgId, { id, owner: false })) : undefined,
      );
    }
    return people.get(id);
  });
  const known = new Set<string>();
  const found: Array<{ readonly title: string; readonly amount: string; readonly line: string }> =
    [];
  // Newest first, so the first word on a field is how it stands.
  for (const { entry, spaceName } of items) {
    const by = entry.forWhom ?? entry.who;
    for (const { field, label, from, to } of entry.changes) {
      const key = `${entry.record.id}\0${field}`;
      if (known.has(key) || c.kinds[entry.record.kind]?.fields[field]?.ty.t !== "money") continue;
      known.add(key);
      const rights = by === null ? undefined : yield* rightsFor(by.id);
      if (by === null || rights === undefined || rights.reads(entry.record.kind, field)) continue;
      const amount =
        to === null
          ? `${label} was ${from}, now blank`
          : from === null
            ? `${label} ${to}`
            : `${label} was ${from}, now ${to}`;
      found.push({
        title: entry.record.title,
        amount: to ?? from ?? "",
        line: `${entry.record.title} (${spaceName}): ${amount}. ${by.name} ${entry.op === "add" ? "added" : "changed"} it and can't see the amount.`,
      });
    }
  }
  return found;
});

export const unseenAmountLines = (found: ReadonlyArray<{ readonly line: string }>) => {
  const lines = found.map((one) => one.line);
  return lines.length <= SHOWN
    ? lines
    : [...lines.slice(0, SHOWN), `and ${lines.length - SHOWN} more amounts like these.`];
};
