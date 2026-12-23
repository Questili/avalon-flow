import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  KinChatId,
  KinMessageId,
  type KinOrgId,
  type KinPushLanding,
  KinPersonId,
} from "@t3tools/contracts";
import { fieldList, parseFields } from "./lists.ts";
import { canHearRecord } from "./recordSight.ts";
import { byId, isClosed, isSuggestion, type RecordRow } from "./recordRows.ts";

/**
 * What a turn did to one person's task: gave it to them, took it from them, or gave it back; or
 * to a project: put them on it, or made them its lead.
 */
const PARTICIPANT_KINDS = ["putOn", "tookOff", "left"] as const;

const participantKind = (kind: string): kind is (typeof PARTICIPANT_KINDS)[number] =>
  PARTICIPANT_KINDS.some((one) => one === kind);

const NOTICE_KINDS = [
  ...PARTICIPANT_KINDS,
  "given",
  "taken",
  "returned",
  "added",
  "lead",
  "updated",
  "nudged",
] as const;

export const alsoOnPeople = (row: RecordRow) =>
  fieldList(parseFields(row.fieldsJson), "alsoOn").flatMap((one) =>
    one.startsWith("person:") ? [KinPersonId.make(one.slice("person:".length))] : [],
  );

const liveParticipantNews = (
  kind: (typeof PARTICIPANT_KINDS)[number],
  row: RecordRow,
  person: KinPersonId,
) =>
  !isSuggestion(row) &&
  !isClosed(row.state) &&
  (kind === "left" ||
    (kind === "putOn"
      ? alsoOnPeople(row).includes(person)
      : !(row.ownerKind === "person" && row.ownerId === person) &&
        !alsoOnPeople(row).includes(person)));

const participantLine = {
  putOn: (task: string) => `put you on ${task}`,
  tookOff: (task: string) => `took you off ${task}`,
  left: (task: string) => `left ${task}`,
};

