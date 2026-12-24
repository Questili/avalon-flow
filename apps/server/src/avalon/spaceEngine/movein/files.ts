import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { liveScopes } from "../../access/liveScopes.ts";
import { docOpen, docFileGone } from "../../docs/access.ts";
import { fileOpen } from "../../files/fileSight.ts";
import { roleRecord } from "../../files/visibility.ts";
import { leftovers } from "../compare/left.ts";
import type { Member } from "../compare/members.ts";
import { filesThroughRecords } from "../store/held.ts";
import { withReadSession } from "../store/readSession.ts";
import { docOpen as docOpened, fileChainOpen as fileOpened } from "./old/teamView.ts";

type Item = {
  readonly name: string;
  readonly doc: boolean;
  /** Whose folder it is in, by the old id, or the folder itself. */
  readonly at: string;
  readonly where: string;
};
export type TodaysFiles = {
  /** Every doc, and every file that is no doc's, but what is in Trash. */
  readonly items: ReadonlyMap<string, Item>;
  /** Those each person can open, by their id. */
  readonly open: ReadonlyMap<string, ReadonlySet<string>>;
};

/** File `s` is no folder, no doc's own file, and not in Trash. */
const isPlain = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  // oxlint-disable-next-line t3code/avalon-file-reads -- which files are compared; the rules themselves say who opens them.
  sql`s.org_id = ${orgId} AND s.kind = 'file' AND s.record_id IS NULL AND s.trashed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM avalon_files t WHERE t.org_id = s.org_id
      AND t.trashed_at IS NOT NULL AND t.file_id IN (SELECT value FROM json_each(s.chain_json)))`;

/** What each of them can open today, by the rule of the old lists. Read before the move. */
export const todaysFiles = Effect.fn("SpaceMovein.todaysFiles")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<Member>,
) {
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/avalon-file-reads -- where each file is, to tell the owner how many someone loses there.
  const rows = yield* sql<{
    id: string;
    name: string;
    doc: number;
    home: string | null;
    role: string | null;
    folder: string | null;
    called: string | null;
  }>`SELECT i.id, i.name, i.doc, i.home, f.parent_id AS folder, p.name AS called,
      (SELECT n.role FROM avalon_files n WHERE n.org_id = f.org_id
        AND n.file_id IN (SELECT value FROM json_each(f.chain_json) UNION ALL SELECT f.file_id)
        AND (n.role LIKE 'client:%' OR n.role LIKE 'project:%' OR n.role LIKE 'task:%')
        ORDER BY json_array_length(n.chain_json) DESC LIMIT 1) AS role
    FROM (SELECT s.file_id AS id, s.name, 0 AS doc, NULL AS home, s.file_id AS file
        FROM avalon_files s WHERE ${isPlain(sql, orgId)}
      UNION ALL SELECT r.record_id, r.title, 1, COALESCE(r.project_id, r.party_id), (SELECT d.file_id
          FROM avalon_files d WHERE d.org_id = r.org_id AND d.record_id = r.record_id)
        FROM avalon_docs r WHERE r.org_id = ${orgId} AND NOT ${docFileGone(sql)}) i
    LEFT JOIN avalon_files f ON f.org_id = ${orgId} AND f.file_id = i.file
    LEFT JOIN avalon_files p ON p.org_id = f.org_id AND p.file_id = f.parent_id
    ORDER BY i.name, i.id`;
  const records = new Map(
    (yield* sql<{ id: string; name: string }>`SELECT record_id AS id,
        COALESCE(NULLIF(trim(title), '') || ' (' || key || ')', key) AS name
      FROM avalon_records WHERE org_id = ${orgId}`).map((one) => [one.id, one.name]),
  );
  const items = new Map(
    rows.map((row) => {
      const record = roleRecord(row.role) ?? (row.folder === null ? row.home : null);
      const known = record === null ? undefined : records.get(record);
      return [
        row.id,
        {
          name: row.name,
          doc: row.doc === 1,
          at: record ?? row.folder ?? "",
          where:
            known !== undefined
              ? `the folder of ${known}`
              : row.called
                ? `the folder ${row.called}`
                : "Files",
        },
      ] as const;
    }),
  );
  const open = new Map<string, ReadonlySet<string>>();
  for (const member of members) {
    const person = AvalonPersonId.make(member.id);
    // The old rule for a doc is asked of an old entry, and this version keeps docs on their own.
    // oxlint-disable-next-line t3code/avalon-file-reads -- today's own rule, asked for each person.
    const seen = yield* sql<{ id: string }>`SELECT s.file_id AS id FROM avalon_files s
        WHERE ${isPlain(sql, orgId)} AND ${fileOpened(sql, person)}
      UNION ALL SELECT r.record_id FROM (SELECT 'docs' AS register_id, * FROM avalon_docs) r
        WHERE r.org_id = ${orgId} AND ${docOpened(sql, person)}`;
    open.set(member.id, new Set(seen.map((one) => one.id).filter((id) => items.has(id))));
  }
  return { items, open } satisfies TodaysFiles;
});

