import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { recordOpen } from "../access/recordSight.ts";
import { docOwnOpen } from "../docs/docRules.ts";

/** A bound value the planner reads as a constant, never as an index it could seek wrongly. */
const stable = (sql: SqlClient.SqlClient, value: string) => sql`(${value} || '')`;

/** `role` of folder `n` without a given-up suffix (`client:<record>~<file>`), as `roleRecord` reads it. */
const folderRole = (sql: SqlClient.SqlClient, n: string) =>
  sql.literal(
    `(CASE WHEN instr(${n}.role, '~') > 0 THEN substr(${n}.role, 1, instr(${n}.role, '~') - 1) ELSE ${n}.role END)`,
  );
/** `n` is a client's, project's or task's folder (`files/visibility.ts` `roleRecord`). */
const recordFolder = (sql: SqlClient.SqlClient, n: string) =>
  sql.literal(
    `(${n}.role LIKE 'client:%' OR ${n}.role LIKE 'project:%' OR ${n}.role LIKE 'task:%')`,
  );
/** This person has `place` on in the company of file `s`. */
const fileOwnerHas = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  place: "sees_money",
) =>
  sql`EXISTS (SELECT 1 FROM avalon_people sp WHERE sp.org_id = s.org_id
    AND sp.person_id = ${typeof personId === "string" ? stable(sql, personId) : personId}
    AND sp.${sql.literal(place)} = 1)`;
/** File `s` and every folder above it, as ids to seek: an OR of the two reads every company file. */
const selfAndAbove = (sql: SqlClient.SqlClient) =>
  sql`(SELECT value FROM json_each(s.chain_json) UNION ALL SELECT s.file_id)`;
/**
 * File `s` sits under Money and came from no mailbox, and this person has Money: Avalon's own
 * owners-only mark there (`owners_only`) opens to them (`files/visibility.ts` `reachOf`).
 */
const moneyOpen = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(s.untrusted = 0 AND ${fileOwnerHas(sql, personId, "sees_money")}
    AND EXISTS (SELECT 1 FROM avalon_files mn WHERE mn.org_id = s.org_id AND mn.role = 'money'
      AND mn.file_id IN ${selfAndAbove(sql)}))`;
/** Doc `r` in `avalon_docs` as this person reads the doc itself. */
const docGateSeen = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`COALESCE(${docOwnOpen(sql, personId)}, 0)`;
/** The nearest record's folder over `s`, or `s` itself: that record's Space says who opens it. */
const recordGate = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(${recordFolder(sql, "n")} AND NOT EXISTS (SELECT 1 FROM avalon_files d
      WHERE d.org_id = s.org_id AND d.file_id IN ${selfAndAbove(sql)} AND ${recordFolder(sql, "d")}
        AND json_array_length(d.chain_json) > json_array_length(n.chain_json))
    AND NOT ${recordOpen(sql, sql`s.org_id`, sql`substr(${folderRole(sql, "n")}, instr(${folderRole(sql, "n")}, ':') + 1)`, personId)})`;
/**
 * File `s` and every folder above it open to this person: none kept from them by a mark, the
 * nearest record's folder open to them in its Space, no Space's own folder (a file there opens
 * through its record, `filesThroughRecords`), nothing in Trash wider than when it went, the chain whole. `marks` leaves the record out, for a caller that asked its Space already.
 */
export const fileChainOpen = (
  sql: SqlClient.SqlClient,
  personId: AvalonPersonId | Statement.Fragment,
  only?: "marks",
) =>
  sql`(s.chain_json IS NOT NULL AND json_array_length(s.chain_json) = (SELECT COUNT(*)
      FROM avalon_files z WHERE z.org_id = s.org_id
        AND z.file_id IN (SELECT value FROM json_each(s.chain_json)))
    AND NOT EXISTS (SELECT 1 FROM avalon_files n WHERE n.org_id = s.org_id
      AND n.file_id IN ${selfAndAbove(sql)}
      AND (n.audience = 'owners'
        OR (n.owners_only = 1 AND NOT ${moneyOpen(sql, personId)})
        OR n.role LIKE 'space:%'
        ${only === "marks" ? sql`` : sql`OR ${recordGate(sql, personId)}`}
        OR (n.trashed_reach_json IS NOT NULL AND (NOT json_valid(n.trashed_reach_json)
          OR json_extract(n.trashed_reach_json, '$.owners') IS NOT 0
          OR (json_extract(n.trashed_reach_json, '$.money') = 1
            AND NOT ${fileOwnerHas(sql, personId, "sees_money")})
          OR EXISTS (SELECT 1 FROM json_each(n.trashed_reach_json, '$.gates') g
            WHERE CASE WHEN instr(g.value, '@') > 0
              THEN NOT EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = s.org_id
                AND r.record_id = substr(g.value, 1, instr(g.value, '@') - 1)
                AND g.value = r.record_id || '@' || (SELECT MAX(lv.version)
                  FROM avalon_doc_versions lv WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
                AND ${docGateSeen(sql, personId)})
              ELSE NOT ${recordOpen(sql, sql`s.org_id`, sql`g.value`, personId)} END))))))`;
/**
 * The one rule for file `s`: who may list, open, download, version, move, overwrite or be shown
 * it. Its chain open to them (`fileChainOpen`), and a doc's file only at the doc's latest version
 * and to someone who reads the doc itself. Every Files read asks it (`files/visibility.ts`
 * `visible`), and so do a doc's place (`docPlaceOpen`) and the asset route (`docFileServed`).
 */
export const fileOpen = (sql: SqlClient.SqlClient, personId: AvalonPersonId | Statement.Fragment) =>
  sql`(${fileChainOpen(sql, personId)} AND (s.record_id IS NULL OR EXISTS (SELECT 1
    FROM avalon_docs r WHERE r.org_id = s.org_id AND r.record_id = s.record_id
      AND s.doc_version = (SELECT MAX(lv.version) FROM avalon_doc_versions lv
        WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      AND ${docGateSeen(sql, personId)})))`;
