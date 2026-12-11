import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { type PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { DedupeStore } from "../runtime/TriggerPipeline.ts";

const DEDUPE_PREFIX = "pipeline:dedupe:";
const DELIVERY_PREFIX = "pipeline:delivery:";

const dedupeFireId = (dedupeKey: string) => `${DEDUPE_PREFIX}${dedupeKey}`;
const deliveryFireId = (deliveryKey: string) => `${DELIVERY_PREFIX}${deliveryKey}`;

/**
 * SQL-backed `DedupeStore` reusing `kin_trigger_fires` (`PRIMARY KEY (org_id, fire_id)`).
 * Atomically claims `(orgId, dedupeKey)` and optional `(orgId, deliveryKey)` inside a single
 * transaction using `INSERT ... ON CONFLICT DO NOTHING RETURNING`.
 */
export const makeSqlTriggerDedupeStore = (
  sql: SqlClient.SqlClient,
): DedupeStore<PersistenceSqlError> => ({
  isClaimed: Effect.fn("SqlTriggerDedupeStore.isClaimed")(
    function* (orgId, dedupeKey) {
      const rows = yield* sql`
        SELECT 1 FROM kin_trigger_fires
        WHERE org_id = ${orgId} AND fire_id = ${dedupeFireId(dedupeKey)}
        LIMIT 1
      `.pipe(NodeSqliteClient.readOnly);
      return rows.length > 0;
    },
    Effect.mapError(toPersistenceSqlError("SqlTriggerDedupeStore.isClaimed")),
  ),
  claim: Effect.fn("SqlTriggerDedupeStore.claim")(
    function* (orgId, dedupeKey, deliveryKey, atMs) {
      const firedAt = Math.max(0, Math.floor(atMs));
      const dId = dedupeFireId(dedupeKey);
      const kId = deliveryKey === undefined ? undefined : deliveryFireId(deliveryKey);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const dRows = yield* sql`
            INSERT INTO kin_trigger_fires (fire_id, org_id, fired_at)
            VALUES (${dId}, ${orgId}, ${firedAt})
            ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id
          `;
          if (dRows.length === 0) return false;
          if (kId !== undefined) {
            const kRows = yield* sql`
              INSERT INTO kin_trigger_fires (fire_id, org_id, fired_at)
              VALUES (${kId}, ${orgId}, ${firedAt})
              ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id
            `;
            if (kRows.length === 0) {
              yield* sql`
                DELETE FROM kin_trigger_fires WHERE org_id = ${orgId} AND fire_id = ${dId}
              `;
              return false;
            }
          }
          return true;
        }),
      );
    },
    Effect.mapError(toPersistenceSqlError("SqlTriggerDedupeStore.claim")),
  ),
  release: Effect.fn("SqlTriggerDedupeStore.release")(
    function* (orgId, dedupeKey, deliveryKey) {
      const ids =
        deliveryKey === undefined
          ? [dedupeFireId(dedupeKey)]
          : [dedupeFireId(dedupeKey), deliveryFireId(deliveryKey)];
      yield* sql.withTransaction(
        sql`DELETE FROM kin_trigger_fires WHERE org_id = ${orgId} AND fire_id IN ${sql.in(ids)}`,
      );
    },
    Effect.mapError(toPersistenceSqlError("SqlTriggerDedupeStore.release")),
  ),
});

/** Authoritative org-level pause check for `TriggerPipelineConfig.isOrgPaused`. */
export const isOrgPausedSql =
  (sql: SqlClient.SqlClient) =>
  (orgId: string): Effect.Effect<boolean, PersistenceSqlError> =>
    sql<{ paused: number }>`
      SELECT COALESCE(paused, 0) AS paused FROM kin_org_state WHERE org_id = ${orgId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map(([row]) => row?.paused === 1),
      Effect.mapError(toPersistenceSqlError("SqlTriggerDedupeStore.isOrgPaused")),
    );
