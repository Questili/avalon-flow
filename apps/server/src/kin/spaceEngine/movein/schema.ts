import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeCounts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number)),
);

/** Where each starter kind opens in the Space engine. */
export const SPACE_SCREEN_OF_KIND: Readonly<
  Record<string, { readonly space: string; readonly screen: string }>
> = {
  clients: { space: "clients", screen: "client" },
  contacts: { space: "clients", screen: "home" },
  touches: { space: "clients", screen: "home" },
  projects: { space: "projects", screen: "project" },
  milestones: { space: "projects", screen: "home" },
  tasks: { space: "tasks", screen: "task" },
  steps: { space: "tasks", screen: "home" },
  deals: { space: "deals", screen: "deal" },
  concerns: { space: "deals", screen: "home" },
  invoices: { space: "invoices", screen: "invoice" },
  lines: { space: "invoices", screen: "home" },
  payments: { space: "invoices", screen: "home" },
  credit_notes: { space: "invoices", screen: "home" },
  advances: { space: "invoices", screen: "home" },
  receipts: { space: "invoices", screen: "home" },
  quotes: { space: "invoices", screen: "quote" },
  quote_lines: { space: "invoices", screen: "home" },
  expenses: { space: "spending", screen: "expense" },
  money_out: { space: "spending", screen: "home" },
  subscriptions: { space: "spending", screen: "home" },
  accounts: { space: "bank", screen: "home" },
  statements: { space: "bank", screen: "home" },
  bank_lines: { space: "bank", screen: "home" },
  explanations: { space: "bank", screen: "home" },
};

export type MoveinRecord = {
  readonly orgId: string;
  readonly movedAt: number;
  readonly movedBy: string;
  readonly definition: number;
  readonly counts: Readonly<Record<string, number>>;
};

export type MovedLink = {
  readonly oldRecordId: string;
  readonly oldKey: string | null;
  readonly oldRegister: string | null;
  readonly space: string;
  readonly screen: string;
  readonly kind: string;
  readonly engineId: string;
  readonly rid: number;
};

/** Creates the one-time transfer state and link-map tables inside the caller's transaction. */
export const ensureMoveinTables = Effect.fn("SpaceMovein.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_movein (
    org_id TEXT NOT NULL PRIMARY KEY,
    moved_at INTEGER NOT NULL,
    moved_by TEXT NOT NULL,
    definition INTEGER NOT NULL,
    counts_json TEXT NOT NULL
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_engine_movein_links (
    org_id TEXT NOT NULL,
    old_record_id TEXT NOT NULL,
    old_key TEXT,
    old_register TEXT,
    space TEXT NOT NULL,
    screen TEXT NOT NULL,
    kind TEXT NOT NULL,
    engine_id TEXT NOT NULL,
    rid INTEGER NOT NULL,
    PRIMARY KEY (org_id, old_record_id),
    UNIQUE (org_id, engine_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS kin_engine_movein_links_key
    ON kin_engine_movein_links (org_id, old_key) WHERE old_key IS NOT NULL`;
});

const hasTable = Effect.fn("SpaceMovein.hasTable")(function* (name: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name = ${name}`;
  return rows.length > 0;
});

/** Reads whether this company has already completed its one-time move to Spaces. */
export const readMoveinRecord = Effect.fn("SpaceMovein.readRecord")(function* (orgId: string) {
  if (!(yield* hasTable("kin_engine_movein"))) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    orgId: string;
    movedAt: number;
    movedBy: string;
    definition: number;
    countsJson: string;
  }>`SELECT org_id AS "orgId", moved_at AS "movedAt", moved_by AS "movedBy",
      definition, counts_json AS "countsJson"
    FROM kin_engine_movein WHERE org_id = ${orgId}`;
  if (row === undefined) return undefined;
  return {
    orgId: row.orgId,
    movedAt: row.movedAt,
    movedBy: row.movedBy,
    definition: row.definition,
    counts: Option.getOrElse(decodeCounts(row.countsJson), () => ({})),
  } satisfies MoveinRecord;
});

/**
 * Resolves an old record key (e.g. `W-1`, `INV-1`, `C-1`) or old `record_id` stored in a chat
 * message or card to its moved Space record. Does not grant access; callers still read through
 * the viewer's own `SpaceStore.record`.
 */
export const resolveMovedLink = Effect.fn("SpaceMovein.resolveLink")(function* (
  orgId: string,
  ref: string,
) {
  if (!(yield* hasTable("kin_engine_movein_links"))) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<MovedLink>`SELECT old_record_id AS "oldRecordId", old_key AS "oldKey",
      old_register AS "oldRegister", space, screen, kind, engine_id AS "engineId", rid
    FROM kin_engine_movein_links
    WHERE org_id = ${orgId} AND (old_key = ${ref} OR old_record_id = ${ref})
    LIMIT 1`;
  return row;
});
