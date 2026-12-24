import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { columnOf, tableOf, type Catalog } from "./catalog.ts";

const listed = (ids: ReadonlyArray<string>) => JSON.stringify(ids);

/** Ids of every record, of any kind, that links to one of these. */
export const linkingTo = Effect.fn("SpaceStore.linkingTo")(function* (
  org: string,
  catalog: Catalog,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const here = `SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))`;
  const asked = listed(ids);
  const parts = [`SELECT from_rid AS rid FROM avalon_engine_links WHERE to_rid IN (${here})`];
  for (const table of catalog.values())
    for (const column of table.live.values())
      if (column.holds === "link")
        parts.push(
          `SELECT rid FROM ${tableOf(table.kind)} WHERE ${columnOf(column.field)} IN (${here})`,
        );
  const found = new Set<string>();
  for (const part of parts)
    for (const { id } of yield* sql.unsafe<{ id: string }>(
      `SELECT id FROM avalon_engine_ids WHERE rid IN (${part})`,
      [org, asked],
    ))
      found.add(id);
  return found;
});
