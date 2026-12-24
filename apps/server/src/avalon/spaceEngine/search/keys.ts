import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { C } from "../lang.ts";
import type { RawRow } from "../types.ts";

/** Uppercase trimmed form for comparing short keys such as W-12 or INV/2026/001. */
export const normalizeKey = (key: string) => key.trim().toUpperCase();

/** Upper exclusive bound for SQLite `>= prefix AND < next` range scans. */
export const prefixEnd = (prefix: string) => {
  if (prefix.length === 0) return "";
  const last = prefix.codePointAt(prefix.length - 1)!;
  if (last >= 0x10ffff) return `${prefix}\uffff`;
  return prefix.slice(0, prefix.length - (last > 0xffff ? 2 : 1)) + String.fromCodePoint(last + 1);
};

/**
 * Kept short keys for records brought over from older tables or pinned by callers (E17).
 * Created lazily outside migrations so this module owns its own storage.
 */
export const ensureKeysTable = Effect.fn("SpaceSearch.ensureKeysTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_keys (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    key TEXT NOT NULL,
    rid INTEGER NOT NULL,
    PRIMARY KEY (org_id, key),
    FOREIGN KEY (org_id, rid) REFERENCES avalon_engine_ids(org_id, rid)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_keys_rid
    ON avalon_engine_keys (org_id, rid)`;
});

export const hasKeysTable = Effect.fn("SpaceSearch.hasKeysTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_keys'`;
  return rows.length > 0;
});

/** Attaches a short key alias (such as W-12) to an existing engine record in the same org. */
export const registerRecordKey = Effect.fn("SpaceSearch.registerRecordKey")(function* (
  orgId: string,
  recordId: string,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const normalized = normalizeKey(key);
  if (normalized === "") return false;
  yield* ensureKeysTable();
  const [found] = yield* sql<{ rid: number }>`SELECT rid FROM avalon_engine_ids
    WHERE org_id = ${orgId} AND id = ${recordId}`;
  if (found === undefined) return false;
  yield* sql`INSERT INTO avalon_engine_keys (org_id, key, rid)
    VALUES (${orgId}, ${normalized}, ${found.rid})
    ON CONFLICT (org_id, key) DO UPDATE SET rid = excluded.rid`;
  return true;
});

/** The short key a person sees for a record: a readable serial number, a kept alias, or its id. */
export const shortKeyOf = (c: C, row: RawRow, aliasKey?: string): string => {
  const kind = c.kinds[row.kind];
  if (kind !== undefined) {
    for (const field of Object.values(kind.fields)) {
      if (field.d.type !== "serial") continue;
      const value = row.cells[field.name];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  }
  if (aliasKey !== undefined && aliasKey !== "") return aliasKey;
  return row.id;
};
