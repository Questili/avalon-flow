import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { columnOf, readCatalog, tableOf } from "../spaceEngine/store/catalog.ts";
import { linkingTo } from "../spaceEngine/store/linking.ts";

const asJson = (value: unknown) => JSON.stringify(value);

/** Every link out of these records, oldest target first. A link to many sits in its own table. */
export const linksFrom = Effect.fn("AvalonScopes.linksFrom")(function* (
  orgId: AvalonOrgId | string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const kinds = new Set(ids.map((id) => id.split(":")[0]!));
  const parts = ["SELECT from_rid, to_rid FROM avalon_engine_links"];
  for (const [name, table] of yield* readCatalog(orgId))
    if (kinds.has(name))
      for (const column of table.live.values())
        if (column.holds === "link")
          parts.push(`SELECT rid, ${columnOf(column.field)} FROM ${tableOf(table.kind)}`);
  const found: Array<{ readonly from: string; readonly to: string }> = [];
  for (const part of parts)
    found.push(
      ...(yield* sql.unsafe<{ from: string; to: string }>(
        `WITH l(from_rid, to_rid) AS (${part}) SELECT f.id AS "from", t.id AS "to"
         FROM avalon_engine_ids f JOIN l ON l.from_rid = f.rid JOIN avalon_engine_ids t ON t.rid = l.to_rid
         WHERE f.org_id = ? AND f.id IN (SELECT value FROM json_each(?)) ORDER BY t.rid`,
        [orgId, asJson(ids)],
      )),
    );
  return found;
});

/** Every record that links to this one. */
export const linksInto = Effect.fn("AvalonScopes.linksInto")(function* (
  orgId: AvalonOrgId,
  id: string,
) {
  return [...(yield* linkingTo(orgId, yield* readCatalog(orgId), [id]))];
});
