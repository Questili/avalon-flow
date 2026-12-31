import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonEngineFeedState } from "@t3tools/contracts/avalonEngineFeeds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../../durations.ts";

/** What was read for one card, and its card is over with no yes: every sender goes back as it was. */

/** Read for a card they were promised, which adds it or leaves it out. */
export const AHEAD = "It waits for the card in your chat.";
/** So long after it was read with no card at all, none is coming. */
const NO_CARD_MS = DAY_MS;

/** How a sender stood before it was read for a card (`ahead_was`). None when that card brought it. */
const Was = Schema.fromJsonString(
  Schema.Struct({
    state: AvalonEngineFeedState,
    why: Schema.NullOr(Schema.String),
    backTo: Schema.NullOr(Schema.Int),
    readTo: Schema.NullOr(Schema.Int),
    /** Older mail than this is there for the card alone. */
    from: Schema.Int,
  }),
);
export const encodeWas = Schema.encodeSync(Was);
export const decodeWas = Schema.decodeUnknownOption(Was);

export type AheadFeed = {
  readonly orgId: AvalonOrgId;
  readonly feedId: string;
  readonly person: string;
  readonly aheadTo: number;
};
/**
 * Senders still held for a card while no open card names them: it was answered, replaced by one
 * without them, or never came. Worked out from the cards, so nothing has to be told of a No.
 */
export const aheadOver = Effect.fn("SpaceFeeds.aheadOver")(function* (orgId?: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const ahead = yield* sql<AheadFeed>`SELECT org_id AS "orgId", feed_id AS "feedId",
      person_id AS person, ahead_to AS "aheadTo" FROM avalon_engine_feeds
    WHERE ahead_to IS NOT NULL ${orgId === undefined ? sql`` : sql`AND org_id = ${orgId}`}`;
  if (ahead.length === 0) return ahead;
  const cards = yield* sql<{ feedId: string; at: number; open: number }>`SELECT
      json_extract(f.value, '$.feedId') AS "feedId", MAX(p.created_at) AS at,
      MAX(w.closed_at IS NULL) AS open
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id),
      json_each(p.plan_json, '$.change.plan.feeds') f
    WHERE p.org_id IN ${sql.in([...new Set(ahead.map((one) => one.orgId))])}
      AND json_extract(p.plan_json, '$.change.do') = 'take_subscriptions' GROUP BY 1`;
  const cardOf = new Map(cards.map((one) => [one.feedId, one]));
  const now = yield* Clock.currentTimeMillis;
  return ahead.filter(({ feedId, aheadTo }) => {
    const card = cardOf.get(feedId);
    if (card?.open === 1) return false;
    return (card !== undefined && card.at >= aheadTo) || now - aheadTo >= NO_CARD_MS;
  });
});

/**
 * Puts one of them back, and asks again of the mail that waited for a word on its shop. Says "new"
 * for a sender only that card brought, which the caller forgets, and nothing when it is over already.
 */
export const putBack = Effect.fn("SpaceFeeds.putBack")(function* ({
  orgId,
  feedId,
  aheadTo,
}: AheadFeed) {
  const sql = yield* SqlClient.SqlClient;
  const at = sql`org_id = ${orgId} AND feed_id = ${feedId}`;
  const [feed] = yield* sql<{ was: string | null }>`SELECT ahead_was AS was
    FROM avalon_engine_feeds WHERE ${at} AND ahead_to = ${aheadTo}`;
  if (feed === undefined) return undefined;
  const was = Option.getOrUndefined(decodeWas(feed.was));
  if (was === undefined) return "new" as const;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE avalon_engine_feeds SET ahead_to = NULL, ahead_was = NULL,
      back_to = ${was.backTo},
      read_to = ${was.readTo === null ? null : sql`MAX(COALESCE(read_to, 0), ${was.readTo})`},
      why = CASE WHEN state = 'proposed' THEN ${was.why} ELSE why END,
      state = CASE WHEN state = 'proposed' THEN ${was.state} ELSE state END
    WHERE ${at}`;
  yield* sql`DELETE FROM avalon_engine_feed_items WHERE ${at} AND state <> 'made'
    AND received_at < ${was.from}`;
  yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL, next_at = ${now}
    WHERE ${at} AND state = 'held' AND why = ${AHEAD}`;
  return "back" as const;
});
