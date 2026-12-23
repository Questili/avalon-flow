import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { fileChainOpen, stableBinding, type AvalonViewer } from "../work/teamView.ts";
import {
  docFileGone,
  docInheritedSensitive,
  docKeyWithheld,
  docOwnOpen,
  docPictureOrigin,
  docPictureVersionSeen,
} from "./docRules.ts";

export {
  DOC_MONEY_KINDS,
  DOC_PICTURE_ORIGIN,
  docClientMoneySeen,
  docFileGone,
  docFilesKeptToOwners,
  docHomeEntry,
  docHomeGone,
  docHomeNow,
  docInheritedSensitive,
  docKeyWithheld,
  docMoneyDoc,
  docMoneyDocsOf,
  docMoneyKind,
  docOwnMoneyDraft,
  docOwnOpen,
  docOwnSeen,
  docParentLabelled,
  docPictureOrigin,
  docPictureVersionSeen,
  docSensitiveNow,
} from "./docRules.ts";

const docPlaceOn = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  place: "sees_money" | "sees_clients" | "sees_docs",
) =>
  sql`EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = r.org_id
    AND p.person_id = ${typeof personId === "string" ? stableBinding(sql, personId) : personId}
    AND p.removed_at IS NULL AND p.${sql.literal(place)} = 1)`;

const roleFolder = (sql: SqlClient.SqlClient, role: Statement.Fragment) =>
  // oxlint-disable-next-line t3code/avalon-file-reads -- the canonical doc-place folder lookup, mirrored from teamView.ts for avalon_docs.
  sql`(SELECT rf.file_id FROM avalon_files rf WHERE rf.org_id = r.org_id AND rf.role = ${role}
    AND rf.trashed_at IS NULL AND NOT EXISTS (SELECT 1 FROM avalon_files ta
      WHERE ta.org_id = rf.org_id AND ta.trashed_at IS NOT NULL
        AND ta.file_id IN (SELECT value FROM json_each(rf.chain_json)))
    ORDER BY rf.serial LIMIT 1)`;

/** Doc `r`'s place in Files open to this person (`files/visibility.ts` `sees`). */
export const docPlaceOpen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
) => {
  const folderOpen = (start: Statement.Fragment) =>
    // oxlint-disable-next-line t3code/avalon-file-reads -- checks the doc's home folder through fileChainOpen.
    sql`COALESCE((SELECT ${fileChainOpen(sql, personId)} FROM avalon_files s
      WHERE s.org_id = r.org_id AND s.file_id = ${start}), 1)`;
  // oxlint-disable-next-line t3code/avalon-file-reads -- checks the doc's Files placement through fileChainOpen.
  return sql`COALESCE(
    (SELECT ${fileChainOpen(sql, personId)} FROM avalon_files s
      WHERE s.org_id = r.org_id AND s.record_id = r.record_id),
    CASE WHEN EXISTS (SELECT 1 FROM avalon_file_changes fh WHERE fh.org_id = r.org_id
        AND fh.source_key = 'doc:' || r.record_id) THEN 0
      WHEN EXISTS (SELECT 1 FROM avalon_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM avalon_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (NOT json_valid(hv.file_json)
          OR (json_extract(hv.file_json, '$.source.kind') = 'mail'
            AND json_extract(hv.file_json, '$.source.privateTo') IS NULL
            AND json_extract(hv.file_json, '$.source.heldBy') IS NULL))) THEN 0
      WHEN EXISTS (SELECT 1 FROM avalon_doc_versions hv WHERE hv.org_id = r.org_id
        AND hv.record_id = r.record_id AND hv.body_kind = 'file'
        AND hv.version = (SELECT MAX(lv.version) FROM avalon_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
        AND (r.category = 'quote' OR json_extract(hv.file_json, '$.number') IS NOT NULL))
        THEN ${docPlaceOn(sql, personId, "sees_money")}
      WHEN ${docInheritedSensitive(sql)} THEN 0
      WHEN r.project_id IS NOT NULL THEN COALESCE((SELECT ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'project:' || hp.record_id`)},
            ${roleFolder(sql, sql`'client:' || hp.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
        FROM avalon_records hp WHERE hp.org_id = r.org_id AND hp.record_id = r.project_id), 0)
      WHEN r.party_id IS NOT NULL THEN EXISTS (SELECT 1 FROM avalon_records hc
          WHERE hc.org_id = r.org_id AND hc.record_id = r.party_id)
        AND ${folderOpen(sql`COALESCE(${roleFolder(sql, sql`'client:' || r.party_id`)}, ${roleFolder(sql, sql`'clients'`)})`)}
      ELSE ${folderOpen(roleFolder(sql, sql`CASE WHEN json_extract(r.fields_json, '$.home') = 'company' THEN 'company' ELSE 'unfiled' END`))}
    END)`;
};

/** The one rule for doc `r` in `avalon_docs`: its place in Files open and the doc itself open. */
export const docOpen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) => sql`COALESCE(${docOwnOpen(sql, personId, keptImages)} AND ${docPlaceOpen(sql, personId)}, 0)`;

