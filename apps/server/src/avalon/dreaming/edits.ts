import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isKeyRequest } from "../chat/keySent.ts";
import { confirmedOf, PreparedJson } from "../connections/Sending.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { cutAt } from "../work/draftOpening.ts";
import { docFileGone, docSensitiveNow } from "../docs/docRules.ts";
import { keptToOwners } from "../docs/homes.ts";

/** Each side of an edit is given whole up to this; a longer one is cut and says so. */
const EDIT_SIDE_MAX = 6_000;

export type DraftEdit = {
  readonly ref: string;
  readonly saidBy: string;
  readonly at: number;
  readonly about: string;
  readonly before: string;
  readonly after: string;
  readonly sensitive: boolean;
};

const decodePrepared = Schema.decodeUnknownOption(PreparedJson);
const mailText = (mail: { readonly subject: string; readonly body: string }) =>
  `Subject: ${mail.subject}\n\n${mail.body}`;

/** One side as the material holds it: whole, or cut where no character splits, with its length. */
export const editSide = (text: string) =>
  text.length <= EDIT_SIDE_MAX
    ? { text }
    : { text: text.slice(0, cutAt(text, EDIT_SIDE_MAX)), length: text.length };

/** The most runs one edit lists; each side of a run is cut at `CHANGED_PART_MAX`. */
const CHANGED_PER_EDIT = 12;
const CHANGED_PART_MAX = 400;
/** A longer middle is not compared, so no part of it counts as typed. */
const COMPARED_MAX = 4_000_000;
// Pinned, so which words an edit lists does not depend on the server's locale.
const words = new Intl.Segmenter("en", { granularity: "word" });
const wordsOf = (text: string) =>
  [...words.segment(text)].flatMap(({ segment, index, isWordLike }) =>
    segment.trim() === ""
      ? []
      : [{ word: segment, start: index, end: index + segment.length, wordLike: isWordLike }],
  );
/** A run this long that the draft already holds word for word was moved or copied, not typed. */
const MOVED_MIN_WORDS = 3;
const SEP = "\u0000";
const capped = (text: string) => text.slice(0, cutAt(text, CHANGED_PART_MAX));

/**
 * The runs of words in `after` that are not in `before`, in order, each with the words it
 * replaced (`was` empty for an insert). Word by word, punctuation its own word, spacing ignored;
 * a cut alone leaves no run, nor does a run of three or more words found as it is in `before`.
 */
export const changedParts = (before: string, after: string) => {
  const was = wordsOf(before);
  const now = wordsOf(after);
  let head = 0;
  while (head < was.length && head < now.length && was[head]!.word === now[head]!.word) head++;
  let tail = 0;
  while (
    tail < was.length - head &&
    tail < now.length - head &&
    was[was.length - 1 - tail]!.word === now[now.length - 1 - tail]!.word
  )
    tail++;
  const a = was.slice(head, was.length - tail);
  const b = now.slice(head, now.length - tail);
  if (b.length === 0 || a.length * b.length > COMPARED_MAX) return [];
  // The longest common run of words from (i, j) to the end, as `lcs[i * width + j]`.
  const width = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * width + j] =
        a[i]!.word === b[j]!.word
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
  const drafted = `${SEP}${was.map((one) => one.word).join(SEP)}${SEP}`;
  const moved = (from: number, to: number) => {
    const run = b.slice(from, to);
    return (
      run.filter((one) => one.wordLike === true).length >= MOVED_MIN_WORDS &&
      drafted.includes(`${SEP}${run.map((one) => one.word).join(SEP)}${SEP}`)
    );
  };
  const span = (text: string, list: typeof a, from: number, to: number) =>
    from < to ? capped(text.slice(list[from]!.start, list[to - 1]!.end)) : "";
  const parts: Array<{ readonly was: string; readonly now: string }> = [];
  let i = 0;
  let j = 0;
  while (j < b.length && parts.length < CHANGED_PER_EDIT) {
    if (i < a.length && a[i]!.word === b[j]!.word) {
      i++;
      j++;
      continue;
    }
    const fromI = i;
    const fromJ = j;
    while (
      (i < a.length || j < b.length) &&
      !(i < a.length && j < b.length && a[i]!.word === b[j]!.word)
    )
      if (j < b.length && (i === a.length || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!))
        j++;
      else i++;
    if (j > fromJ && !moved(fromJ, j))
      parts.push({ was: span(before, a, fromI, i), now: span(after, b, fromJ, j) });
  }
  return parts;
};

