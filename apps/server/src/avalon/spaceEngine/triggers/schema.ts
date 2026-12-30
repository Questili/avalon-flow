import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineTriggerAction,
  type AvalonEngineTriggerState,
  AvalonEngineTriggerWhen,
} from "@t3tools/contracts/avalonEngineTriggers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const TriggerWhenJson = Schema.fromJsonString(AvalonEngineTriggerWhen);
export const TriggerActionJson = Schema.fromJsonString(AvalonEngineTriggerAction);
export const NamesJson = Schema.fromJsonString(Schema.Array(Schema.String));

export const encodeWhen = Schema.encodeEffect(TriggerWhenJson);
export const decodeWhen = Schema.decodeUnknownEffect(TriggerWhenJson);
export const encodeAction = Schema.encodeEffect(TriggerActionJson);
export const decodeAction = Schema.decodeUnknownEffect(TriggerActionJson);
export const encodeChain = Schema.encodeSync(NamesJson);
export const decodeChain = Schema.decodeUnknownOption(NamesJson);
export const encodeNeeds = Schema.encodeSync(NamesJson);
export const decodeNeeds = Schema.decodeUnknownEffect(NamesJson);

export type StoredTrigger = {
  readonly orgId: string;
  readonly triggerId: string;
  readonly space: string;
  readonly name: string;
  readonly whenJson: string;
  readonly actionJson: string;
  readonly madeBy: string;
  readonly madeByName: string;
  readonly sourceEvent: string | null;
  readonly part: string | null;
  readonly settledSeq: number;
  readonly needsJson: string;
  readonly state: AvalonEngineTriggerState;
  readonly pausedBy: string | null;
  readonly pausedAt: number | null;
  readonly pausedWhy: string | null;
  readonly cursorSeq: number;
  readonly crossed: 0 | 1;
  readonly episode: number;
  /** Counts from here towards the hourly limit: when it was made or last turned on. */
  readonly startedAt: number;
  /** Its Space is paused or put away, or an app it needs is missing: on its return it starts from what is true then. */
  readonly asleep: 0 | 1;
  readonly lastRanAt: number | null;
  readonly runCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type DecodedTrigger = {
  readonly orgId: string;
  readonly triggerId: string;
  readonly space: string;
  readonly name: string;
  readonly when: AvalonEngineTriggerWhen;
  readonly action: AvalonEngineTriggerAction;
  readonly madeBy: AvalonPersonId;
  readonly madeByName: string;
  /** Its name in its Space's definition, which it comes and goes with. Null when made by hand. */
  readonly part: string | null;
  readonly needs: ReadonlyArray<string>;
  readonly state: AvalonEngineTriggerState;
  readonly pausedWhy: string | null;
  readonly cursorSeq: number;
  readonly crossed: boolean;
  readonly episode: number;
  /** Counts from here towards the hourly limit: when it was made or last turned on. */
  readonly startedAt: number;
  /** Its Space is paused or put away, or an app it needs is missing: on its return it starts from what is true then. */
  readonly asleep: boolean;
  readonly lastRanAt: number | null;
  readonly runCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type StoredFireStatus = "baseline" | "ran" | "skipped" | "failed";

/** Ensures trigger tables exist without contending with numbered migrations across branches. */
export const ensureTriggerTables = Effect.fn("SpaceTriggers.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_triggers (
    org_id TEXT NOT NULL,
    trigger_id TEXT NOT NULL,
    space TEXT NOT NULL,
    name TEXT NOT NULL,
    when_json TEXT NOT NULL,
    action_json TEXT NOT NULL,
    made_by TEXT NOT NULL,
    source_event TEXT,
    part TEXT,
    settled_seq INTEGER NOT NULL DEFAULT 0,
    needs_json TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'removed')),
    paused_by TEXT,
    paused_at INTEGER,
    paused_why TEXT,
    cursor_seq INTEGER NOT NULL DEFAULT 0,
    crossed INTEGER NOT NULL DEFAULT 0 CHECK (crossed IN (0, 1)),
    episode INTEGER NOT NULL DEFAULT 0,
    last_ran_at INTEGER,
    run_count INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    asleep INTEGER NOT NULL DEFAULT 0 CHECK (asleep IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, trigger_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_triggers_active
    ON avalon_engine_triggers (org_id, state, created_at)`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_trigger_fires (
    org_id TEXT NOT NULL,
    trigger_id TEXT NOT NULL,
    fire_key TEXT NOT NULL,
    record_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('baseline', 'ran', 'skipped', 'failed')),
    summary TEXT NOT NULL,
    message_id TEXT,
    event_id TEXT,
    chain_depth INTEGER NOT NULL DEFAULT 0,
    chain_json TEXT NOT NULL DEFAULT '[]',
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, trigger_id, fire_key),
    FOREIGN KEY (org_id, trigger_id) REFERENCES avalon_engine_triggers(org_id, trigger_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_trigger_fires_runs
    ON avalon_engine_trigger_fires (org_id, trigger_id, at DESC)`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_trigger_fires_event
    ON avalon_engine_trigger_fires (org_id, event_id) WHERE event_id IS NOT NULL`;

  // What a waiting wake is about. Its words are written when it runs, for whoever reads them then.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_trigger_wakes (
    org_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    trigger_id TEXT NOT NULL,
    facts_json TEXT NOT NULL,
    PRIMARY KEY (org_id, event_id)
  ) STRICT, WITHOUT ROWID`;
});
