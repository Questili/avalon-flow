import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPathById } from "../../../attachmentStore.ts";
import type { FilesCore } from "../../files/core.ts";
import { checkName, fileNameOf } from "../../files/names.ts";
import { outlinesFor } from "../service/compose.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { FROM_ATTACHMENT, spaceRole } from "../store/held.ts";
import type { Company } from "../types.ts";

type Own = FilesCore["own"];

/** A Space's folder in Files, made the first time one of its records is given a file. */
export const spaceFolder = Effect.fn("SpaceFiles.folder")(function* (
  own: Own,
  orgId: AvalonOrgId,
  company: Company,
  space: string,
) {
  const root = yield* own.rootOf(orgId);
  const all = yield* own.ensureFolder(orgId, "spaces", "Spaces", root.fileId, "team");
  const name = outlinesFor(company).find((one) => one.space === space)?.name ?? space;
  const id = yield* own.ensureFolder(orgId, spaceRole(space), name, all, null);
  return yield* own.chainOf(orgId, id);
});

type OldFile = {
  id: string;
  kind: string;
  name: string | null;
  page: string | null;
  title: string | null;
  mimeType: string | null;
  mailed: number;
};

/**
 * Files what records brought with them from before Spaces, which they still call by its old id.
 * One that can't be filed is counted and tried again at the next sweep.
 */
export const adoptFiles = Effect.fn("SpaceFiles.adopt")(function* (own: Own, orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  let failed = 0;
  const oldAfter = (after: string) =>
    // oxlint-disable-next-line t3code/avalon-file-reads -- Avalon's own filing: ids no file in Files stands for yet, shown to no one.
    sql<OldFile>`SELECT h.file_id AS id, MIN(k.name) AS kind,
        COALESCE(
          (SELECT b.name FROM avalon_bill_reads b WHERE b.org_id = h.org_id AND b.attachment_id = h.file_id),
          (SELECT p.name FROM avalon_kept_files p WHERE p.org_id = h.org_id AND p.attachment_id = h.file_id),
          (SELECT json_extract(j.value, '$.name') FROM avalon_message_attachments a
            JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id,
            json_each(COALESCE(m.attachments_json, '[]')) j
            WHERE a.org_id = h.org_id AND a.attachment_id = h.file_id
              AND json_extract(j.value, '$.id') = h.file_id LIMIT 1),
          (SELECT json_extract(v.file_json, '$.name') FROM avalon_doc_versions v
            WHERE v.org_id = h.org_id AND v.file_attachment_id = h.file_id
              AND json_extract(v.file_json, '$.recipe') IS NULL LIMIT 1)) AS name,
        -- All pages of one kind were made under one name, so the number says which is which.
        (SELECT CASE WHEN instr(v.title, json_extract(v.file_json, '$.number')) > 0 THEN v.title
            ELSE v.title || ' ' || COALESCE(json_extract(v.file_json, '$.number'), 'draft') END
            || CASE WHEN v.version > 1 THEN ', version ' || v.version ELSE '' END
          FROM avalon_doc_versions v WHERE v.org_id = h.org_id AND v.file_attachment_id = h.file_id
          LIMIT 1) AS page,
        (SELECT r.title FROM avalon_doc_files d JOIN avalon_docs r
          ON r.org_id = d.org_id AND r.record_id = d.record_id
          WHERE d.org_id = h.org_id AND d.attachment_id = h.file_id LIMIT 1) AS title,
        COALESCE(
          (SELECT b.mime_type FROM avalon_bill_reads b WHERE b.org_id = h.org_id AND b.attachment_id = h.file_id),
          (SELECT p.mime_type FROM avalon_kept_files p WHERE p.org_id = h.org_id AND p.attachment_id = h.file_id),
          (SELECT json_extract(v.file_json, '$.mimeType') FROM avalon_doc_versions v
            WHERE v.org_id = h.org_id AND v.file_attachment_id = h.file_id LIMIT 1),
          (SELECT d.mime_type FROM avalon_doc_files d
            WHERE d.org_id = h.org_id AND d.attachment_id = h.file_id LIMIT 1)) AS "mimeType",
        EXISTS (SELECT 1 FROM avalon_bill_reads b WHERE b.org_id = h.org_id
          AND b.attachment_id = h.file_id AND b.mail_from IS NOT NULL) AS mailed
      FROM avalon_engine_files h JOIN avalon_engine_ids i ON i.rid = h.rid
        JOIN avalon_engine_kinds k ON k.kind = i.kind
      WHERE h.org_id = ${orgId} AND h.held = 1 AND h.file_id NOT GLOB 'F-*' AND h.file_id > ${after}
        AND NOT EXISTS (SELECT 1 FROM avalon_files f
          WHERE f.org_id = h.org_id AND f.source_key = ${FROM_ATTACHMENT} || h.file_id)
      GROUP BY h.file_id ORDER BY h.file_id LIMIT 200`;
  let old = yield* oldAfter("");
  while (old.length > 0) {
    const company = yield* (yield* spaceStore()).company(orgId);
    for (const { id, kind, name, page, title, mimeType, mailed } of old) {
      const path = resolveAttachmentPathById({
        attachmentsDir: own.roots.attachmentsDir,
        attachmentId: id,
      });
      const space = company.c.kinds[kind]?.space;
      if (path === null || space === undefined) {
        failed += 1;
        continue;
      }
      const wanted = name ?? `${page ?? title ?? "File"}${path.slice(path.lastIndexOf("."))}`;
      const checked = checkName(wanted);
      const filed = yield* own
        .lockedChange(
          orgId,
          Effect.gen(function* () {
            yield* own.addFile(
              orgId,
              { _tag: "system" },
              own.newBatch(),
              yield* spaceFolder(own, orgId, company, space),
              typeof checked === "string" ? checked : fileNameOf(wanted, ""),
              yield* own.keepStoreFile(orgId, path),
              {
                mimeType: mimeType ?? "application/octet-stream",
                sourceKey: `${FROM_ATTACHMENT}${id}`,
                untrusted: mailed === 1,
              },
            );
            return true;
          }),
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.as(Effect.logWarning("A record's old file wasn't filed.", cause), false),
          ),
        );
      if (!filed) failed += 1;
    }
    old = yield* oldAfter(old.at(-1)!.id);
  }
  return failed;
});