/** What each of them can open once the server has started on what is there now. */
const openNow = Effect.fn("SpaceMovein.openNow")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<Member>,
) {
  const sql = yield* SqlClient.SqlClient;
  // Who opens each record's folder is worked out when the server starts (`nameOrgScopes`). In one
  // session, because until the move is committed every question would compile the Spaces again.
  yield* withReadSession(sql, orgId, liveScopes(sql).syncMemberships(orgId), true);
  const open = new Map<string, ReadonlySet<string>>();
  for (const member of members) {
    const person = AvalonPersonId.make(member.id);
    // oxlint-disable-next-line t3code/avalon-file-reads -- Files' own rule and Docs' own, asked for each person.
    const seen = yield* sql<{ id: string }>`SELECT s.file_id AS id FROM avalon_files s
        WHERE ${isPlain(sql, orgId)} AND ${fileOpen(sql, person)}
      UNION ALL SELECT r.record_id FROM avalon_docs r
        WHERE r.org_id = ${orgId} AND ${docOpen(sql, person)}`;
    open.set(member.id, new Set(seen.map((one) => one.id)));
  }
  return open;
});

const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
/** The first few by name, which is enough to find the folder by. */
const SHOWN = 3;

/**
 * Every file and doc, for every person, by the rule Files asks after the move: whoever couldn't open
 * one before can't open it now; and whoever could, can, or it is counted by its folder.
 */
export const compareFiles = Effect.fn("SpaceMovein.compareFiles")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<Member>,
  today: TodaysFiles,
) {
  const sql = yield* SqlClient.SqlClient;
  // Failing is what undoes it: the old rules, asked again after this, read who was in what.
  const now = yield* sql
    .withTransaction(
      Effect.flatMap(openNow(orgId, members), (open) =>
        Effect.fail({ _tag: "Asked" as const, open }),
      ),
    )
    .pipe(Effect.catchTags({ Asked: ({ open }) => Effect.succeed(open) }));
  const less = leftovers();
  const leaks: Array<string> = [];
  for (const member of members) {
    const before = today.open.get(member.id)!;
    const after = now.get(member.id)!;
    const short = [...before].filter((id) => !after.has(id));
    const held = yield* filesThroughRecords(
      orgId,
      { id: member.id, owner: false },
      short.filter((id) => !today.items.get(id)!.doc),
    );
    const byFolder = (ids: ReadonlyArray<string>) =>
      Map.groupBy(
        ids.map((id) => today.items.get(id)!),
        (item) => item.at,
      );
    for (const [at, lost] of byFolder(short.filter((id) => !held.has(id))))
      less.leave(
        "files_less",
        `${member.id}|${at}`,
        `${member.name}: ${files(lost.length)} in ${lost[0]!.where}`,
      );
    const gained = [...after].filter((id) => today.items.has(id) && !before.has(id));
    for (const some of byFolder(gained).values()) {
      const names = some.slice(0, SHOWN).map((item) => item.name);
      const more = some.length > SHOWN ? ` and ${some.length - SHOWN} more` : "";
      leaks.push(
        `${member.name} can't open ${files(some.length)} in ${some[0]!.where} today and would: ${names.join(", ")}${more}`,
      );
    }
  }
  return { checked: today.items.size * members.length, leaks, less: less.all() };
});
