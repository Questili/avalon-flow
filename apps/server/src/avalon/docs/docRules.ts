import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { isRecord, recordKeptToOwners } from "../access/recordSight.ts";
import { personReads } from "../chat/sharing.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";

/**
 * Pure SQL visibility predicates over `avalon_docs r`, free of imports from `work/teamView.ts` so
 * both `work/teamView.ts` and `docs/access.ts` share the exact same doc rules without cycles.
 */

const DOC_PICTURE_ORIGIN = "picture:";
const PICTURE_DOC_PATTERN = `'${DOC_PICTURE_ORIGIN.replaceAll("'", "''")}%'`;

/** Doc kinds that carry prices: labelled when made (`Docs.create`). */
export const DOC_MONEY_KINDS: ReadonlyArray<string> = ["quote", "proposal"];

const stable = (sql: SqlClient.SqlClient, value: string) => sql`(${value} || '')`;

/**
 * Person `personId` has `place` turned on and is still in the company of row `r`. The one copy of
 * this check: its own alias is one no caller uses, since a caller's `p.person_id` would otherwise be
 * read as this query's own and ask whether anyone has the place.
 */
export const docPlaceOn = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  place: "sees_money" | "sees_clients" | "sees_docs",
) =>
  sql`EXISTS (SELECT 1 FROM avalon_people place_p WHERE place_p.org_id = r.org_id
    AND place_p.person_id = ${typeof personId === "string" ? stable(sql, personId) : personId}
    AND place_p.removed_at IS NULL AND place_p.${sql.literal(place)} = 1)`;

/** The record doc `r` is filed under: its project, whose people may not open the client, else its client. */
export const docHome = (sql: SqlClient.SqlClient) => sql`COALESCE(r.project_id, r.party_id)`;

/** Doc `r` names a client or project that is no record of a Space, or never was. */
export const docHomeGone = (sql: SqlClient.SqlClient) =>
  sql`((r.party_id IS NOT NULL AND NOT ${isRecord(sql, sql`r.org_id`, sql`r.party_id`)})
    OR (r.project_id IS NOT NULL AND NOT ${isRecord(sql, sql`r.org_id`, sql`r.project_id`)}))`;

/** Doc `r` is filed under a record its Space keeps to the owners. */
const docParentLabelled = (sql: SqlClient.SqlClient) =>
  sql`(${docHome(sql)} IS NOT NULL
    AND ${recordKeptToOwners(sql, sql`r.org_id`, docHome(sql))})`;

export const docInheritedSensitive = (sql: SqlClient.SqlClient) => docParentLabelled(sql);

/** Doc `r`'s file `kf` in Files, or a folder above it, carries `mark` (on `kn`). */
const docFileMarked = (sql: SqlClient.SqlClient, mark: Statement.Fragment) =>
  // oxlint-disable-next-line t3code/avalon-file-reads -- a doc's label in Files, which only narrows who reads it.
  sql`EXISTS (SELECT 1 FROM avalon_files kf JOIN avalon_files kn
    ON kn.org_id = kf.org_id AND kn.file_id IN (
      SELECT value FROM json_each(kf.chain_json) UNION ALL SELECT kf.file_id)
    WHERE kf.org_id = r.org_id AND kf.record_id = r.record_id AND ${mark})`;

/** Doc `r`'s file in Files, or a folder above it, is kept to the owners (`files/visibility.ts`). */
export const docFilesKeptToOwners = (sql: SqlClient.SqlClient) =>
  docFileMarked(sql, sql`(kn.audience = 'owners' OR kn.owners_only = 1)`);

/**
 * Doc `r`'s file is closed to everyone below the owners. Avalon's own mark under Money isn't that:
 * people with Money open it there, so whoever shows a doc to a person asks `docOpen` of it too
 * (`chat/privateDocs.ts`).
 */
export const docFileClosed = (sql: SqlClient.SqlClient) =>
  docFileMarked(
    sql,
    // oxlint-disable-next-line t3code/avalon-file-reads -- which of a doc's marks in Files no one below the owners opens.
    sql`(kn.audience = 'owners' OR (kn.owners_only = 1 AND (kf.untrusted = 1 OR NOT EXISTS (
      SELECT 1 FROM avalon_files km WHERE km.org_id = kf.org_id AND km.role = 'money'
        AND km.file_id IN (SELECT value FROM json_each(kf.chain_json))))))`,
  );

