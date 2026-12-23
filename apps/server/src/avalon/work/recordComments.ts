import { sha256Hex } from "../shortHash.ts";
import {
  AVALON_CODING_AGENT_UNNAMED,
  AvalonAgentId,
  AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonProjectNote,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonRecordDetail,
  type AvalonRecordWaiting,
  AvalonWidgetId,
  type AvalonWorkMoveCard,
  type AvalonRecordChange,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { cutLine } from "../text.ts";
import { CODING_AGENT_NAME, markedKey } from "./keyCall.ts";
import { proposalWaits } from "../connections/ConnectionRows.ts";
import { PreparedJson, shownMail } from "../connections/Sending.ts";
import { readableChoiceWidgetIds } from "../chat/privateCards.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import {
  clearLabelledItemReads,
  isDirectPersonHandEdit,
  markedHostSurvives,
  labelledReadByAgent,
  outsideStamp,
  renderSource,
  stampedTextSurvives,
  turnAllTypedByPerson,
} from "../lead/OutsideContent.ts";
import { personSeesRecord } from "./recordSight.ts";
import { iso } from "../dayText.ts";

type CommentRow = {
  readonly commentId: string;
  readonly recordId: string;
  readonly seq: number;
  readonly authorKind: "person" | "agent";
  readonly authorId: string;
  readonly askedBy: string | null;
  readonly body: string;
  readonly filesJson: string;
  readonly requestHash: string;
  readonly createdAt: number;
  readonly removedAt: number | null;
  readonly removedByKind: "person" | "agent" | null;
  readonly removedById: string | null;
  readonly codingAgent: string | null;
  readonly outsideSource: string | null;
};
// Read unaliased, and in RETURNING: the key's name is looked up by the table's own name.
const COLUMNS = `comment_id AS "commentId", record_id AS "recordId", seq,
  author_kind AS "authorKind", author_id AS "authorId", asked_by_person_id AS "askedBy", body,
  files_json AS "filesJson", request_hash AS "requestHash", created_at AS "createdAt",
  removed_at AS "removedAt", removed_by_kind AS "removedByKind", removed_by_id AS "removedById",
  ${CODING_AGENT_NAME("avalon_record_comments")} AS "codingAgent", outside_source AS "outsideSource"`;

const decodePrepared = Schema.decodeUnknownOption(PreparedJson);
const hash = (parts: ReadonlyArray<string>) => sha256Hex(parts.join("\n"));
const principalOf = (kind: "person" | "agent", id: string): AvalonWorkPrincipal =>
  kind === "agent"
    ? { _tag: "agent", agentId: AvalonAgentId.make(id) }
    : { _tag: "person", personId: AvalonPersonId.make(id) };

/** What a retry must repeat exactly: the words, and the files as they were asked for. */
export const requestHashOf = (body: string, files: ReadonlyArray<AvalonAttachment>) =>
  hash([body, ...files.map((file) => `${file.id}:${file.name}`)]);

/** The viewer a sheet is drawn for: owner-level unless `teammate`. */
type SheetViewer = {
  readonly person: { readonly personId: AvalonPersonId };
  readonly teammate: boolean;
};

/** A coding-agent key's name is its own person's and the owner level's; others read a generic one. */
export const keyNamedFor = <A extends Pick<AvalonRecordChange, "by" | "codingAgent">>(
  viewer: SheetViewer,
  row: A,
): A =>
  row.codingAgent === undefined ||
  !viewer.teammate ||
  (row.by._tag === "person" && row.by.personId === viewer.person.personId)
    ? row
    : { ...row, codingAgent: AVALON_CODING_AGENT_UNNAMED };

const decodeChoice = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonChoiceCardState));
/** About-text names keys between spaces, as `instr(' ' || about || ' ', ' KEY ')` reads it. */
const aboutKeys = (about: string) => new Set(about.split(/\s+/).filter((word) => word !== ""));
// A project's note for every task is a comment on the project whose id starts so.
const NOTE_ID = "pnote_";

export const standingProjectNote = Effect.fn("AvalonRecordComments.standingProjectNote")(function* (
  orgId: AvalonOrgId,
  projectId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<CommentRow>`SELECT ${sql.literal(COLUMNS)} FROM avalon_record_comments
    WHERE org_id = ${orgId} AND record_id = ${projectId} AND removed_at IS NULL
      AND substr(comment_id, 1, ${NOTE_ID.length}) = ${NOTE_ID}
    ORDER BY seq DESC LIMIT 1`;
  return row;
});

/**
 * What the note's mark came from: the words of each note written through a turn or key since it
 * was last unmarked, newest first; the standing note when none is found.
 */
