import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { addDays } from "../../dayText.ts";
import { startOfDay } from "../../work/recordRows.ts";
import { mayBeOneShop } from "./ownCharges.ts";

/** Longer than this a mailbox that can't be read, or a mail nobody looked at, holds nothing up. */
const WAITS_DAYS = 4;
/** Mail older than this before the question is about something else. */
const ABOUT_DAYS = 14;

/**
 * Whether a person's own mail may still answer what they are about to be asked on day `asked`: it
 * wasn't read up to that day yet, or one of its mails waits, to be read or for their word on this
 * shop. Only the senders they follow count, as nothing else of a personal mailbox is ever read.
 */
export const mailMayTell = Effect.fn("SpaceFeeds.mailMayTell")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly person: string;
  readonly title: string;
  readonly asked: string;
  readonly at: number;
  readonly zone: string;
}) {
  const { orgId, person, title, at, zone } = input;
  const day = input.asked.slice(0, 10);
  if (at >= startOfDay(addDays(day, WAITS_DAYS), zone)) return false;
  const sql = yield* SqlClient.SqlClient;
  const theirs = sql`f.org_id = ${orgId} AND f.person_id = ${person} AND f.state = 'on'`;
  const behind = yield* sql`SELECT 1 FROM avalon_engine_feeds f
    WHERE ${theirs} AND f.read_to < ${startOfDay(day, zone)} LIMIT 1`;
  if (behind.length > 0) return true;
  const open = yield* sql<{ state: string; about: string }>`SELECT i.state,
      COALESCE(i.shop, i.subject, '') AS about
    FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
    WHERE ${theirs} AND i.state IN ('waiting', 'held')
      AND i.received_at >= ${startOfDay(addDays(day, -ABOUT_DAYS), zone)}`;
  return open.some(({ state, about }) => state === "waiting" || mayBeOneShop(about, title));
});
