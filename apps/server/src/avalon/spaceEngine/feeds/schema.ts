import {
  AvalonEngineFeedPlan,
  type AvalonEngineFeedState,
} from "@t3tools/contracts/avalonEngineFeeds";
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
  /** Whose own mailbox it reads. Null for the company's. */
  readonly person: string | null;
  /** Their mailbox was read up to here. */
  readonly readTo: number | null;
  /** The oldest mail they asked to have read, when that was more than what comes from now on. */
  readonly backTo: number | null;
  /**
   * Mail from before this is read and held for a card its person was promised, and adds nothing.
   * Set on a feed that isn't on yet, it is read all the same, for that card.
   */
  readonly aheadTo: number | null;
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
  /** Whom its person paid, when what became of it was their word on that. */
  readonly shop: string | null;
  /** What of it a mail or a statement printed, kept to know the same payment again. */
  readonly minor: number | null;
  readonly currency: string | null;
  readonly day: string | null;
};

/**
 * Made here, not in a numbered migration, so branches adding their own don't collide. In one
 * transaction, as several layers ask for it while the host starts: the next then finds it all there.
 */
export const ensureFeedTables = Effect.fn("SpaceFeeds.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(makeTables(sql));
});
const makeTables = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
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
  for (const [table, column, type] of [
    ["avalon_engine_feeds", "person_id", "TEXT"],
    ["avalon_engine_feeds", "read_to", "INTEGER"],
    ["avalon_engine_feeds", "lost_at", "INTEGER"],
    ["avalon_engine_feeds", "back_to", "INTEGER"],
    ["avalon_engine_feeds", "ahead_to", "INTEGER"],
    ["avalon_engine_feeds", "ahead_was", "TEXT"],
    ["avalon_engine_feed_items", "shop", "TEXT"],
    ["avalon_engine_feed_items", "minor", "INTEGER"],
    ["avalon_engine_feed_items", "currency", "TEXT"],
    ["avalon_engine_feed_items", "day", "TEXT"],
  ] as const) {
    const [had] = yield* sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = ${column}`;
    if (had === undefined)
      yield* sql`ALTER TABLE ${sql(table)} ADD COLUMN ${sql(column)} ${sql.literal(type)}`;
  }
  // The stretches of a mailbox nobody listed that were searched for a rule's sender since.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_feed_gaps (
    org_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    gap_id TEXT NOT NULL,
    PRIMARY KEY (org_id, feed_id, gap_id)
  ) STRICT, WITHOUT ROWID`;
  // What a person said once of whom they paid: for the company, or their own affair.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_own_shops (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    shop TEXT NOT NULL,
    says TEXT NOT NULL CHECK (says IN ('yes', 'no')),
    said_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, shop)
  ) STRICT, WITHOUT ROWID`;
  // Shops whose receipts are added without asking, but only for a subscription they are of.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_own_follows (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    shop TEXT NOT NULL,
    name TEXT NOT NULL,
    said_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, shop)
  ) STRICT, WITHOUT ROWID`;
  // Two senders a person said tell of one payment at a shop, and the last few amounts each said.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_own_same (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    shop TEXT NOT NULL,
    minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    other_feed TEXT NOT NULL,
    other_shop TEXT NOT NULL,
    other_minor INTEGER NOT NULL,
    other_currency TEXT NOT NULL,
    said_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, feed_id, shop, other_feed, other_shop, minor, currency,
      other_minor, other_currency)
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
  // Where the values stood in a mail a model read, by a hash of its words: nothing of the mail itself.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_feed_shapes (
    org_id TEXT NOT NULL,
    feed_id TEXT NOT NULL,
    shape TEXT NOT NULL,
    reads_json TEXT NOT NULL,
    seen INTEGER NOT NULL,
    PRIMARY KEY (org_id, feed_id, shape),
    FOREIGN KEY (org_id, feed_id) REFERENCES avalon_engine_feeds(org_id, feed_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS avalon_engine_feed_items_mail
    ON avalon_engine_feed_items (org_id, feed_id, mail_key) WHERE mail_key IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_feed_items_due
    ON avalon_engine_feed_items (org_id, feed_id, state, next_at)`;
});