const markedNoteTexts = Effect.fnUntraced(function* (orgId: AvalonOrgId, projectId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string; marked: number; byPerson: number }>`SELECT body,
      outside_source IS NOT NULL AS marked,
      (author_kind = 'person' AND coding_agent_key IS NULL) AS "byPerson"
    FROM avalon_record_comments
    WHERE org_id = ${orgId} AND record_id = ${projectId}
      AND substr(comment_id, 1, ${NOTE_ID.length}) = ${NOTE_ID}
    ORDER BY seq DESC`;
  const texts: Array<string> = [];
  for (const row of rows) {
    if (row.marked !== 1) break;
    if (row.byPerson !== 1) texts.push(row.body);
  }
  return texts.length > 0 ? texts : rows.slice(0, 1).map((row) => row.body);
});

export const projectNoteRevision = Effect.fn("AvalonRecordComments.projectNoteRevision")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{ id: string; standing: number }>`SELECT c.comment_id AS id,
      c.removed_at IS NULL AS standing
    FROM avalon_records r JOIN avalon_record_comments c
      ON c.org_id = r.org_id AND c.record_id = r.record_id
    WHERE r.org_id = ${orgId} AND r.key = ${key} AND r.register_id = 'projects'
      AND substr(c.comment_id, 1, ${NOTE_ID.length}) = ${NOTE_ID}
    ORDER BY standing DESC, c.seq DESC LIMIT 1`;
  return {
    noteId: last?.standing === 1 ? last.id : null,
    ...(last?.standing === 0 ? { clearedAfter: last.id } : {}),
  };
});

/** The note a project leaves on every task: its newest standing note comment, if any. */
export const projectNoteOf = Effect.fn("AvalonRecordComments.projectNote")(function* (
  orgId: AvalonOrgId,
  projectId: string,
  viewer?: { readonly detailed: boolean; readonly reader?: string | undefined },
) {
  const sql = yield* SqlClient.SqlClient;
  const row = yield* standingProjectNote(orgId, projectId);
  if (row === undefined) return undefined;
  const [project] = yield* sql<{ key: string; title: string }>`SELECT key, title FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${projectId} AND register_id = 'projects'`;
  if (project === undefined) return undefined;
  const afterReading =
    row.outsideSource === null
      ? undefined
      : renderSource(row.outsideSource, viewer?.detailed ?? false, viewer?.reader);
  const note: AvalonProjectNote = {
    body: row.body,
    at: iso(row.createdAt),
    by: principalOf(row.authorKind, row.authorId),
    ...(row.codingAgent === null ? {} : { codingAgent: row.codingAgent }),
    project: {
      recordId: AvalonRecordId.make(projectId),
      key: AvalonRecordKey.make(project.key),
      title: project.title,
    },
    ...(afterReading === undefined ? {} : { afterReading }),
  };
  return note;
});

/**
 * Sets a project's note in the caller's transaction: the standing one is taken back and these
 * words, unless empty, become the note. An identical retry changes nothing; a different one fails.
 */