/** A sentence ends once: a note that ends in its own stop gets no second one. */
const ended = (text: string) => (/[.!?…]["”’)]?$/.test(text) ? text : `${text}.`);

/**
 * A person's task or project news for one banner (`deliverHeld`, `taskNewsBanner`).
 * A nudge's row stays as that day's record of it.
 */
export const TASK_NEWS = "kin-task-news:";

const TaskNews = Schema.Struct({
  /** Who moved it: a person, or the agent whose turn did when no chat with them could open. */
  by: Schema.String,
  name: Schema.String,
  codingAgent: Schema.optional(Schema.Boolean),
  noticeId: Schema.optional(KinMessageId),
  kind: Schema.Literals(NOTICE_KINDS),
  recordId: Schema.String,
  key: Schema.String,
  title: Schema.String,
  register: Schema.String,
  /** Who a task taken from them went to, unless whoever moved it took it. */
  to: Schema.NullOr(Schema.String),
  /** What an update changed, in the reader's words (`changeText`). */
  change: Schema.optional(Schema.String),
});

type TaskNews = typeof TaskNews.Type;

const decodeNews = Schema.decodeUnknownOption(Schema.fromJsonString(TaskNews));

const NEWS_ONE: Record<TaskNews["kind"], (task: string, to: string | null) => string> = {
  ...participantLine,
  given: (task) => `gave you ${task}`,
  taken: (task, to) => (to === null ? `took over ${task}` : `gave ${task} to ${to}`),
  returned: (task) => `handed back ${task}`,
  added: (task) => `added you to ${task}`,
  lead: (task) => `made you the lead of ${task}`,
  updated: (task) => `updated ${task}`,
  nudged: (task) => `asked where ${task} stands`,
};

const NEWS_MANY: Record<TaskNews["kind"], (count: number) => string> = {
  putOn: (count) => `put you on ${count} tasks`,
  tookOff: (count) => `took you off ${count} tasks`,
  left: (count) => `left ${count} tasks`,
  given: (count) => `gave you ${count} tasks`,
  taken: (count) => `reassigned ${count} of your tasks`,
  returned: (count) => `handed back ${count} tasks`,
  added: (count) => `added you to ${count} projects`,
  lead: (count) => `made you the lead of ${count} projects`,
  updated: (count) => `updated ${count} of your tasks`,
  nudged: (count) => `asked where ${count} tasks stand`,
};

/**
 * "Dev handed back 7 tasks"; one task by name; several kinds of change, "updated". `keyed`, for a
 * chat notice, which apps open by the key they find in it and hide (`kinNoticeWords`).
 */
const newsText = (news: ReadonlyArray<TaskNews>, keyed = false) => {
  const first = news[0]!;
  const records = new Set(news.map((one) => one.recordId)).size;
  const mixed = new Set(news.map((one) => one.kind)).size > 1;
  const task = keyed ? `${first.key} ${first.title}` : first.title;
  const name = first.codingAgent === true ? `${first.name} (coding agent)` : first.name;
  const text = `${name} ${
    records === 1
      ? mixed
        ? `updated ${task}`
        : `${NEWS_ONE[first.kind](task, first.to)}${first.change === undefined ? "" : `: ${first.change}`}`
      : mixed
        ? `updated ${records} of your tasks`
        : NEWS_MANY[first.kind](records)
  }`;
  return news.every((one) => participantKind(one.kind)) ? ended(text) : text;
};

/** News a later change made untrue, such as a task given and taken back, is not told. */
const stillNews = (news: TaskNews, row: RecordRow | undefined, person: KinPersonId) => {
  if (row === undefined) return false;
  const theirs = row.ownerKind === "person" && row.ownerId === person;
  if (news.kind === "taken") return !theirs;
  if (news.kind === "given" || news.kind === "returned") return theirs && !isClosed(row.state);
  if (news.kind === "updated") return theirs || alsoOnPeople(row).includes(person);
  return news.kind !== "nudged" || !isClosed(row.state);
};

/**
 * The one banner for held news `holdIds` (one person's, from one mover), including the
 * records that the reader can open and the chat whose mute keeps it silent.
 */
export const taskNewsBanner = Effect.fn("KinAssignNotices.taskNewsBanner")(function* (
  orgId: KinOrgId,
  holdIds: ReadonlyArray<string>,
) {
  if (holdIds.length === 0) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: KinPersonId; chatId: string; body: string }>`SELECT
      person_id AS "personId", chat_id AS "chatId", body FROM kin_held_posts
    WHERE org_id = ${orgId} AND hold_id IN ${sql.in(holdIds)}
      AND substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
    ORDER BY held_at, rowid`;
  const person = rows[0]?.personId;
  if (person === undefined) return undefined;
  const told: Array<TaskNews> = [];
  let notice: { chatId: KinChatId; messageId: KinMessageId } | undefined;
  const seen = new Set<string>();
  const visible = new Map<string, boolean>();
  const records = new Map<string, Extract<KinPushLanding, { _tag: "set" }>["records"][number]>();
  for (const row of rows) {
    const news = Option.getOrUndefined(decodeNews(row.body));
    const id = news === undefined ? "" : `${news.recordId}:${news.kind}`;
    if (news === undefined || row.personId !== person) continue;
    if (seen.has(id)) {
      // Changed again before the banner went, as an undo does: the latest change is the true one.
      told[told.findIndex((one) => `${one.recordId}:${one.kind}` === id)] = news;
      continue;
    }
    const record = yield* byId(orgId, news.recordId);
    if (record === undefined) continue;
    let canOpen = visible.get(news.recordId);
    if (canOpen === undefined) {
      canOpen = yield* canHearRecord(orgId, person, news.recordId);
      visible.set(news.recordId, canOpen);
    }
    if ((participantKind(news.kind) || news.kind === "updated") && !canOpen) continue;
    if (
      !(participantKind(news.kind)
        ? liveParticipantNews(news.kind, record, person)
        : stillNews(news, record, person))
    )
      continue;
    seen.add(id);
    told.push(news);
    if (notice === undefined && news.noticeId !== undefined && row.chatId !== "")
      notice = { chatId: KinChatId.make(row.chatId), messageId: news.noticeId };
    if (canOpen && record.state !== "dropped") {
      const target = records.get(news.recordId) ?? {
        key: record.key,
        recordKind:
          record.registerId === "work"
            ? "task"
            : record.registerId === "projects"
              ? "project"
              : "entry",
      };
      records.set(news.recordId, target);
    }
  }
  if (told.length === 0) return undefined;
  const opened = new Map(
    told.filter((news) => news.kind !== "taken").map((news) => [news.recordId, news]),
  );
  const [only, ...more] = opened.values();
  const chatId = rows.find((row) => row.chatId !== "")?.chatId;
  const count = new Set(told.map((news) => news.recordId)).size;
  return {
    personId: person,
    count,
    taken: count === 1 && told.some((news) => news.kind === "taken"),
    notice,
    records: [...records.values()],
    body: [
      told.filter((one) => one.codingAgent !== true),
      told.filter((one) => one.codingAgent === true),
    ]
      .filter((group) => group.length > 0)
      .map((group) => newsText(group))
      .join(". "),
    /** Some of it is work now theirs: given to them, or handed back. */
    gives: told.some((news) => news.kind === "given" || news.kind === "returned"),
    chatId: chatId === undefined ? undefined : KinChatId.make(chatId),
    /** Every task it tells of, by key: its push stands while one of them is still theirs. */
    tasks: [...new Set(told.map((news) => news.key))],
    opens:
      only === undefined || more.length > 0 || !["work", "projects"].includes(only.register)
        ? undefined
        : { key: only.key, project: only.register === "projects" },
  };
});

export const taskMoveNews = Effect.fn("KinAssignNotices.taskMoveNews")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  messageId: KinMessageId,
) {
  if (!messageId.startsWith("kin-task-move-")) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT body FROM kin_held_posts
    WHERE org_id = ${orgId} AND person_id = ${personId}
      AND substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
      AND json_extract(body, '$.noticeId') = ${messageId}
    ORDER BY held_at, rowid`;
  return rows.flatMap(({ body }) => Option.toArray(decodeNews(body)));
});
