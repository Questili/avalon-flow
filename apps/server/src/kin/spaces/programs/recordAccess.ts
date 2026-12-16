import {
  KIN_SCOPE_COMPANY,
  kinDeptScopeId,
  KIN_SCOPE_OWNERS,
  type KinOrgId,
  type KinPersonId,
  type KinRecordId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { covers, liveHolds } from "../../pulse/holds.ts";
import {
  filesKeptToOwners,
  keySensitive,
  selectRecords,
  type RecordRow,
} from "../../work/recordRows.ts";
import { KIN_OWNER_LEVEL, crmSeenBy, keyedViewer, seenBy } from "../../work/teamView.ts";

const isPrivateScope = (scopeId: string | null) =>
  scopeId === KIN_SCOPE_OWNERS || (scopeId !== null && scopeId.startsWith("private:"));

type GovernedRecordRow = RecordRow & {
  readonly scopeId: string | null;
  readonly keySensitive: number;
  readonly filesKept: number;
  readonly visible: number;
  readonly registerArchivedAt: number | null;
  readonly projectPartyKey: string | null;
};

// An event identifies a row by id; a later action may name a different row by key.
// Both must pass the same checks against the current row, including inherited holds.
export const workflowRecord = Effect.fn("KinPrograms.workflowRecord")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  target: { key: string } | { recordId: string } | { wonDealId: string } | { clientKey: string },
  /** A private list whose own label (never a person's, never inherited) its date workflow reads. */
  ownersList?: string,
  /** Its run made it (`ProcessWork.madeThisRun`): its own Only me task is as usable as a team one. */
  madeByRun?: true,
) {
  const sql = yield* SqlClient.SqlClient;
  const viewer = keyedViewer(KIN_OWNER_LEVEL);
  const match =
    "clientKey" in target
      ? sql`r.register_id = 'clients' AND r.state = 'open' AND r.key = ${target.clientKey}`
      : "wonDealId" in target
        ? sql`r.register_id = 'deals' AND r.record_id = ${target.wonDealId} AND r.scope_id = ${kinDeptScopeId("sales")}`
        : "key" in target
          ? sql`r.key = ${target.key}`
          : sql`r.record_id = ${target.recordId}`;
  const [row] = yield* sql<GovernedRecordRow>`${selectRecords(
    sql,
    sql`, r.scope_id AS "scopeId",
      ${keySensitive(sql)} AS "keySensitive",
      ${filesKeptToOwners(sql)} AS "filesKept",
      CASE WHEN r.register_id IN ('projects','clients','deals') THEN ${crmSeenBy(sql, viewer)}
        ELSE ${seenBy(sql, viewer)} END AS visible,
      (SELECT g.archived_at FROM kin_registers g
        WHERE g.org_id = r.org_id AND g.register_id = r.register_id) AS "registerArchivedAt",
      (SELECT ppc.key FROM kin_records ppc WHERE ppc.org_id = pj.org_id
        AND ppc.record_id = pj.party_id) AS "projectPartyKey"`,
  )}
    WHERE r.org_id = ${orgId} AND ${match}
    ORDER BY r.record_id LIMIT 1`;
  if (row === undefined) return undefined;
  // For a custom list an inherited label is also `keySensitive`, so this leaves only the list's own.
  const ownList =
    ownersList !== undefined &&
    row.registerId === ownersList &&
    row.markedBy === null &&
    row.inheritedSensitive === 0;
  const listLabel = ownList && row.sensitive === 1;
  // Its run's work stays owner level, so any scope its list gives it will do, never a person's own.
  const ownersScope = ownList && !(row.scopeId ?? "").startsWith("private:");
  // A run's Only me task: marked by the workflow's owner, nothing inherited (`createTask`).
  const runTask =
    madeByRun === true &&
    row.registerId === "work" &&
    row.sensitive === 1 &&
    row.markedBy === personId &&
    row.inheritedSensitive === 0;
  if (runTask) {
    if (row.confirmed !== 1 || row.filesKept !== 0 || row.registerArchivedAt !== null) return null;
  } else if (
    row.confirmed !== 1 ||
    (row.sensitive !== 0 && !listLabel) ||
    row.inheritedSensitive !== 0 ||
    (row.keySensitive !== 0 && !listLabel) ||
    row.filesKept !== 0 ||
    row.visible !== 1 ||
    row.registerArchivedAt !== null ||
    (isPrivateScope(row.scopeId) && !ownersScope) ||
    (row.registerId !== "projects" &&
      row.scopeId !== null &&
      row.scopeId !== KIN_SCOPE_COMPANY &&
      !ownersScope &&
      !(
        ("clientKey" in target || "wonDealId" in target) &&
        row.scopeId === kinDeptScopeId("sales")
      )) ||
    (row.registerId === "work" && row.teamShared !== 1)
  )
    return null;
  const now = yield* Clock.currentTimeMillis;
  const holds = yield* liveHolds(orgId, now);
  const held = holds.some(
    (hold) =>
      (hold.forPersonId === null || hold.forPersonId === personId) &&
      (covers(hold, {
        subject: { recordId: row.recordId as KinRecordId },
        scope: {
          ...("clientKey" in target
            ? { clientKey: target.clientKey }
            : row.partyKey === null
              ? {}
              : { clientKey: row.partyKey }),
          ...(row.projectKey === null ? {} : { projectKey: row.projectKey }),
        },
      }) ||
        (row.projectPartyKey !== null &&
          covers(hold, {
            subject: { recordId: row.recordId as KinRecordId },
            scope: { clientKey: row.projectPartyKey },
          }))),
  );
  return held ? null : row;
});
