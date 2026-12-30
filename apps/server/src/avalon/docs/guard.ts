import {
  AvalonChatError,
  type AvalonAgentId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { typedSql } from "../chat/keySent.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { hasLiveTeamSession } from "../work/teamView.ts";
import { docOpen } from "./access.ts";
import { DOC_MONEY_KINDS, docMoneyDocsOf } from "./docRules.ts";
import { recordsHeld } from "./homes.ts";

// What someone below the owner level may write to a doc, decided inside the write from stored
// rows: a doc filed under a project they may change, or their own draft's text.

export const TEAM_REFUSED = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner changes that.",
});
export const DRAFT_OWN_CHAT_ONLY = new AvalonChatError({
  reason: "not_allowed",
  message:
    "A teammate's doc is filed only at their own word in their own chat with you. Nothing was written.",
});
const HEAD_START_ONE_DOC = new AvalonChatError({
  reason: "not_allowed",
  message: "This head start makes one doc, and it is already made. Nothing was written.",
});
const noLongerTeam = new AvalonChatError({
  reason: "not_allowed",
  message: REFUSAL_WORDS.ownerOnlyWork,
});

/** What only the owner level sets on a doc in no project of theirs. */
const OWNERS_FIELDS = ["sensitive", "team", "fields", "partyId", "projectId", "source"] as const;
type Field = (typeof OWNERS_FIELDS)[number];

export type DocWrite = {
  readonly row: { readonly recordId: string; readonly key: string } | undefined;
  /** A change to the doc, not a retry of the create that made it. */
  readonly changes: boolean;
  readonly input: Readonly<
    Partial<Record<Field | "state" | "category" | "owner" | "title", unknown>>
  >;
};

const projectIdOf = (input: DocWrite["input"]) =>
  typeof input.projectId === "string" ? input.projectId : undefined;

/** Filed as the company's own, and nothing else set with it (`docs.ts` `COMPANY_HOME`). */
const isCompanyHome = (fields: unknown) =>
  Predicate.isObject(fields) &&
  Object.keys(fields).length === 1 &&
  "home" in fields &&
  fields.home === "company";

