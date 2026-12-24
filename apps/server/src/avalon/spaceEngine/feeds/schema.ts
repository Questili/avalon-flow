import { AvalonEngineFeedPlan, type AvalonEngineFeedState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../../shortHash.ts";

const PlanJson = Schema.fromJsonString(AvalonEngineFeedPlan);
export const encodePlan = Schema.encodeEffect(PlanJson);
export const decodePlan = Schema.decodeUnknownEffect(PlanJson);
const Same = Schema.fromJsonString(Schema.Array(Schema.String));
export const encodeSame = Schema.encodeSync(Same);
export const decodeSame = Schema.decodeUnknownOption(Same);
/** Names one plan exactly, so what is turned on is what was looked at. */
export const markOf = (planJson: string) => shortHash(planJson, 24);

export type StoredFeed = {
  readonly feedId: string;
  readonly planJson: string;
  readonly state: AvalonEngineFeedState;
  readonly why: string | null;
  readonly onBy: string | null;
  readonly onByName: string | null;
  readonly since: number | null;
  readonly updatedAt: number;
};
export type StoredItem = {
  readonly itemId: string;
  readonly connectionId: string;
  readonly messageRef: string;
  readonly subject: string | null;
  readonly receivedAt: number;
  readonly state: "waiting" | "made" | "held" | "skipped";
  readonly why: string | null;
  readonly recordId: string | null;
  readonly sameJson: string;
  readonly tries: number;
};

/** Made here, not in a numbered migration, so branches adding their own don't collide. */
export const ensureFeedTables = Effect.fn("SpaceFeeds.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_feeds (
    org_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    space TEXT NOT NULL,
    address TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('proposed', 'on', 'paused', 'removed')),
    why TEXT,
    on_by TEXT,
    since INTEGER,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, feed_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_feed_items (
    org_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    message_ref TEXT NOT NULL,
    mail_key TEXT,
    subject TEXT,
    received_at INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'made', 'held', 'skipped')),
    why TEXT,
    record_id TEXT,
    same_json TEXT NOT NULL DEFAULT '[]',
    tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    done_at INTEGER,
    done_by TEXT,
    PRIMARY KEY (org_id, feed_id, item_id),
    FOREIGN KEY (org_id, feed_id) REFERENCES avalon_engine_feeds(org_id, feed_id)
  ) STRICT, WITHOUT ROWID`;
  // How many times a day a model was asked for a rule, however each ended.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_feed_reads (
    org_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    day INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (org_id, feed_id, day),
    FOREIGN KEY (org_id, feed_id) REFERENCES avalon_engine_feeds(org_id, feed_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS avalon_engine_feed_items_mail
    ON avalon_engine_feed_items (org_id, feed_id, mail_key) WHERE mail_key IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_feed_items_due
    ON avalon_engine_feed_items (org_id, feed_id, state, next_at)`;
});