/** Doc `r` is private now: labelled, filed under what is, or its file closed. */
export const docSensitiveNow = (sql: SqlClient.SqlClient) =>
  sql`(r.sensitive = 1 OR ${docInheritedSensitive(sql)} OR ${docFileClosed(sql)})`;

/** What a coding-agent key never carries for a doc `r`. */
export const docKeyWithheld = (sql: SqlClient.SqlClient) =>
  sql`(r.sensitive = 1 OR ${docParentLabelled(sql)} OR ${docFilesKeptToOwners(sql)}
    OR ${docHomeGone(sql)})`;

export const docPictureOrigin = (sql: SqlClient.SqlClient) =>
  sql`r.origin_key LIKE ${sql.literal(PICTURE_DOC_PATTERN)}`;

export type DocPictureSight = {
  readonly main?: boolean;
  readonly keptImages?: ReadonlyArray<string> | undefined;
};

const pictureVersionReader = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  keptImages: ReadonlyArray<string> = [],
) =>
  sql`COALESCE(pv.audience = 'shared' AND (EXISTS (SELECT 1 FROM avalon_picture_images pi
    JOIN avalon_message_attachments pa ON pa.org_id = pi.org_id AND pa.attachment_id = pi.attachment_id
    JOIN avalon_messages ON avalon_messages.org_id = pa.org_id AND avalon_messages.message_id = pa.message_id
    WHERE pi.org_id = pv.org_id AND pi.record_id = pv.record_id AND pi.version = pv.version
      AND avalon_messages.status <> 'deleted' AND ${personReads(sql, typeof personId === "string" ? stable(sql, personId) : personId)})${
        keptImages.length === 0
          ? sql``
          : sql` OR EXISTS (SELECT 1 FROM avalon_picture_images pi
            WHERE pi.org_id = pv.org_id AND pi.record_id = pv.record_id AND pi.version = pv.version
              AND pi.attachment_id IN ${sql.in([...keptImages])})`
      }), 0)`;

export const docPictureVersionSeen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  sight: DocPictureSight = {},
) =>
  sql`(NOT ${docSensitiveNow(sql)} AND (${pictureVersionReader(sql, personId, sight.keptImages)}
    OR (r.team_shared = 1 AND ${sight.main === true ? docPlaceOn(sql, personId, "sees_docs") : sql`1 = 1`})))`;

const docPictureReader = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  sight: DocPictureSight = {},
) =>
  sql`(${docPictureOrigin(sql)} AND EXISTS (SELECT 1 FROM avalon_doc_versions pv
    WHERE pv.org_id = r.org_id AND pv.record_id = r.record_id
      AND pv.version = (SELECT MAX(lv.version) FROM avalon_doc_versions lv
        WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      AND ${docPictureVersionSeen(sql, personId, sight)}))`;

/** A version of doc `r` is a made file matching `kind`. */
const docFileVersion = (sql: SqlClient.SqlClient, kind: Statement.Fragment) =>
  sql`EXISTS (SELECT 1 FROM avalon_doc_versions fv WHERE fv.org_id = r.org_id
    AND fv.record_id = r.record_id AND fv.body_kind = 'file' AND ${kind})`;

/** Doc `r` is a quote or was made from a record: what it says is that record's. */
const docMoneyKind = (sql: SqlClient.SqlClient) =>
  sql`(r.category = 'quote' OR EXISTS (SELECT 1
    FROM avalon_doc_versions mv
    JOIN avalon_doc_jobs mj ON mj.org_id = mv.org_id AND mj.worker_id = mv.worker_id
    WHERE mv.org_id = r.org_id AND mv.record_id = r.record_id
      AND mj.entry_record_id IS NOT NULL))`;

/** Doc `r` holds company money: a quote or proposal, an invoice's file, or one made from a record. */
export const docMoneyDoc = (sql: SqlClient.SqlClient) =>
  sql`(COALESCE(r.category IN ${sql.in(DOC_MONEY_KINDS)}, 0) OR COALESCE(${docMoneyKind(sql)}, 0)
    OR ${docFileVersion(sql, sql`json_valid(fv.file_json) AND json_extract(fv.file_json, '$.number') IS NOT NULL`)})`;

