import {
  AVALON_EXPORT_TOO_LARGE,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { personReads } from "../chat/sharing.ts";
import { ownerExportTotals } from "../files/visibility.ts";
import { docFileGone as avalonDocFileGone } from "../docs/docRules.ts";

// Leave room for JSON, ZIP headers, directory entries and changes between issuing and opening a link.
const MAX_BYTES = 3.5 * 1024 ** 3;
const MAX_ITEMS = 60_000;
const UNSIZED_ATTACHMENT_BYTES = 1024 ** 2;
// A history line's words around its fields: time, entry, who, via, keys and quotes.
const CHANGE_LINE_BYTES = 200;

/**
 * A metadata estimate, not a traversal of the stores. Filed docs also have a copy in docs/, and
 * each earlier text version of a doc is a file of its own in docs/history/.
 */
export const checkExportSize = Effect.fn("AvalonExport.checkSize")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* ownerExportTotals(orgId, personId);
  const [other] = yield* sql<{ bytes: number; entries: number }>`
    WITH docs AS (
      SELECT r.record_id, v.body_kind, length(CAST(v.body AS BLOB)) AS bodyBytes, v.file_json FROM avalon_docs r
      LEFT JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
        AND v.version = (SELECT max(version) FROM avalon_doc_versions d
          WHERE d.org_id = r.org_id AND d.record_id = r.record_id)
      WHERE r.org_id = ${orgId} AND NOT ${avalonDocFileGone(sql)}
        AND coalesce(json_extract(v.file_json, '$.source.privateTo'), ${personId}) = ${personId}
    ), chat AS (
      SELECT avalon_messages.message_id, avalon_messages.chat_id, attachments_json, length(CAST(body AS BLOB)) AS bodyBytes
      FROM avalon_messages JOIN avalon_chats c ON c.org_id = avalon_messages.org_id AND c.chat_id = avalon_messages.chat_id
      WHERE avalon_messages.org_id = ${orgId} AND c.archived_at IS NULL AND status = 'posted'
        AND (c.task_record_id IS NOT NULL OR ${personReads(sql, personId)})
    ), attachments AS (
      SELECT a.attachment_id AS id, json_extract(j.value,'$.sizeBytes') AS bytes FROM chat m
      JOIN avalon_message_attachments a ON a.org_id = ${orgId} AND a.chat_id = m.chat_id AND a.message_id = m.message_id
      JOIN json_each(m.attachments_json) j ON json_extract(j.value,'$.id') = a.attachment_id
    ), earlier AS (
      SELECT length(CAST(v.body AS BLOB)) AS bytes FROM docs
      JOIN avalon_doc_versions v ON v.org_id = ${orgId} AND v.record_id = docs.record_id
      WHERE v.body_kind <> 'file' AND v.version < (SELECT max(version) FROM avalon_doc_versions d
        WHERE d.org_id = v.org_id AND d.record_id = v.record_id)
    ), entries(bytes) AS (
      SELECT bytes FROM attachments
      UNION ALL SELECT json_extract(j.value,'$.sizeBytes') FROM avalon_record_comments c,
        json_each(c.files_json) j WHERE c.org_id = ${orgId} AND c.removed_at IS NULL
      UNION ALL SELECT CASE WHEN body_kind = 'file' THEN json_extract(file_json, '$.bytes')
        ELSE coalesce(bodyBytes,0) END FROM docs
      UNION ALL SELECT a.bytes FROM avalon_doc_files f JOIN docs ON docs.record_id = f.record_id
        LEFT JOIN attachments a ON a.id = f.attachment_id WHERE f.org_id = ${orgId}
      UNION ALL SELECT ${UNSIZED_ATTACHMENT_BYTES} FROM avalon_people
        WHERE org_id = ${orgId} AND avatar_attachment_id IS NOT NULL
      UNION ALL SELECT json_extract(profile_json,'$.logo.bytes') FROM avalon_company_profile
        WHERE org_id = ${orgId} AND json_valid(profile_json) AND json_extract(profile_json,'$.logo.attachmentId') IS NOT NULL
      UNION ALL SELECT coalesce(k.size_bytes, a.bytes) FROM avalon_records r
        JOIN json_tree(r.fields_json) j ON j.type = 'text' AND j.value GLOB ${`${STORED_ID.attachmentDash}*`}
        LEFT JOIN avalon_kept_files k ON k.org_id = r.org_id AND k.attachment_id = lower(j.value)
        LEFT JOIN attachments a ON a.id = j.value
        WHERE r.org_id = ${orgId} AND r.register_id NOT IN ('clients','projects','docs')
    )
    SELECT count(*) + (SELECT count(*) FROM earlier) AS entries,
      total(coalesce(bytes, ${UNSIZED_ATTACHMENT_BYTES}))
      + (SELECT 2 * total(bodyBytes) FROM chat)
      + (SELECT total(bytes) FROM earlier)
      -- entry-history is written twice, as .jsonl and .txt.
      + (SELECT 2 * total(length(CAST(c.fields_json AS BLOB)) + ${CHANGE_LINE_BYTES})
        FROM avalon_record_changes c JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
        WHERE c.org_id = ${orgId} AND r.register_id <> 'docs')
      -- settings, connections, mail-rules, promises, file-history and space history are written twice (.jsonl and .txt).
      + (SELECT 2 * total(length(CAST(what AS BLOB)) + length(CAST(match_json AS BLOB)) + ${CHANGE_LINE_BYTES})
        FROM avalon_mail_rules WHERE org_id = ${orgId} AND state <> 'removed')
      + (SELECT 2 * total(length(CAST(address AS BLOB)) + length(CAST(coalesce(name, '') AS BLOB)) + 120)
        FROM avalon_bill_senders WHERE org_id = ${orgId} AND state <> 'removed')
      + (SELECT 2 * total(length(CAST(address AS BLOB)) + length(CAST(bank_name AS BLOB)) + length(CAST(accounts_json AS BLOB)) + 120)
        FROM avalon_bank_senders WHERE org_id = ${orgId} AND state <> 'removed')
      + (SELECT 2 * total(length(CAST(title AS BLOB)) + 120)
        FROM avalon_chat_promises WHERE org_id = ${orgId} AND person_id = ${personId} AND state IN ('open', 'done', 'dropped'))
      + (SELECT 2 * total(length(CAST(coalesce(from_name, '') AS BLOB)) + length(CAST(coalesce(to_name, '') AS BLOB)) + ${CHANGE_LINE_BYTES})
        FROM avalon_file_changes WHERE org_id = ${orgId})
      + (SELECT 2 * total(length(CAST(label AS BLOB)) + length(CAST(coalesce(note, '') AS BLOB)) + ${CHANGE_LINE_BYTES})
        FROM avalon_connections WHERE org_id = ${orgId} AND removed_at IS NULL)
      + (SELECT 2 * total(length(CAST(tool_name AS BLOB)) + 60)
        FROM avalon_connection_tools WHERE org_id = ${orgId} AND removed_at IS NULL)
      + (SELECT 2 * total(length(CAST(coalesce(why, '') AS BLOB)) + 120)
        FROM avalon_space_shapes WHERE org_id = ${orgId} AND person_id IN ('', ${personId})) AS bytes FROM entries`;
  if (files.bytes + other!.bytes > MAX_BYTES || files.entries + other!.entries > MAX_ITEMS)
    return yield* new AvalonChatError({ reason: "limit", message: AVALON_EXPORT_TOO_LARGE });
});