export const writeProjectNote = Effect.fn("AvalonRecordComments.writeProjectNote")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly projectId: string;
    readonly by:
      | { readonly _tag: "person"; readonly personId: AvalonPersonId }
      | { readonly _tag: "agent"; readonly agentId: AvalonAgentId };
    readonly requestId: string;
    readonly body: string;
    readonly now: number;
    readonly wakeupId?: string;
    readonly outsideSource?: string | null;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const body = input.body.trim();
    const codingAgentKey = (yield* markedKey({})) ?? null;
    const standing = yield* standingProjectNote(input.orgId, input.projectId);
    if (codingAgentKey !== null && (standing?.body ?? "") === body) return;
    const requestHash = requestHashOf(body, []);
    const by = input.by._tag === "person" ? input.by.personId : input.by.agentId;
    const commentId = `${NOTE_ID}${hash([input.orgId, input.projectId, by, input.requestId]).slice(0, 24)}`;
    const [stored] = yield* sql<{ requestHash: string }>`SELECT request_hash AS "requestHash"
    FROM avalon_record_comments WHERE org_id = ${input.orgId} AND comment_id = ${commentId}`;
    if (stored !== undefined) {
      if (stored.requestHash === requestHash) return;
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "That retry key already wrote a different note.",
      });
    }
    const turnOutside =
      input.by._tag === "agent" && input.wakeupId !== undefined
        ? yield* outsideStamp({ orgId: input.orgId, wakeupId: input.wakeupId })
        : undefined;
    const keptPrior = standing?.outsideSource ?? null;
    const personReplaced =
      isDirectPersonHandEdit(input.by._tag, codingAgentKey !== null) &&
      body !== (standing?.body ?? "") &&
      (keptPrior === null ||
        !markedHostSurvives(yield* markedNoteTexts(input.orgId, input.projectId), body));
    const agentReplaced =
      input.by._tag === "agent" &&
      input.wakeupId !== undefined &&
      turnOutside === undefined &&
      input.outsideSource === undefined &&
      keptPrior !== null &&
      (yield* turnAllTypedByPerson({ orgId: input.orgId, wakeupId: input.wakeupId })) &&
      !(yield* labelledReadByAgent(
        { orgId: input.orgId, agentId: input.by.agentId },
        "project_note",
        input.projectId,
      )) &&
      !stampedTextSurvives(standing?.body ?? "", body);
    const outsideSource =
      input.outsideSource !== undefined
        ? input.outsideSource
        : turnOutside !== undefined
          ? turnOutside
          : personReplaced || agentReplaced
            ? null
            : keptPrior;
    yield* sql`UPDATE avalon_record_comments
    SET removed_at = ${input.now}, removed_by_kind = ${input.by._tag}, removed_by_id = ${by}
    WHERE org_id = ${input.orgId} AND record_id = ${input.projectId} AND removed_at IS NULL
      AND substr(comment_id, 1, ${NOTE_ID.length}) = ${NOTE_ID}`;
    if ((keptPrior !== null && outsideSource === null) || body === "")
      yield* clearLabelledItemReads(input.orgId, "project_note", input.projectId);
    if (body === "" && codingAgentKey === null) return;
    yield* sql`INSERT INTO avalon_record_comments (org_id, comment_id, record_id, seq, author_kind,
      author_id, body, files_json, request_hash, created_at, coding_agent_key, outside_source,
      removed_at, removed_by_kind, removed_by_id)
    VALUES (${input.orgId}, ${commentId}, ${input.projectId},
      (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_record_comments
        WHERE org_id = ${input.orgId} AND record_id = ${input.projectId}),
      ${input.by._tag}, ${by}, ${body}, '[]', ${requestHash}, ${input.now}, ${codingAgentKey},
      ${outsideSource}, ${body === "" ? input.now : null}, ${body === "" ? input.by._tag : null},
      ${body === "" ? by : null})
    ON CONFLICT DO NOTHING`;
  },
);

/**
 * The newest open card about each entry in a chat this person reads: a mail to Confirm that
 * carries its document, or an agent's question naming its key. One read for every entry given,
 * with what the card's buttons post.
 */