/** Which of these docs hold company money (`docMoneyDoc`): below owner level, never changed by hand. */
export const docMoneyDocsOf = Effect.fn("AvalonDocs.moneyDocsOf")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([...recordIds])} AND ${docMoneyDoc(sql)}`;
  return new Set(rows.map((row) => row.recordId));
});

/** Doc `r` is a priced draft filed at this person's own ask to go up from their card. */
export const docOwnMoneyDraft = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
) =>
  sql`COALESCE(r.sensitive = 1 AND r.marked_by_person_id IS NULL
    AND r.category IN ${sql.in(DOC_MONEY_KINDS)}
    AND json_extract(r.fields_json, '$.draftFor') = ${personId} AND NOT ${docInheritedSensitive(sql)}
    AND NOT EXISTS (SELECT 1 FROM avalon_doc_versions ov
      WHERE ov.org_id = r.org_id AND ov.record_id = r.record_id
        AND NOT COALESCE((ov.actor_kind = 'person' AND ov.actor_id = ${personId})
          OR (ov.actor_kind = 'agent' AND ov.audience = 'shared'), 0)), 0)`;

const heldMail = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(json_extract(fv.file_json, '$.source.heldBy.personId') = ${personId}
    AND EXISTS (SELECT 1 FROM avalon_handovers h JOIN avalon_people hp ON hp.org_id = h.org_id
      AND hp.person_id = h.person_id AND hp.removed_at IS NULL
      WHERE h.org_id = fv.org_id AND h.person_id = ${personId} AND h.thing = 'mailbox'
        AND h.scope = json_extract(fv.file_json, '$.source.heldBy.connectionId')))`;

const othersMail = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  docFileVersion(
    sql,
    sql`(NOT json_valid(fv.file_json) OR (json_extract(fv.file_json, '$.source.kind') = 'mail'
      AND json_extract(fv.file_json, '$.source.privateTo') IS NOT ${personId}
      AND NOT ${heldMail(sql, personId)}))`,
  );

const ownerTurnKept = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(r.team_shared = 0 AND r.project_id IS NULL
    AND json_extract(r.fields_json, '$.home') IS NOT 'company'
    AND json_extract(r.fields_json, '$.draftFor') IS NOT ${personId}
    AND EXISTS (SELECT 1 FROM avalon_doc_versions ov WHERE ov.org_id = r.org_id
      AND ov.record_id = r.record_id AND ov.audience = 'owner_only'))`;

/**
 * Doc `r` was written in an owner's own chat and filed under no project: the owners' until one of
 * them shares it (`team_shared`). Not a teammate's draft, nor mail, prices or a picture, which
 * their own rules keep.
 */
export const docFromOwnersChat = (sql: SqlClient.SqlClient) =>
  sql`(r.project_id IS NULL AND json_extract(r.fields_json, '$.home') IS NOT 'company'
    AND json_extract(r.fields_json, '$.draftFor') IS NULL
    AND EXISTS (SELECT 1 FROM avalon_doc_versions ov WHERE ov.org_id = r.org_id
      AND ov.record_id = r.record_id AND ov.audience = 'owner_only')
    AND NOT ${docPictureOrigin(sql)} AND NOT ${docMoneyDoc(sql)} AND NOT ${docMailFile(sql)})`;

/** Doc `r` is kept to owners now: sensitive or in an owners' chat not yet opened to the team. */
export const docOwnerOnlyNow = (sql: SqlClient.SqlClient) =>
  sql`(${docSensitiveNow(sql)} OR (${docFromOwnersChat(sql)} AND r.team_shared = 0))`;

/** Version `pv` is open to `personId`: unmarked or written by their own hand. */
export const docVersionOpen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
) => sql`(pv.owner_only = 0 OR (pv.actor_kind = 'person' AND pv.actor_id = ${personId}))`;

const othersDraft = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(json_extract(r.fields_json, '$.draftFor') IS NOT NULL
    AND json_extract(r.fields_json, '$.draftFor') IS NOT ${personId}
    AND r.team_shared = 0 AND json_extract(r.fields_json, '$.home') IS NOT 'company')`;

