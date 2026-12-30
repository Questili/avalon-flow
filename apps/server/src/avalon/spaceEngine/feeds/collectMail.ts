import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { arrivalIdOf } from "../../arrivals/ArrivalStore.ts";
import type { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { DAY_MS, MINUTE_MS } from "../../durations.ts";
import { ensureFeedTables } from "./schema.ts";

type Mailboxes = Pick<AvalonConnections["Service"], "billSearch">;
/** Pages listed at once, and for how long. What is left goes on from there at the next tick. */
const PAGES = 10;
const LISTING_MS = 10_000;
/** How often a mailbox is asked for one sender, and how soon again after it failed. */
export const ASK_AGAIN_MS = 10 * MINUTE_MS;
/** About half an hour of asking. */
const SILENT_AFTER = 3;
/** One call that takes longer has failed, so a slow mailbox holds up no other for long. */
export const CALL_MS = 20_000;

/** Mailboxes that asked to be left alone, or didn't answer, and until when: for every feed on them. */
export const makeQuietMailboxes = () => {
  const until = new Map<string, number>();
  const failed = new Set<string>();
  const isQuiet = (connectionId: string, now: number) => now < (until.get(connectionId) ?? 0);
  const hold = (connectionId: string, to: number) =>
    void until.set(connectionId, Math.max(to, until.get(connectionId) ?? 0));
  return {
    until: (connectionId: string) => until.get(connectionId) ?? 0,
    hold,
    /** One mail that can't be opened may be that mail's fault. Two in a row are the mailbox's. */
    missed: (connectionId: string, now: number) => {
      if (failed.has(connectionId)) hold(connectionId, now + MINUTE_MS);
      failed.add(connectionId);
    },
    answered: (connectionId: string) => void failed.delete(connectionId),
    isQuiet,
    all: (now: number) => [...until.keys()].filter((id) => isQuiet(id, now)),
  };
};
export type QuietMailboxes = ReturnType<typeof makeQuietMailboxes>;

/** One search of one mailbox: since when it began, how far it is, and when it may go on. */
type Listing = {
  readonly from: number;
  readonly since: number;
  readonly page: string | undefined;
  readonly next: number;
  /** Tries in a row that the mail service left without an answer. */
  readonly misses: number;
};

/** Takes one sender's mail out of a mailbox by asking the mail service for it, page by page. */
export const makeSenderSearch = (mailboxes: Mailboxes, quiet: QuietMailboxes) => {
  /** In memory: a restart begins a listing again, and takes nothing twice. */
  const listings = new Map<string, Listing>();
  /**
   * When the listing that was just read to its last page began, or undefined until one is. A page
   * that fails ends the listing, so the next begins at the first page and misses nothing between.
   */
  const step = Effect.fn("SpaceFeeds.searchSender")(function* (
    orgId: AvalonOrgId,
    key: string,
    ask: {
      readonly feedId: string;
      readonly connectionId: string;
      readonly address: string;
      readonly since: number;
      readonly through?: number | undefined;
      readonly person?: AvalonPersonId | undefined;
    },
  ) {
    const { address, connectionId, feedId, person, since, through } = ask;
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const had = listings.get(key);
    if (now < Math.max(had?.next ?? 0, quiet.until(connectionId))) return undefined;
    const goesOn = had?.page !== undefined && had.since === since;
    const from = goesOn ? had.from : now;
    let page = goesOn ? had.page : undefined;
    const missed = (had?.misses ?? 0) + 1;
    const keep = (at: string | undefined, next: number, misses = 0) =>
      listings.set(key, { from, since, page: at, next, misses });
    for (let at = 0; at < PAGES; at += 1) {
      const asked = yield* Clock.currentTimeMillis;
      if (asked - now > LISTING_MS) return undefined;
      // Counted before it is asked, so a call that fails in any way is one.
      keep(undefined, asked + ASK_AGAIN_MS, missed);
      const answer = yield* mailboxes
        .billSearch(orgId, connectionId, address, since, page, through, person)
        .pipe(Effect.timeoutOption(CALL_MS));
      if (Option.isNone(answer)) return undefined;
      const found = answer.value;
      if ("_tag" in found) {
        const next = asked + Math.min(DAY_MS, Math.max(ASK_AGAIN_MS, found.waitMs ?? 0));
        quiet.hold(connectionId, next);
        keep(page, next, missed);
        return undefined;
      }
      for (const { messageId, receivedAt } of found.messages)
        yield* sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id, connection_id,
            message_ref, received_at, state, next_at)
          VALUES (${orgId}, ${feedId}, ${arrivalIdOf(orgId, connectionId, messageId)},
            ${connectionId}, ${messageId}, ${receivedAt}, 'waiting', ${asked})
          ON CONFLICT DO NOTHING`;
      if (found.nextPage === null) {
        keep(undefined, asked + ASK_AGAIN_MS);
        return from;
      }
      page = found.nextPage;
      keep(page, asked);
    }
    return undefined;
  });
  return {
    step,
    /** It didn't answer several times in a row, not just once. */
    isSilent: (key: string) => (listings.get(key)?.misses ?? 0) >= SILENT_AFTER,
    /** When this one may be asked again. */
    next: (key: string, connectionId: string) =>
      Math.max(listings.get(key)?.next ?? 0, quiet.until(connectionId)),
    forget: (start: string) => {
      for (const key of listings.keys()) if (key.startsWith(start)) listings.delete(key);
    },
  };
};

/**
 * A company mailbox signed out or paused for long comes back with a stretch nobody listed, which the
 * arrival feed notes as a gap. Each sender a Space takes mail from is looked for in it, once.
 */
export const makeGapCollector = Effect.fn("SpaceFeeds.gapCollector")(function* (
  mailboxes: Mailboxes,
  quiet: QuietMailboxes,
) {
  yield* ensureFeedTables();
  const search = makeSenderSearch(mailboxes, quiet);
  return Effect.fn("SpaceFeeds.collectGaps")(function* (orgId: AvalonOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const gaps = yield* sql<{
      feedId: string;
      address: string;
      gapId: string;
      connectionId: string;
      since: number;
      through: number;
    }>`SELECT f.feed_id AS "feedId", f.address, a.arrival_id AS "gapId",
        a.connection_id AS "connectionId", MAX(a.received_at, f.since) AS since,
        a.noticed_at AS through
      FROM avalon_engine_feeds f
      JOIN avalon_arrivals a ON a.org_id = f.org_id AND a.class = 'gap' AND a.noticed_at >= f.since
      JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
      WHERE f.org_id = ${orgId} AND f.since IS NOT NULL AND f.person_id IS NULL
        AND f.state <> 'removed'
        AND c.person_id IS NULL AND c.removed_at IS NULL AND c.paused_at IS NULL
        AND c.state = 'active' AND NOT EXISTS (SELECT 1 FROM avalon_engine_feed_gaps g
          WHERE g.org_id = f.org_id AND g.feed_id = f.feed_id AND g.gap_id = a.arrival_id)
      ORDER BY a.noticed_at, f.feed_id`;
    for (const { gapId, ...ask } of gaps) {
      const key = `${ask.feedId}\0${gapId}`;
      const done = yield* search.step(orgId, key, ask).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A Space's mail couldn't be looked for in a mailbox gap", {
            orgId,
            feedId: ask.feedId,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
      );
      if (done === undefined) continue;
      search.forget(key);
      yield* sql`INSERT INTO avalon_engine_feed_gaps (org_id, feed_id, gap_id)
        VALUES (${orgId}, ${ask.feedId}, ${gapId}) ON CONFLICT DO NOTHING`;
    }
  });
});
