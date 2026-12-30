import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { sentMail } from "../connections/Sending.ts";
import { docSeenBy } from "../docs/access.ts";
import { standingTitle } from "./OutsideContent.ts";
import { recentChangesFor, type RecentChange } from "../spaceEngine/history/recent.ts";
import {
  canPersonSeeRecord,
  isRecordDone,
  recordTitle,
  resolveRecordForViewer,
  systemWho,
} from "../spaceEngine/service/chatRefs.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { oneLine } from "../text.ts";
import type { AvalonViewer } from "../work/teamView.ts";
import { leadNamer, toolNameOfText } from "../work/toolNames.ts";

/**
 * What happened in the company between `from` and `until` (its own day), for the evening summary:
 * one short line per thing, by its id, whoever did it and whatever an earlier pass told.
 */
export interface DayRecord {
  readonly finished: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
  readonly made: ReadonlyArray<string>;
  readonly mail: ReadonlyArray<string>;
}

const LIST_CAP = 10;
const EXCERPT = 100;
/** A day busier than this says so on its last line. */
const READ = 500;

const excerpt = (text: string) => {
  const flat = oneLine(text);
  const chars = Array.from(flat);
  return chars.length <= EXCERPT ? flat : `${chars.slice(0, EXCERPT - 1).join("")}…`;
};
/** The first `LIST_CAP` lines, the last replaced by how many more there were. */
const capped = (lines: ReadonlyArray<string>) =>
  lines.length <= LIST_CAP
    ? lines
    : [...lines.slice(0, LIST_CAP - 1), `and ${lines.length - LIST_CAP + 1} more`];

export const dayRecordEmpty = (day: DayRecord) =>
  day.finished.length +
    day.changed.length +
    day.notes.length +
    day.made.length +
    day.mail.length ===
  0;

/** What the evening facts say of a day with nothing in the company's records. */
export const QUIET_DAY =
  "Nothing was finished, changed, noted, made or mailed in Avalon Flow's records today.";

/** The day as the evening facts carry it: its lists that have lines, or `QUIET_DAY`. */
export const shownDay = (day: DayRecord) =>
  dayRecordEmpty(day)
    ? QUIET_DAY
    : Object.fromEntries(Object.entries(day).filter(([, lines]) => lines.length > 0));

const whoDid = ({ entry }: RecentChange) => {
  const name = entry.who?.name ?? "Avalon Flow";
  return entry.via?.kind === "coding_agent" ? `${name} (through a coding agent)` : name;
};