/** A teammate's write to a doc, checked inside its transaction before any other answer. */
export const docGuard = Effect.fn("AvalonDocs.guard")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  { row, changes, input }: DocWrite,
) {
  if (!(yield* hasLiveTeamSession(orgId, personId))) return yield* noLongerTeam;
  const sql = yield* SqlClient.SqlClient;
  const [seen] =
    row === undefined
      ? []
      : yield* sql<{
          holds: number;
          draft: number;
          projectId: string | null;
          marked: number;
          category: string | null;
          originKey: string;
        }>`SELECT
          (r.owner_kind = 'person' AND r.owner_id = ${personId}) AS holds,
          COALESCE(json_extract(r.fields_json, '$.draftFor') = ${personId}, 0)
            AND json_extract(r.fields_json, '$.home') IS NOT 'company' AS draft,
          CASE WHEN r.sensitive = 0 THEN r.project_id END AS "projectId",
          COALESCE(r.marked_by_person_id = ${personId}, 0) AS marked,
          r.category,
          r.origin_key AS "originKey"
        FROM avalon_docs r WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId}
          AND ${docOpen(sql, personId)}`;
  if (row !== undefined && seen === undefined)
    return yield* new AvalonChatError({ reason: "not_found", message: `No doc ${row.key}.` });
  if (
    (changes &&
      seen !== undefined &&
      (seen.category === "playbook" || seen.originKey === STORED_ID.offerings)) ||
    (row === undefined && COMPANY_DOC_KINDS.includes(input.category))
  )
    return yield* TEAM_REFUSED;
  const held = yield* recordsHeld(orgId, personId, [seen?.projectId, projectIdOf(input)]);
  const isOn = seen?.projectId != null && held.has(seen.projectId);
  // One of their project's docs becomes a playbook or policy only if they may edit it by hand.
  if (
    changes &&
    COMPANY_DOC_KINDS.includes(input.category) &&
    (!isOn || (yield* docMoneyDocsOf(orgId, [row!.recordId])).size > 0)
  )
    return yield* TEAM_REFUSED;
  const given = (field: keyof DocWrite["input"]) => input[field] !== undefined;
  // Whoever marked it "Only me", or someone who holds Files, may take the mark off again.
  const mayUnmark =
    seen !== undefined && (seen.marked === 1 || (yield* holds(orgId, personId, "files")));
  const unmarks = input.sensitive === false && mayUnmark;
  if (
    changes &&
    unmarks &&
    Object.entries(input).every(([field, value]) => field === "sensitive" || value === undefined)
  )
    return;
  if (row !== undefined && changes && seen!.holds !== 1 && !isOn) {
    // Their own draft: a new version of its text, and nothing else about it.
    if (seen!.draft === 1) {
      if (Object.values(input).some((value) => value !== undefined)) return yield* TEAM_REFUSED;
      return;
    }
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `Only whoever holds ${row.key}, or someone on its project, can change it.`,
    });
  }
  // Whoever manages Files adds what the company keeps, but not what tells its agents how to work.
  if (
    row === undefined &&
    isCompanyHome(input.fields) &&
    !COMPANY_DOC_KINDS.includes(input.category) &&
    (yield* holds(orgId, personId, "files"))
  )
    return;
  const into = projectIdOf(input);
  const intoOwn = into !== undefined && held.has(into);
  const onProject = row === undefined ? intoOwn : isOn && (!given("projectId") || intoOwn);
  if (!onProject) {
    if (
      row === undefined ||
      OWNERS_FIELDS.some((field) => given(field) && !(field === "sensitive" && unmarks))
    )
      return yield* TEAM_REFUSED;
    return;
  }
  // Making something more private is always theirs; un-marking it is the owner's.
  if (given("partyId") || given("source") || (input.sensitive === false && !unmarks))
    return yield* TEAM_REFUSED;
});

/** Kinds whose text sets how Avalon works for everyone (`playbooks.ts`): the owner level's to file. */
const COMPANY_DOC_KINDS: ReadonlyArray<unknown> = ["playbook", "policy"];
/** What a doc filed at one teammate's own ask may carry besides its text (`draftDoc`). */
const DRAFT_FIELDS: ReadonlySet<Field> = new Set(["source", "partyId", "projectId"]);

/**
 * A lead's turn writing; `headStartFor` is the holder whose doc head start it is, read from its
 * stored wake (`pulse/draftWake.ts` `docHeadStart`): its one new doc is filed for them.
 */
type HeadStartTurn = {
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
  readonly headStartFor?: AvalonPersonId | undefined;
  /** A draft filed to go up from its card (`doc_create` with draft). */
  readonly draftCard?: boolean | undefined;
};

/**
 * A turn's write in a chat others read, inside its transaction: only as each person behind it
 * could on their own screens, or a doc filed for the one teammate who asked (`draftDoc`).
 */
export const docViewGuard = Effect.fn("AvalonDocs.viewGuard")(function* (
  orgId: AvalonOrgId,
  view: {
    readonly people: ReadonlyArray<AvalonPersonId>;
    readonly askers: ReadonlyArray<AvalonPersonId>;
  },
  write: DocWrite,
  /** The agent's turn making the write, which `draftDoc` reads its ask from. */
  turn?: HeadStartTurn,
) {
  if (view.people.length === 0) return yield* noLongerTeam;
  const draft = yield* draftDoc(orgId, view, write, turn);
  if (draft === "filed") return { draftFor: view.people[0]! };
  for (const person of view.people)
    yield* docGuard(orgId, person, {
      ...write,
      changes: write.changes && view.askers.includes(person),
    }).pipe(
      Effect.mapError((error) =>
        draft === "elsewhere" && error === TEAM_REFUSED ? DRAFT_OWN_CHAT_ONLY : error,
      ),
    );
});