/** Doc `r` holds a file saved from mail, or one Avalon can't read: its mailbox's, never opened by a switch. */
const docMailFile = (sql: SqlClient.SqlClient) =>
  docFileVersion(
    sql,
    sql`(NOT json_valid(fv.file_json) OR json_extract(fv.file_json, '$.source.kind') = 'mail')`,
  );

/** Doc `r` by what it is, whatever its folder. */
export const docOwnOpen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  keptImages?: ReadonlyArray<string>,
) =>
  sql`(CASE WHEN ${docPictureOrigin(sql)} THEN ${docPictureReader(sql, personId, { keptImages })}
    WHEN ${docOwnMoneyDraft(sql, personId)} THEN 1
    ELSE NOT ${ownerTurnKept(sql, personId)} AND NOT ${othersDraft(sql, personId)}
      AND NOT ${othersMail(sql, personId)}
      AND (NOT ${docMoneyDoc(sql)} OR ${docPlaceOn(sql, personId, "sees_money")})
      AND (r.sensitive = 0 OR COALESCE(r.marked_by_person_id = ${personId}, 0))
  END)`;

/** Doc `r` is the owners' by what it is, whatever its folder: no teammate reads it now. */
const docKeptByItself = (sql: SqlClient.SqlClient) =>
  sql`((r.sensitive = 1 OR ${ownerTurnKept(sql, sql`''`)}) AND NOT ${docMailFile(sql)}
    AND NOT EXISTS (SELECT 1 FROM avalon_people kp WHERE kp.org_id = r.org_id
      AND kp.removed_at IS NULL AND NOT ${sql.literal(isOwnerLevelSql("kp"))}
      AND ${docOwnOpen(sql, sql`kp.person_id`)}))`;

/** Which of these docs are the owners' by what they are (`docKeptByItself`). */
export const docsKeptByThemselves = Effect.fn("AvalonDocs.keptByThemselves")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId" FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([...recordIds])}
      AND ${docKeptByItself(sql)}`;
  return new Set(rows.map((row) => row.recordId));
});

/** Doc `r` itself at version `pv`, whatever its place. */
export const docOwnSeen = (sql: SqlClient.SqlClient, personId: AvalonPersonId) =>
  sql`(COALESCE(${docOwnOpen(sql, personId)}, 0)
    AND (NOT ${docPictureOrigin(sql)} OR ${docPictureVersionSeen(sql, personId)}))`;

/** Doc `r`'s file in Files was deleted for good from Trash (no Files row, prior doc history). */
export const docFilePurged = (sql: SqlClient.SqlClient) =>
  // oxlint-disable-next-line t3code/avalon-file-reads -- the canonical permanent-purge check for avalon_docs.
  sql`(NOT EXISTS (SELECT 1 FROM avalon_files s WHERE s.org_id = r.org_id AND s.record_id = r.record_id)
    AND EXISTS (SELECT 1 FROM avalon_file_changes fh WHERE fh.org_id = r.org_id
      AND fh.source_key = 'doc:' || r.record_id))`;

/** Doc `r`'s file in Files is in Trash, or was deleted for good from it. */
export const docFileGone = (sql: SqlClient.SqlClient) =>
  // oxlint-disable-next-line t3code/avalon-file-reads -- the canonical doc-file trash check, mirrored from teamView.ts for avalon_docs.
  sql`(EXISTS (SELECT 1 FROM avalon_files s WHERE s.org_id = r.org_id AND s.record_id = r.record_id
      AND (s.trashed_at IS NOT NULL OR EXISTS (SELECT 1 FROM avalon_files t
        WHERE t.org_id = s.org_id AND t.trashed_at IS NOT NULL
          AND t.file_id IN (SELECT value FROM json_each(s.chain_json)))))
    OR ${docFilePurged(sql)})`;

/** What a client's Docs list shows this person of doc `r`'s money. */
export const docClientMoneySeen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
) =>
  sql`((NOT ${docMoneyKind(sql)} OR ${docPlaceOn(sql, personId, "sees_money")}) OR ${docOwnMoneyDraft(sql, personId)})`;
