import type { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../durations.ts";
import { PERSON_TAGS } from "../reply/turnVoice.ts";
import { WARM_SESSION_MS } from "./sessionCarry.ts";

/**
 * How long the provider keeps a session's text for the next request: a few minutes, or an hour at
 * a higher price. A session keeps the one it began with, and its copies take it too: the text
 * already stored says how long it was stored for, and a provider refuses a request that asks for
 * longer after shorter.
 */
export type PromptStore = "short" | "hour";

/** What a token costs, in input tokens: to store for each time, and to read back. */
export interface PromptStorePrices {
  readonly shortMs: number;
  readonly short: number;
  readonly hour: number;
  readonly read: number;
}

const LOOKBACK_MS = 30 * DAY_MS;
const TURNS = 100;
const STRETCHES_TO_JUDGE_BY = 3;

export interface StoredTurn {
  readonly session: string;
  readonly startedAt: number;
  readonly lastRequestAt: number;
  readonly contextTokens: number;
  /** A copy reads the session once and leaves nothing in it. */
  readonly copy: boolean;
  /** When the quiet session was read again for its summary. */
  readonly summarizedAt: number | null;
}

/**
 * The cheaper store for sessions like these, oldest turn first. An hour costs more for every token
 * stored. It saves storing the whole session again each time something comes back to it after the
 * short store has ended and before the hour has. Past the hour it is stored again on either.
 */
export const cheaperStore = (
  turns: ReadonlyArray<StoredTurn>,
  prices: PromptStorePrices,
): PromptStore | undefined => {
  const held = new Map<string, { tokens: number; lastAt: number }>();
  let stretches = 0;
  let stored = 0;
  let again = 0;
  for (const turn of turns) {
    const session = held.get(turn.session);
    const gap = session === undefined ? Infinity : turn.startedAt - session.lastAt;
    const before = session?.tokens ?? 0;
    if (gap >= WARM_SESSION_MS) {
      stretches += 1;
      stored += before;
    } else if (gap >= prices.shortMs) again += before;
    const tokens = turn.copy ? before : turn.contextTokens;
    stored += Math.max(0, tokens - before);
    if (
      turn.summarizedAt !== null &&
      turn.summarizedAt - turn.lastRequestAt >= prices.shortMs &&
      turn.summarizedAt - turn.lastRequestAt < WARM_SESSION_MS
    )
      again += tokens;
    held.set(turn.session, { tokens, lastAt: turn.lastRequestAt });
  }
  if (stretches < STRETCHES_TO_JUDGE_BY) return undefined;
  return again * (prices.short - prices.read) > stored * (prices.hour - prices.short)
    ? "hour"
    : "short";
};

/**
 * The store for a session this turn begins. Sessions a person began and sessions that began by
 * themselves (mail, reminders, checks) are judged apart, each by how the chat's own have gone.
 * Until there are enough, a person's keep the hour and one-off work takes the short store.
 */
export const storeFor = Effect.fn("AvalonPromptStore.storeFor")(function* (
  turn: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  },
  input: {
    readonly chatId: string | null;
    readonly byPerson: boolean;
    readonly now: number;
    readonly prices: PromptStorePrices;
  },
) {
  const unknown: PromptStore = input.byPerson ? "hour" : "short";
  if (input.chatId === null) return unknown;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Omit<StoredTurn, "copy"> & { readonly copy: number }>`
    SELECT json_extract(w.carry_json, '$.sessionStart') AS session, w.started_at AS "startedAt",
      w.last_request_at AS "lastRequestAt", w.context_tokens AS "contextTokens",
      COALESCE(json_extract(w.carry_json, '$.sent') = 'fork', 0) AS copy,
      s.started_at AS "summarizedAt"
    FROM avalon_agent_threads t JOIN avalon_wakeups w
      ON w.org_id = t.org_id AND w.agent_id = t.agent_id AND w.thread_id = t.thread_id
    LEFT JOIN avalon_wakeups s ON s.org_id = w.org_id AND s.kind = 'upkeep'
      AND s.wakeup_id = ${STORED_ID.compaction} || w.wakeup_id
    WHERE t.org_id = ${turn.orgId} AND t.agent_id = ${turn.agentId} AND t.chat_id = ${input.chatId}
      AND w.kind = 'turn' AND w.wakeup_id <> ${turn.wakeupId}
      AND w.started_at > ${input.now - LOOKBACK_MS}
      AND w.last_request_at IS NOT NULL AND w.context_tokens IS NOT NULL
      AND json_extract(w.carry_json, '$.sessionStart') IS NOT NULL
      AND ${input.byPerson ? 1 : 0} = EXISTS (SELECT 1 FROM avalon_events e
        WHERE e.org_id = w.org_id AND e.agent_id = w.agent_id
          AND e.wakeup_id = json_extract(w.carry_json, '$.sessionStart')
          AND e.tag IN ${sql.in(PERSON_TAGS)})
    ORDER BY w.started_at DESC, w.wakeup_id DESC LIMIT ${TURNS}`;
  return (
    cheaperStore(
      rows.toReversed().map((row) => ({ ...row, copy: row.copy === 1 })),
      input.prices,
    ) ?? unknown
  );
});
