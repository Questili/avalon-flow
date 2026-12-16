import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { ownerLevel, isOwnerLevelSql } from "../people/KinAccess.ts";

import { hasLiveTeamSession } from "../work/teamView.ts";

export const teamRights = Effect.fn("KinSpaces.teamRights")(function* (
  orgId: KinOrgId,
  space: string,
  personId: KinPersonId,
  home = space,
) {
  const sql = yield* SqlClient.SqlClient;
  const owner = yield* ownerLevel(orgId, personId);
  if (!owner) {
    const [grant] =
      yield* sql`SELECT 1 FROM kin_space_editors WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId}`;
    return { edit: grant !== undefined && (yield* hasLiveTeamSession(orgId, personId)) };
  }
  // The owner already opened the home. Check each teammate's own switch in this
  // one read; losing access never takes away the owner's option to revoke an editor.
  const access =
    home === "money"
      ? sql`p.sees_money = 1`
      : home === "clients" || home === "projects"
        ? sql`p.sees_clients = 1`
        : sql`1`;
  const rows = yield* sql<{
    id: KinPersonId;
    editor: number;
    eligible: number;
    editorRev: number;
  }>`SELECT p.person_id AS id, e.person_id IS NOT NULL AS editor, ${access} AS eligible,
      COALESCE((SELECT rev FROM kin_space_editor_versions
        WHERE org_id = ${orgId} AND space_id = ${space}), 0) AS editorRev
    FROM kin_people p LEFT JOIN kin_space_editors e ON e.org_id = p.org_id AND e.space_id = ${space} AND e.person_id = p.person_id
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND NOT (${sql.literal(isOwnerLevelSql("p"))})
    ORDER BY p.person_id`;
  return {
    edit: true,
    manage: true as const,
    editorRev: rows[0]?.editorRev ?? 0,
    editors: rows.filter((row) => row.editor).map((row) => row.id),
    eligible: rows.filter((row) => row.editor || row.eligible).map((row) => row.id),
  };
});

export const setEditor = Effect.fn("KinSpaces.setEditor")(function* (
  orgId: KinOrgId,
  space: string,
  actor: KinPersonId,
  personId: KinPersonId,
  grant: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] =
    yield* sql`SELECT 1 FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  if (
    !(yield* ownerLevel(orgId, actor)) ||
    !person ||
    (grant && (yield* ownerLevel(orgId, personId)))
  ) {
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "Only an owner can choose a teammate to edit this space.",
    });
  }
  if (grant)
    yield* sql`INSERT INTO kin_space_editors (org_id,space_id,person_id) VALUES (${orgId},${space},${personId}) ON CONFLICT DO NOTHING`;
  else
    yield* sql`DELETE FROM kin_space_editors WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId}`;
});
