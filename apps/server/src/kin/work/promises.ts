import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { KinPersonId, type KinOrgId, type KinWorkPrincipal } from "@t3tools/contracts";

/**
 * Who holds what a client owes us: whoever looks after the client while they are still here;
 * for an agent's client, nobody's or a removed person's, or on a deal kept private, the owner.
 */
export const theirsHolder = Effect.fn("KinPromises.theirsHolder")(function* (
  orgId: KinOrgId,
  partyId: string,
  deal?: { readonly sensitive: number },
) {
  if (deal?.sensitive === 1) return yield* holderFor(orgId, "", "");
  const sql = yield* SqlClient.SqlClient;
  const [client] = yield* sql<{ ownerKind: string; ownerId: string }>`SELECT
      owner_kind AS "ownerKind", owner_id AS "ownerId" FROM kin_records
    WHERE org_id = ${orgId} AND record_id = ${partyId} AND register_id = 'clients'`;
  return yield* holderFor(orgId, client?.ownerKind ?? "", client?.ownerId ?? "");
});

/** `theirsHolder` for a client looked after by this principal. */
export const holderFor = Effect.fn("KinPromises.holderFor")(function* (
  orgId: KinOrgId,
  ownerKind: string,
  ownerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [looks] =
    ownerKind === "person"
      ? yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM kin_people
          WHERE org_id = ${orgId} AND person_id = ${ownerId} AND removed_at IS NULL`
      : [];
  if (looks !== undefined)
    return { _tag: "person", personId: KinPersonId.make(looks.personId) } as KinWorkPrincipal;
  const [owner] = yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM kin_people
    WHERE org_id = ${orgId} AND access = 'owner' AND removed_at IS NULL
    ORDER BY person_id LIMIT 1`;
  return owner === undefined
    ? undefined
    : ({ _tag: "person", personId: KinPersonId.make(owner.personId) } as KinWorkPrincipal);
});

/** A client's open promises it owes us, held by `holder`: what moves when the client is handed over. */
export const theirsHeldBy = Effect.fn("KinPromises.theirsHeldBy")(function* (
  orgId: KinOrgId,
  partyId: string,
  holder: KinWorkPrincipal,
) {
  const sql = yield* SqlClient.SqlClient;
  const id = holder._tag === "person" ? holder.personId : holder.agentId;
  const rows = yield* sql<{ key: string }>`SELECT key FROM kin_records
    WHERE org_id = ${orgId} AND register_id = 'work' AND party_id = ${partyId}
      AND category = 'obligation' AND side = 'theirs' AND state IN ('open', 'doing', 'waiting')
      AND owner_kind = ${holder._tag} AND owner_id = ${id}
    ORDER BY key`;
  return rows.map((row) => row.key);
});
