import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A client's active contact with an email: who its mail goes to. */
export type ClientRecipient = { readonly name: string; readonly email: string };

/**
 * Each client's mail recipients among its active contacts. `first`: the first with an email, by
 * name. `billing`: its billing contact, with or without an email, so a marked contact with no
 * email is named rather than passed over. Two marked (old data) resolve to the first by name.
 */
export const clientContacts = Effect.fn("AvalonWork.clientContacts")(function* (
  orgId: AvalonOrgId,
  partyIds: ReadonlyArray<string>,
) {
  const out = new Map<
    string,
    {
      first?: ClientRecipient;
      billing?: { readonly name: string; readonly email: string | null };
    }
  >();
  if (partyIds.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  for (const row of yield* sql<{
    partyId: string;
    name: string;
    email: string | null;
    billing: number;
  }>`
    SELECT party_id AS "partyId", title AS name,
      NULLIF(trim(COALESCE(json_extract(fields_json, '$.email'), '')), '') AS email,
      (json_extract(fields_json, '$.billing') IS NOT NULL) AS billing
    FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'contacts' AND state = 'open'
      AND party_id IN ${sql.in([...new Set(partyIds)])}
    ORDER BY party_id, lower(title), key`) {
    const held = out.get(row.partyId) ?? {};
    if (held.first === undefined && row.email !== null)
      held.first = { name: row.name, email: row.email };
    if (held.billing === undefined && row.billing === 1)
      held.billing = { name: row.name, email: row.email };
    out.set(row.partyId, held);
  }
  return out;
});