export const docVersionSeen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`(${docOpen(sql, personId, keptImages)} AND (NOT ${docPictureOrigin(sql)}
    OR ${docPictureVersionSeen(sql, personId, { keptImages })}))`;

export const docFileServed = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) => sql`(${docVersionSeen(sql, personId, keptImages)} AND NOT ${docFileGone(sql)})`;

export const docKeyedAs = (sql: SqlClient.SqlClient, viewer: AvalonViewer) =>
  viewer.keyed !== true ? sql`1 = 1` : sql`NOT ${docKeyWithheld(sql)}`;

export const docViewSees = (
  sql: SqlClient.SqlClient,
  people: ReadonlyArray<AvalonPersonId>,
): Statement.Fragment =>
  people.length === 0 ? sql`0 = 1` : sql.and(people.map((person) => docOpen(sql, person)));

/** Docs `r` (in `avalon_docs`) that `viewer` sees. */
export const docSeenBy = (sql: SqlClient.SqlClient, viewer: AvalonViewer) =>
  sql`(${viewer._tag === "ownerLevel" ? sql`1 = 1` : docViewSees(sql, viewer.people)} AND ${docKeyedAs(sql, viewer)})`;

/** Whether doc `recordId` is open below owner level under `docOpen`. */
export const docOpenBelowOwner = Effect.fn("AvalonDocs.docOpenBelowOwner")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND (${docOpen(sql, sql`''`)}
        OR EXISTS (SELECT 1 FROM avalon_people p
          WHERE p.org_id = r.org_id AND p.removed_at IS NULL
            AND NOT ${sql.literal(isOwnerLevelSql("p"))}
            AND ${docOpen(sql, sql`p.person_id`)}))
    LIMIT 1`;
  return rows.length > 0;
});

/** Whether every one of `people` sees doc `recordId` in `avalon_docs` now. */
export const docVisible = Effect.fn("AvalonDocs.docVisible")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} AND ${docViewSees(sql, people)} LIMIT 1`;
  return rows.length > 0;
});

/** Whether every one of `people` sees version `version` of doc `recordId` in `avalon_docs` now. */
export const docVersionVisible = Effect.fn("AvalonDocs.docVersionVisible")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  recordId: string,
  version: number,
) {
  const sql = yield* SqlClient.SqlClient;
  if (people.length === 0) return false;
  const rows = yield* sql`SELECT 1 FROM avalon_docs r JOIN avalon_doc_versions pv
      ON pv.org_id = r.org_id AND pv.record_id = r.record_id AND pv.version = ${version}
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${sql.and(people.map((person) => docVersionSeen(sql, person)))} LIMIT 1`;
  return rows.length > 0;
});

/** Which of `recordIds` in `avalon_docs` this person sees now. */
export const docsVisibleTo = Effect.fn("AvalonDocs.docsVisibleTo")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM avalon_docs r
    WHERE r.org_id = ${stableBinding(sql, orgId)} AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND ${docOpen(sql, personId)}
    ORDER BY r.record_id`;
  return new Set(rows.map((row) => row.recordId));
});

/** Non-owner teammates currently seeing doc `recordId`, for `teamSeq` bumps. */
export const docTeammateReaders = Effect.fn("AvalonDocs.teammateReaders")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM avalon_people p
    JOIN avalon_docs r ON r.org_id = p.org_id AND r.record_id = ${recordId}
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      AND NOT ${sql.literal(isOwnerLevelSql("p"))}
      AND ${docOpen(sql, sql`p.person_id`)}
    ORDER BY p.person_id`;
  return rows.map((row) => row.personId);
});