/**
 * A doc filed at the one teammate's ask behind the turn, marked theirs (`draftFor`), so they see
 * it and their turns may revise its text (`docGuard`): no label, sharing, money or company home,
 * under records they can open.
 */
const draftDoc = Effect.fn("AvalonDocs.draftDoc")(function* (
  orgId: AvalonOrgId,
  view: {
    readonly people: ReadonlyArray<AvalonPersonId>;
    readonly askers: ReadonlyArray<AvalonPersonId>;
  },
  { row, changes, input }: DocWrite,
  turn: HeadStartTurn | undefined,
) {
  const [person] = view.people;
  // A priced draft to send up from its card, or its repeat, keeps its kind's label.
  const priced =
    turn?.draftCard === true &&
    input.sensitive === true &&
    DOC_MONEY_KINDS.some((kind) => kind === input.category);
  if (
    person === undefined ||
    view.people.length !== 1 ||
    view.askers.length !== 1 ||
    view.askers[0] !== person ||
    changes ||
    COMPANY_DOC_KINDS.includes(input.category) ||
    OWNERS_FIELDS.some(
      (field) =>
        input[field] !== undefined &&
        !DRAFT_FIELDS.has(field) &&
        !(field === "sensitive" && priced),
    )
  )
    return undefined;
  if (row === undefined && (turn === undefined || !(yield* ownDirectAsk(orgId, person, turn)))) {
    if (turn?.headStartFor !== person) return "elsewhere" as const;
    if (yield* docMadeIn(orgId, turn)) return yield* HEAD_START_ONE_DOC;
  }
  if (!(yield* hasLiveTeamSession(orgId, person))) return yield* noLongerTeam;
  const sql = yield* SqlClient.SqlClient;
  if (row !== undefined) {
    const seen = yield* sql`SELECT 1 FROM avalon_docs r WHERE r.org_id = ${orgId}
      AND r.record_id = ${row.recordId} AND ${docOpen(sql, person)}`;
    return seen.length > 0 ? ("filed" as const) : undefined;
  }
  for (const home of [input.partyId, input.projectId])
    if (typeof home === "string" && !(yield* recordsHeld(orgId, person, [home])).has(home))
      return undefined;
  return "filed" as const;
});

/** Whether this turn already filed a doc of its own (`leadDocs` origin keys name the turn). */
const docMadeIn = Effect.fn("AvalonDocs.madeIn")(function* (
  orgId: AvalonOrgId,
  turn: HeadStartTurn,
) {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* sql`SELECT 1 FROM avalon_docs WHERE org_id = ${orgId}
      AND origin_key LIKE 'doc:%'
      AND instr(origin_key, ${`:${turn.agentId}:${turn.wakeupId}:`}) > 0 LIMIT 1`;
  return made.length > 0;
});

/**
 * The turn answers this person's own message in their own direct chat with the agent, and nothing
 * in it was carried from another chat, person or agent.
 */
const ownDirectAsk = Effect.fn("AvalonDocs.ownDirectAsk")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  turn: { readonly agentId: AvalonAgentId; readonly wakeupId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const asks = yield* sql<{ own: number | null }>`SELECT (e.tag = 'chat.message'
        AND ${sql.literal(typedSql("m"))} AND m.author_person_id = ${personId}
        AND json_extract(e.json, '$.origin') IS NULL AND c.kind = 'direct'
        AND c.archived_at IS NULL AND c.direct_key = ${directKey(personId, turn.agentId)}) AS own
    FROM avalon_events e
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    LEFT JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    WHERE e.org_id = ${orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag IN ('chat.message', 'record.changed')
    ORDER BY e.event_id`;
  return asks.length > 0 && asks.every((ask) => ask.own === 1);
});
