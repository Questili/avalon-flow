import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { arrivalIdOf } from "../../arrivals/ArrivalStore.ts";
import type { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { MINUTE_MS } from "../../durations.ts";
import { ensureFeedTables } from "./schema.ts";

type Mailboxes = Pick<AvalonConnections["Service"], "billSearch">;
/** Pages listed at once. What is left goes on from there at the next pass. */
const PAGES = 10;

/** Takes one sender's mail out of a mailbox by asking the mail service for it, page by page. */
export const makeSenderSearch = (mailboxes: Mailboxes) => {
  /** Where a listing stopped, by who asked. A restart begins it again, and takes nothing twice. */
  const stopped = new Map<string, string>();
  /** True once its last page was read. */
  return Effect.fn("SpaceFeeds.searchSender")(function* (
    orgId: AvalonOrgId,
    ask: {
      readonly feedId: string;
      readonly connectionId: string;
      readonly address: string;
      readonly since: number;
      readonly through?: number | undefined;
      readonly person?: AvalonPersonId | undefined;
    },
    now: number,
  ) {
    const { address, connectionId, feedId, person, since, through } = ask;
    const sql = yield* SqlClient.SqlClient;
    const key = [orgId, feedId, connectionId, since, through].join("\0");
    let page = stopped.get(key);
    for (let at = 0; at < PAGES; at += 1) {
      const found = yield* mailboxes.billSearch(
        orgId,
        connectionId,
        address,
        since,
        page,
        through,
        person,
      );
      if ("_tag" in found) return false;
      for (const { messageId, receivedAt } of found.messages)
        yield* sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id, connection_id,
            message_ref, received_at, state, next_at)
          VALUES (${orgId}, ${feedId}, ${arrivalIdOf(orgId, connectionId, messageId)},
            ${connectionId}, ${messageId}, ${receivedAt}, 'waiting', ${now})
          ON CONFLICT DO NOTHING`;
      if (found.nextPage === null) {
        stopped.delete(key);
        return true;
      }
      page = found.nextPage;
      stopped.set(key, page);
    }
    return false;
  });
};

const GAP_AGAIN_MS = 10 * MINUTE_MS;
/**
 * A company mailbox signed out or paused for long comes back with a stretch nobody listed, which the
 * arrival feed notes as a gap. Each sender a Space takes mail from is looked for in it, once.
 */
export const makeGapCollector = Effect.fn("SpaceFeeds.gapCollector")(function* (
  mailboxes: Mailboxes,
) {
  yield* ensureFeedTables();
  const search = makeSenderSearch(mailboxes);
  const next = new Map<string, number>();
  return Effect.fn("SpaceFeeds.collectGaps")(function* (now: number) {
    const sql = yield* SqlClient.SqlClient;
    const gaps = yield* sql<{
      orgId: AvalonOrgId;
      feedId: string;
      address: string;
      gapId: string;
      connectionId: string;
      since: number;
      through: number;
    }>`SELECT f.org_id AS "orgId", f.feed_id AS "feedId", f.address, a.arrival_id AS "gapId",
        a.connection_id AS "connectionId", MAX(a.received_at, f.since) AS since,
        a.noticed_at AS through
      FROM avalon_engine_feeds f
      JOIN avalon_arrivals a ON a.org_id = f.org_id AND a.class = 'gap' AND a.noticed_at >= f.since
      JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
      WHERE f.since IS NOT NULL AND f.person_id IS NULL AND f.state <> 'removed'
        AND c.person_id IS NULL AND c.removed_at IS NULL AND c.paused_at IS NULL
        AND c.state = 'active' AND NOT EXISTS (SELECT 1 FROM avalon_engine_feed_gaps g
          WHERE g.org_id = f.org_id AND g.feed_id = f.feed_id AND g.gap_id = a.arrival_id)
      ORDER BY a.noticed_at, f.feed_id`;
    for (const { orgId, gapId, ...ask } of gaps) {
      const key = `${ask.feedId}\0${gapId}`;
      if (now < (next.get(key) ?? 0)) continue;
      const done = yield* search(orgId, ask, now).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A Space's mail couldn't be looked for in a mailbox gap", {
            orgId,
            feedId: ask.feedId,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
      );
      // A listing with pages left goes on at once; one that failed waits.
      next.set(key, done === undefined ? now + GAP_AGAIN_MS : now);
      if (done === true)
        yield* sql`INSERT INTO avalon_engine_feed_gaps (org_id, feed_id, gap_id)
          VALUES (${orgId}, ${ask.feedId}, ${gapId}) ON CONFLICT DO NOTHING`;
    }
  });
});
