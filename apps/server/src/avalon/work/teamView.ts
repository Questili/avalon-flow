import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { figuresIn, sumIn, withoutOwnFigures } from "./figuresInText.ts";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { spacedName } from "./nameMatch.ts";
import { hiddenInText } from "../spaceEngine/service/chatRefs.ts";
import { docSensitiveNow as avalonDocSensitiveNow } from "../docs/docRules.ts";
import { docOpen as avalonDocOpen, docViewSees as avalonDocViewSees } from "../docs/access.ts";
import { approvedDocOrigin } from "../questions/approval.ts";

// SQLite 3.54 can replan on a bare comparison or LIMIT parameter. Unary + keeps the value bound
// and unchanged, without letting the planner specialize on it.
export const stableBinding = (sql: SqlClient.SqlClient, value: string | number) => sql`(+${value})`;

/** Every picture's doc (`avalon_picture`) has an origin key that starts with this. */
export const PICTURE_DOC_ORIGIN = "picture:";

/** Doc kinds that carry prices: labelled when made (`Docs.create`). */
export const MONEY_DOC_KINDS: ReadonlyArray<string> = ["quote", "proposal"];

/**
 * The places this person has beyond Tasks: their own switches, nothing else. Leading a project
 * opens no place. Removed, they have none.
 */
export const placesOf = Effect.fn("AvalonTeamView.placesOf")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ clients: number; money: number; docs: number }>`SELECT
      sees_clients AS clients, sees_money AS money, sees_docs AS docs
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return { clients: row?.clients === 1, money: row?.money === 1, docs: row?.docs === 1 };
});

/**
 * Who a read is for. Every read model a person reaches takes one (`t3code/avalon-viewer-scoped-reads`):
 * `people` reads what every one of them sees, `ownerLevel` everything.
 */
export type AvalonViewer =
  | { readonly _tag: "ownerLevel"; readonly keyed?: true }
  | {
      readonly _tag: "people";
      readonly people: ReadonlyArray<AvalonPersonId>;
      readonly keyed?: true;
    };

/** The unscoped read: the owner, a co-owner, or Avalon's own work for them. */
export const AVALON_OWNER_LEVEL: AvalonViewer = { _tag: "ownerLevel" };

export const viewerOfPeople = (people: ReadonlyArray<AvalonPersonId>): AvalonViewer => ({
  _tag: "people",
  people,
});

/**
 * The same viewer read through a coding agent's key: every read scoped by it also leaves out what
 * a key never carries (`keyWithheld`), before any match, sort, count or limit.
 */
export const keyedViewer = (viewer: AvalonViewer): AvalonViewer => ({ ...viewer, keyed: true });

export const hasLiveTeamSession = Effect.fn("AvalonTeamView.hasLiveTeamSession")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const member = yield* sql`SELECT 1 FROM avalon_session_bindings b
    JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
    WHERE b.org_id = ${orgId} AND b.person_id = ${personId} AND b.revoked_at IS NULL LIMIT 1`;
  return member.length > 0;
});

/**
 * Moves each person's own change number on by one, in the caller's transaction, and returns the
 * new numbers. A teammate's number counts only changes to tasks they could see before or after.
 */
export const bumpTeamSeqs = Effect.fn("AvalonTeamView.bump")(function* (
  orgId: AvalonOrgId,
  personIds: ReadonlyArray<string>,
) {
  if (personIds.length === 0) return new Map<string, number>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string; seq: number }>`
    INSERT INTO avalon_team_seqs (org_id, person_id, seq)
    SELECT p.org_id, p.person_id, 1 FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.person_id IN ${sql.in([...new Set(personIds)])}
    ON CONFLICT (org_id, person_id) DO UPDATE SET seq = seq + 1
    RETURNING person_id AS "personId", seq`;
  return new Map(rows.map((row) => [row.personId, row.seq]));
});

/**
 * This teammate's own change number: it moves only when a task they could see changes, so it
 * says nothing of anything else. The owner's number is the org's (`latestSeq`).
 */
export const teamSeq = Effect.fn("AvalonTeamView.seq")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_team_seqs
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  return row?.seq ?? 0;
});

const DOC_KEY = /\bD-\d{1,6}\b/g;

/**
 * Why `text` can't go to this person, or undefined: no amount, money document number, private
 * field, or key, name or title of a record or doc they don't see. `askedBy`'s words meet only what
 * they all read. `own`: their own words, whose figures and phrases are no secret from them.
 */
export const unreadableBy = Effect.fn("AvalonTeamView.unreadableBy")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  text: string,
  askedBy?: AvalonPersonId | ReadonlyArray<AvalonPersonId>,
  own?: string,
) {
  const listed =
    askedBy === undefined ? undefined : typeof askedBy === "string" ? [askedBy] : askedBy;
  // No asker below the owner level reads as the owner level's ask: every hidden record counts.
  const askers = listed?.length === 0 ? undefined : listed;
  // Keys, titles and private fields are matched as written: an exempt figure never hides one.
  const sums = own === undefined ? text : withoutOwnFigures(text, own);
  const written = sumIn(sums);
  // The agent is told which words read as a sum, so it can send the rest or ask the owner.
  if (written !== undefined)
    return `“${written.trim()}” reads as an amount of money, which they may not see`;
  const inSpaces = yield* hiddenInText(orgId, personId, text, {
    figures: figuresIn(sums),
    ...(own === undefined ? {} : { own }),
    ...(askers === undefined ? {} : { askedBy: askers }),
  });
  if (inSpaces !== undefined) return inSpaces;
  const sql = yield* SqlClient.SqlClient;
  const known = askers === undefined ? sql`1 = 1` : avalonDocViewSees(sql, askers);
  const keys = [...new Set(text.match(DOC_KEY) ?? [])];
  if (keys.length > 0) {
    const [doc] = yield* sql<{ key: string }>`SELECT r.key FROM avalon_docs r
      WHERE r.org_id = ${orgId} AND r.key IN ${sql.in(keys)} AND NOT ${avalonDocOpen(sql, personId)}
        AND ${known} ORDER BY 1 LIMIT 1`;
    if (doc !== undefined) return `${doc.key} is something they can't see`;
  }
  // A doc Avalon wrote from their own approved send-up is one they asked for and were told of.
  const hidden = yield* sql<{ title: string }>`SELECT r.title FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND ${avalonDocSensitiveNow(sql)} AND NOT ${avalonDocOpen(sql, personId)}
      AND length(r.title) >= 6 AND ${known}
      AND NOT EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = r.org_id
        AND q.for_person_id = ${personId}
        AND r.origin_key = ${approvedDocOrigin("")} || q.question_id)
    LIMIT 2000`;
  const folded = spacedName(text);
  return hidden.some(({ title }) => folded.includes(spacedName(title)))
    ? "it names a private doc they can't see"
    : undefined;
});