export const dayRecord = Effect.fn("AvalonDayRecord.read")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly from: number;
  readonly until: number;
  readonly viewer: AvalonViewer;
  /** The lead the day is read to. */
  readonly agentId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, from, until, viewer } = input;
  const name = yield* leadNamer(orgId, input.agentId);
  const nameOf = (kind: string, id: string | null) =>
    id === null || (kind !== "person" && kind !== "agent")
      ? "Avalon Flow"
      : toolNameOfText(`${kind}:${id}`, name);
  const finished: Array<string> = [];
  const changed: Array<string> = [];
  const notes: Array<string> = [];
  const made: Array<string> = [];

  const day = yield* recentChangesFor(viewer, { orgId, from, until, limit: READ });
  const byRecord = Map.groupBy(day.items.toReversed(), (one) => one.entry.record.id);
  for (const [id, rows] of byRecord) {
    const { record } = rows.at(-1)!.entry;
    const outside = rows.some((one) => one.outside);
    const named = `${id} ${standingTitle(record.title, outside)}`;
    const added = rows.find((one) => one.entry.op === "add");
    if (added !== undefined) made.push(`${named} (${record.one}), by ${whoDid(added)}`);
    const later = rows.filter((one) => one.entry.op !== "add");
    const moved = later.findLast((one) => one.entry.op === "move");
    if (moved !== undefined && (yield* isRecordDone(orgId, id)))
      finished.push(`${named} (${record.one}): marked done by ${whoDid(moved)}`);
    // Each field once, from where it stood before the day's first change to where the last left it.
    const fields = new Map<
      string,
      { from: string | null; to: string | null; who: string; long: boolean }
    >();
    for (const one of later)
      for (const field of one.entry.changes)
        fields.set(field.label, {
          from: fields.has(field.label) ? fields.get(field.label)!.from : field.from,
          to: field.to,
          who: whoDid(one),
          long: field.long === true || outside,
        });
    const moves = [...fields].flatMap(([label, one]) =>
      one.from === one.to
        ? []
        : [
            one.long
              ? `${label} edited by ${one.who}`
              : `${label} ${one.to === null ? "taken off" : `now ${excerpt(one.to)}`} by ${one.who}`,
          ],
    );
    if (later.some((one) => one.entry.op === "reverse")) moves.push("reversed");
    if (moves.length > 0) changed.push(`${named}: ${moves.join(", ")}`);
  }
  if (day.more) changed.push(`only the day's last ${READ} changes were read`);

  const docs = yield* sql<{
    key: string;
    title: string;
    made: number;
    suggested: number;
    actorKind: string;
    actorId: string | null;
  }>`SELECT r.key, r.title, MAX(c.kind = 'created') AS made, r.confirmed = 0 AS suggested,
      c.actor_kind AS "actorKind", c.actor_id AS "actorId"
    FROM avalon_doc_changes c JOIN avalon_docs r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.at >= ${from} AND c.at < ${until} AND c.kind <> 'linked'
      AND ${docSeenBy(sql, viewer)}
    GROUP BY r.record_id, c.actor_kind, c.actor_id ORDER BY MIN(c.seq)`;
  for (const doc of docs) {
    const by = nameOf(doc.actorKind, doc.actorId);
    if (doc.made === 1)
      made.push(
        `${doc.key} ${doc.title} (doc${doc.suggested === 1 ? ", suggested, not kept yet" : ""}), by ${by}`,
      );
    else changed.push(`${doc.key} ${doc.title}: edited by ${by}`);
  }

  yield* ensureNotesSchema();
  const written = yield* sql<{
    recordId: string;
    doc: string | null;
    title: string | null;
    authorKind: string;
    authorId: string;
    codingAgent: number;
    body: string;
  }>`SELECT * FROM (
      SELECT n.record_id AS "recordId", NULL AS doc, NULL AS title, n.author_kind AS "authorKind",
        n.author_id AS "authorId", n.coding_agent_key IS NOT NULL AS "codingAgent", n.body, n.created_at AS at
      FROM avalon_engine_record_notes n WHERE n.org_id = ${orgId} AND n.removed_at IS NULL
        AND n.created_at >= ${from} AND n.created_at < ${until}
      UNION ALL
      SELECT n.record_id, r.key, r.title, n.author_kind, n.author_id,
        n.coding_agent_key IS NOT NULL, n.body, n.created_at
      FROM avalon_doc_comments n JOIN avalon_docs r ON r.org_id = n.org_id AND r.record_id = n.record_id
      WHERE n.org_id = ${orgId} AND n.removed_at IS NULL
        AND n.created_at >= ${from} AND n.created_at < ${until} AND ${docSeenBy(sql, viewer)}
    ) ORDER BY at`;
  const readers = viewer._tag === "ownerLevel" ? [] : viewer.people;
  for (const note of written) {
    const by = `${nameOf(note.authorKind, note.authorId)}${note.codingAgent === 1 ? " (coding agent)" : ""}`;
    let subject = `${note.doc} ${note.title}`;
    if (note.doc === null) {
      const open = yield* Effect.forEach(readers, (person) =>
        canPersonSeeRecord(orgId, person, note.recordId),
      );
      const record = open.includes(false)
        ? undefined
        : yield* resolveRecordForViewer(orgId, systemWho(), note.recordId);
      if (record === undefined) continue;
      subject = `${record.id} ${recordTitle(record.cKind, record.row)}`;
    }
    notes.push(`${subject}: note by ${by}: "${excerpt(note.body)}"`);
  }

  // Mail is the owner's: a narrower reader sees none of it here.
  const mail: Array<string> = [];
  if (viewer._tag === "ownerLevel")
    for (const sent of (yield* sentMail({ orgId, limit: 50 })).toReversed()) {
      const at = Date.parse(sent.at);
      if (at < from || at >= until) continue;
      mail.push(
        `sent to ${sent.to.join(", ")}: "${excerpt(sent.subject)}"${sent.confirmedBy === null ? "" : `, confirmed by ${sent.confirmedBy}`}`,
      );
    }

  return {
    finished: capped(finished),
    changed: capped(changed),
    notes: capped(notes),
    made: capped(made),
    mail: capped(mail),
  } satisfies DayRecord;
});