export const waitingCards = Effect.fn("AvalonRecordComments.waitingCards")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  records: ReadonlyArray<{ readonly recordId: string; readonly key: string }>,
) {
  const found = new Map<string, AvalonWorkMoveCard>();
  if (records.length === 0) return found;
  const sql = yield* SqlClient.SqlClient;
  const reads = (alias: string) => sql`EXISTS (SELECT 1 FROM avalon_chat_members m
    WHERE m.org_id = ${sql(alias)}.org_id AND m.chat_id = ${sql(alias)}.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL)`;
  type Found = {
    chatId: string;
    messageId: string;
    widgetId: string;
    revision: number;
    state: string;
    at: number;
  };
  // A proposal's card is where it opens and who reads it: the chat it is in, or, for an ask to
  // the owners, any owner or co-owner.
  const owner = yield* ownerLevel(orgId, personId);
  const now = yield* Clock.currentTimeMillis;
  const asks = yield* sql<Found & { recordId: string; payload: string }>`SELECT
      k.entry_record_id AS "recordId", w.chat_id AS "chatId", w.message_id AS "messageId",
      k.widget_id AS "widgetId", w.revision, w.state_json AS state,
      k.payload_json AS payload, k.proposed_at AS at
    FROM avalon_connection_asks k
    JOIN avalon_widgets w ON w.org_id = k.org_id AND w.widget_id = k.widget_id
    WHERE k.org_id = ${orgId} AND ${proposalWaits(sql, "k", now)}
      AND k.entry_record_id IN ${sql.in(records.map((record) => record.recordId))}
      AND (${reads("w")} OR (${owner ? 1 : 0} = 1 AND EXISTS (SELECT 1 FROM avalon_asks a
        WHERE a.org_id = w.org_id AND a.widget_id = w.widget_id
          AND a.recipient = 'owner_level' AND a.ending IS NULL)))
    ORDER BY k.proposed_at DESC, k.ask_id`;
  // Open card questions are few: read this person's once and match their keys here.
  const questions = yield* sql<Found & { about: string; question: string }>`SELECT
      q.chat_id AS "chatId", w.message_id AS "messageId", q.widget_id AS "widgetId",
      w.revision, w.state_json AS state, q.about, q.question, q.asked_at AS at
    FROM avalon_questions q
    JOIN avalon_widgets w ON w.org_id = q.org_id AND w.widget_id = q.widget_id
    WHERE q.org_id = ${orgId} AND q.state = 'open' AND q.kind = 'card' AND ${reads("q")}
    ORDER BY q.asked_at DESC, q.question_id LIMIT 500`;
  const card = (
    kind: AvalonRecordWaiting["kind"],
    row: Found,
    preview: string,
    files: AvalonRecordWaiting["files"],
  ): AvalonWorkMoveCard => ({
    kind,
    chatId: AvalonChatId.make(row.chatId),
    messageId: AvalonMessageId.make(row.messageId),
    widgetId: AvalonWidgetId.make(row.widgetId),
    preview: cutLine(preview, 200),
    files,
    at: iso(row.at),
    revision: row.revision,
    options: Option.match(decodeChoice(row.state), {
      onNone: () => [],
      onSome: (state) => (state.answer === null ? state.options : []),
    }),
  });
  const keep = (recordId: string, next: AvalonWorkMoveCard, at: number) => {
    const held = found.get(recordId);
    if (held === undefined || Date.parse(held.at) < at) found.set(recordId, next);
  };
  for (const ask of asks) {
    if (found.has(ask.recordId)) continue;
    const prepared = Option.getOrUndefined(decodePrepared(ask.payload));
    if (prepared === undefined) continue;
    // The row offers Confirm, so it names what Confirm sends: a person's saved edit, when one is on the card.
    const send = Option.getOrUndefined(decodeChoice(ask.state))?.send;
    const mail = prepared._tag === "email" ? shownMail(prepared, send) : undefined;
    found.set(
      ask.recordId,
      prepared._tag === "email" && mail !== undefined
        ? {
            ...card(
              "send",
              ask,
              `To ${mail.to.join(", ")}: ${mail.subject}`,
              prepared.attachments.map((file) => ({ name: file.name, mimeType: file.mimeType })),
            ),
            ...(send?.mayHaveGone === undefined ? {} : { mayHaveGone: send.mayHaveGone }),
          }
        : card(
            "send",
            ask,
            prepared._tag === "event" ? prepared.title : "An action to confirm",
            [],
          ),
    );
  }
  const byKey = new Map(records.map((record) => [record.key, record.recordId]));
  const readableQuestions =
    owner || questions.length === 0
      ? undefined
      : yield* readableChoiceWidgetIds(
          orgId,
          personId,
          questions.map((question) => AvalonWidgetId.make(question.widgetId)),
        );
  for (const question of questions) {
    if (
      readableQuestions !== undefined &&
      !readableQuestions.has(AvalonWidgetId.make(question.widgetId))
    )
      continue;
    for (const word of aboutKeys(question.about)) {
      const recordId = byKey.get(word);
      if (recordId !== undefined)
        keep(recordId, card("question", question, question.question, []), question.at);
    }
  }
  return found;
});

const waitingFor = Effect.fn("AvalonRecordComments.waiting")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  record: { readonly recordId: string; readonly key: string },
) {
  const found = (yield* waitingCards(orgId, personId, [record])).get(record.recordId);
  if (found === undefined) return undefined;
  const { revision: _revision, options: _options, mayHaveGone: _gone, ...waiting } = found;
  return waiting satisfies AvalonRecordWaiting;
});

/**
 * What an entry's sheet adds for this viewer, after whatever trimmed it for them: who asked, its
 * comments with who may remove which, and the card waiting about it in a chat they read.
 */
export const sheetExtras = Effect.fn("AvalonRecordComments.sheetExtras")(function* (
  orgId: AvalonOrgId,
  viewer: SheetViewer,
  detail: Pick<AvalonRecordDetail, "recordId" | "key" | "askedBy" | "project">,
) {
  const waiting = yield* waitingFor(orgId, viewer.person.personId, detail);
  const projectId = detail.project?.recordId;
  const projectNote =
    projectId === undefined ||
    (viewer.teammate && !(yield* personSeesRecord(orgId, viewer.person.personId, projectId)))
      ? undefined
      : yield* projectNoteOf(orgId, projectId, {
          detailed: !viewer.teammate,
          reader: viewer.person.personId,
        });
  return {
    ...(detail.askedBy === undefined ? {} : { askedBy: detail.askedBy }),
    ...(waiting === undefined ? {} : { waiting }),
    ...(projectNote === undefined ? {} : { projectNote: keyNamedFor(viewer, projectNote) }),
  };
});