/**
 * What an owner-level person changed in an agent's draft, with its last change in `(from, until]`:
 * a doc version by them right after an agent's (their later versions with nobody's between count
 * as one), and a mail whose words they changed on its send card before Confirm. Left out: a
 * teammate's change, and anything from a turn that read someone's own mailbox or sent from one.
 */
export const draftEdits = Effect.fn("DreamMaterial.draftEdits")(function* (
  orgId: AvalonOrgId,
  from: number,
  until: number,
  // Each doc's last version at `from` and `until`, as JSON: a version's stamp is the wall clock's.
  // A send card has no such order (`avalon_connection_asks` is keyed by text): it stays on time.
  versions: { readonly from: string | null; readonly until: string | null } = {
    from: null,
    until: null,
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const upTo = (alias: string) =>
    versions.until === null
      ? sql`${sql.literal(alias)}.created_at <= ${until}`
      : sql`${sql.literal(alias)}.version <= COALESCE(until_versions.value, 0)`;
  const after =
    versions.from === null
      ? sql`pv.created_at > ${from}`
      : sql`pv.version > COALESCE(from_versions.value, 0)`;
  const rows = yield* sql<{
    recordId: string;
    key: string;
    title: string;
    version: number;
    actorKind: string;
    actorId: string | null;
    bodyKind: string;
    createdAt: number;
    handle: string | null;
    level: number;
    private: number;
    originKey: string;
    restoredFrom: number | null;
    fromVersion: number;
  }>`WITH from_versions AS MATERIALIZED (SELECT key, value FROM json_each(${versions.from ?? "{}"})),
      until_versions AS MATERIALIZED (SELECT key, value FROM json_each(${versions.until ?? "{}"}))
    SELECT v.record_id AS "recordId", r.key, r.title, v.version, v.actor_kind AS "actorKind",
      v.actor_id AS "actorId", v.body_kind AS "bodyKind", v.created_at AS "createdAt", p.handle,
      v.origin_key AS "originKey", v.restored_from AS "restoredFrom",
      ${sql.literal(ownerLevelSql("v.org_id", "v.actor_id"))} AS level,
      ${docSensitiveNow(sql)} AS private, COALESCE(from_versions.value, 0) AS "fromVersion"
    FROM avalon_doc_versions v
    JOIN avalon_docs r ON r.org_id = v.org_id AND r.record_id = v.record_id
      AND NOT ${docFileGone(sql)}
    LEFT JOIN avalon_people p ON p.org_id = v.org_id AND p.person_id = v.actor_id
      AND v.actor_kind = 'person'
    LEFT JOIN from_versions ON from_versions.key = v.record_id
    LEFT JOIN until_versions ON until_versions.key = v.record_id
    WHERE v.org_id = ${orgId} AND ${upTo("v")}
      AND EXISTS (SELECT 1 FROM avalon_doc_versions pv WHERE pv.org_id = v.org_id
        AND pv.record_id = v.record_id AND pv.actor_kind = 'person'
        AND ${after} AND ${upTo("pv")})
      AND NOT EXISTS (SELECT 1 FROM avalon_doc_versions av JOIN avalon_private_turns pt
        ON pt.org_id = av.org_id AND pt.wakeup_id = av.wakeup_id
        WHERE av.org_id = v.org_id AND av.record_id = v.record_id AND av.actor_kind = 'agent')
    ORDER BY v.record_id, v.version`;
  type Row = (typeof rows)[number];
  const pairs: Array<{ draft: Row; last: Row }> = [];
  let draft: Row | undefined;
  let last: Row | undefined;
  const isNew = (row: Row) =>
    versions.from === null ? row.createdAt > from : row.version > row.fromVersion;
  const close = () => {
    if (draft !== undefined && last !== undefined && isNew(last)) pairs.push({ draft, last });
    draft = last = undefined;
  };
  for (const [index, row] of rows.entries()) {
    if (index > 0 && rows[index - 1]!.recordId !== row.recordId) close();
    const person = row.actorKind === "person" && row.bodyKind === "markdown";
    // Words a coding agent wrote through the person's key, or a Restore brought back, are not
    // theirs, nor is anything compared against them: the run ends with no edit, and only an
    // agent's next draft starts one.
    if (person && row.level === 1 && (row.restoredFrom !== null || isKeyRequest(row.originKey))) {
      draft = last = undefined;
      continue;
    }
    if (person && last !== undefined && last.actorId === row.actorId) last = row;
    else if (person && last === undefined && draft !== undefined && row.level === 1) last = row;
    else {
      close();
      if (row.actorKind === "agent" && row.bodyKind === "markdown") draft = row;
    }
  }
  close();
  const bodies = new Map<string, string>();
  if (pairs.length > 0)
    for (const row of yield* sql<{ recordId: string; version: number; body: string }>`SELECT
        record_id AS "recordId", version, body FROM avalon_doc_versions
      WHERE org_id = ${orgId} AND ${sql.or(
        pairs.map(
          (pair) =>
            sql`(record_id = ${pair.draft.recordId} AND version IN (${pair.draft.version}, ${pair.last.version}))`,
        ),
      )}
      ORDER BY record_id, version`)
      bodies.set(`${row.recordId}:${row.version}`, row.body);
  const edits: Array<DraftEdit> = [];
  for (const { draft, last } of pairs) {
    const before = bodies.get(`${draft.recordId}:${draft.version}`) ?? "";
    const after = bodies.get(`${last.recordId}:${last.version}`) ?? "";
    if (before === after) continue;
    edits.push({
      ref: `${STORED_ID.prefix}doc:${draft.recordId}:version:${draft.version}..${last.version}`,
      saidBy: last.handle ?? "external",
      at: last.createdAt,
      about: `${draft.key} ${draft.title}`,
      before,
      after,
      sensitive: draft.private === 1,
    });
  }
  // A send card keeps the agent's draft and, beside it, the words a person's Confirm took.
  const mails = yield* sql<{
    askId: string;
    payload: string;
    decidedAt: number;
    handle: string;
    about: string | null;
  }>`SELECT k.ask_id AS "askId", k.payload_json AS payload, k.decided_at AS "decidedAt",
      p.handle, k.entry_record_id AS about
    FROM avalon_connection_asks k
    JOIN avalon_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
    JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.decided_by
    WHERE k.org_id = ${orgId} AND k.decided_at > ${from} AND k.decided_at <= ${until}
      AND json_extract(k.payload_json, '$.confirmed') IS NOT NULL AND c.person_id IS NULL
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
      AND NOT EXISTS (SELECT 1 FROM avalon_private_turns pt
        WHERE pt.org_id = k.org_id AND pt.wakeup_id = k.wakeup_id)
    ORDER BY k.decided_at, k.ask_id`;
  const kept = yield* keptToOwners(
    orgId,
    mails.map((mail) => mail.about),
  );
  for (const mail of mails) {
    const drafted = Option.getOrUndefined(decodePrepared(mail.payload));
    if (drafted?._tag !== "email") continue;
    const sent = confirmedOf(drafted, mail.payload);
    if (sent._tag !== "email") continue;
    const before = mailText(drafted);
    const after = mailText(sent);
    if (before === after) continue;
    edits.push({
      ref: `${STORED_ID.prefix}send:${mail.askId}`,
      saidBy: mail.handle,
      at: mail.decidedAt,
      about: `Mail to ${sent.to.join(", ")}`,
      before,
      after,
      sensitive: mail.about !== null && kept.has(mail.about),
    });
  }
  const newest = edits.toSorted((a, b) => b.at - a.at || (a.ref < b.ref ? -1 : 1));
  return newest.map((edit) => ({
    ...edit,
    at: DateTime.formatIso(DateTime.makeUnsafe(edit.at)),
  }));
});
