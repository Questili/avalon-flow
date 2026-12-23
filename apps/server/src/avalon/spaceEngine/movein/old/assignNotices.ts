import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as LeadAccess from "../../../lead/LeadAccess.ts";
import * as Reach from "../../../lead/Reach.ts";
import {
  type AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  AVALON_TASK_STATE_WORDS,
  type AvalonWorkPrincipal,
  STORED_ID,
} from "@t3tools/contracts";
import { CodingAgentCall } from "../../../work/keyCall.ts";
import { shortHash } from "../../../shortHash.ts";
import { AvalonChatService } from "../../../chat/AvalonChatServiceKey.ts";
import { queuePersonPush } from "../../../push/personPost.ts";
import { MINUTE_MS } from "../../../durations.ts";
import { awayBackOn, holdFor } from "../../../triggers/quietHold.ts";
import { textLocale, type TextClock } from "../../../work/companyProfile.ts";
import { fieldList, parseFields } from "./lists.ts";
import { canHearRecord } from "./recordSight.ts";
import {
  byId,
  dueWhenText,
  isClosed,
  isSuggestion,
  ownerZone,
  parseChanges,
  type RecordRow,
} from "./recordRows.ts";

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

export type AssignNotice = {
  readonly personId: AvalonPersonId;
  readonly kind: (typeof NOTICE_KINDS)[number];
  readonly row: RecordRow;
  /** An updated task as it was, to say what changed. */
  readonly before?: RecordRow;
  /** The agent's one line on why, or the holder's words on a hand back. */
  readonly why: string | null;
  /** Who handed it back, when it is not the agent telling them. */
  readonly by?: string;
  /** Where a task taken from them went: words it as given on, unless whoever moved it took it. */
  readonly to?: { readonly kind: "person" | "agent"; readonly id: string };
  /** A task given after its giver read outside text: what it was, as this person may see it. */
  readonly afterReading?: string;
};

const reasonOf = (row: RecordRow) => {
  const reason = parseFields(row.fieldsJson).reason;
  return typeof reason === "string" ? reason : null;
};

const peopleOn = (row: RecordRow | undefined) => {
  const members = row === undefined ? undefined : parseFields(row.fieldsJson).members;
  return new Set(
    (Array.isArray(members) ? members : []).flatMap((one) =>
      typeof one === "string" && one.startsWith("person:") ? [one.slice("person:".length)] : [],
    ),
  );
};

/** Who to tell that a project now has them on it, or as its lead: each person once. */
const projectNotices = (before: RecordRow | undefined, after: RecordRow): Array<AssignNotice> => {
  const lead =
    after.ownerKind === "person" &&
    !(before?.ownerKind === "person" && before.ownerId === after.ownerId)
      ? after.ownerId
      : null;
  const had = peopleOn(before);
  const added = [...peopleOn(after)].filter((person) => !had.has(person) && person !== lead);
  return [
    ...(lead === null
      ? []
      : [{ personId: AvalonPersonId.make(lead), kind: "lead" as const, row: after, why: null }]),
    ...added.map((person) => ({
      personId: AvalonPersonId.make(person),
      kind: "added" as const,
      row: after,
      why: null,
    })),
  ];
};

export const alsoOnPeople = (row: RecordRow) =>
  fieldList(parseFields(row.fieldsJson), "alsoOn").flatMap((one) =>
    one.startsWith("person:") ? [AvalonPersonId.make(one.slice("person:".length))] : [],
  );

const participantNotices = (before: RecordRow | undefined, after: RecordRow) => {
  if (isClosed(after.state)) return [];
  const had = before === undefined || isSuggestion(before) ? [] : alsoOnPeople(before);
  const has = alsoOnPeople(after);
  return [
    ...has
      .filter((id) => !had.includes(id))
      .map((personId) => ({
        personId,
        kind: "putOn" as const,
        row: after,
        why: null,
      })),
    ...had
      .filter((id) => !has.includes(id) && !(after.ownerKind === "person" && after.ownerId === id))
      .map((personId) => ({
        personId,
        kind: "tookOff" as const,
        row: after,
        why: null,
      })),
  ];
};

const adderOf = Effect.fn("AvalonAssignNotices.adderOf")(function* (
  orgId: AvalonOrgId,
  notice: AssignNotice,
) {
  const sql = yield* SqlClient.SqlClient;
  const changes = yield* sql<{ personId: string | null; fieldsJson: string }>`SELECT
      CASE actor_kind WHEN 'person' THEN actor_id WHEN 'agent' THEN asked_by_person_id END AS "personId",
      fields_json AS "fieldsJson" FROM avalon_record_changes
    WHERE org_id = ${orgId} AND record_id = ${notice.row.recordId} AND rev < ${notice.row.rev}
      AND EXISTS (SELECT 1 FROM json_each(fields_json) f WHERE json_extract(f.value, '$.field') = 'alsoOn')
    ORDER BY seq DESC`;
  const principal = `person:${notice.personId}`;
  const added = changes.find((change) =>
    parseChanges(change.fieldsJson).some(
      (field) =>
        field.field === "alsoOn" &&
        field.to?.split(", ").includes(principal) &&
        !field.from?.split(", ").includes(principal),
    ),
  );
  return added?.personId == null ? undefined : AvalonPersonId.make(added.personId);
});

const liveParticipantNews = (
  kind: (typeof PARTICIPANT_KINDS)[number],
  row: RecordRow,
  person: AvalonPersonId,
) =>
  !isSuggestion(row) &&
  !isClosed(row.state) &&
  (kind === "left" ||
    (kind === "putOn"
      ? alsoOnPeople(row).includes(person)
      : !(row.ownerKind === "person" && row.ownerId === person) &&
        !alsoOnPeople(row).includes(person)));

const forDelivery = Effect.fn("AvalonAssignNotices.forDelivery")(function* (
  orgId: AvalonOrgId,
  notices: ReadonlyArray<AssignNotice>,
  mover?: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const result: Array<AssignNotice> = [];
  for (const notice of notices) {
    if (!participantKind(notice.kind)) {
      if (
        notice.kind !== "updated" ||
        (yield* canHearRecord(orgId, notice.personId, notice.row.recordId))
      )
        result.push(notice);
      continue;
    }
    const { row, personId } = notice;
    const [cause] =
      mover !== undefined
        ? []
        : yield* sql<{ asker: string | null }>`SELECT
      asked_by_person_id AS asker FROM avalon_record_changes
      WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND rev = ${row.rev}
      ORDER BY seq DESC LIMIT 1`;
    const actor = mover ?? cause?.asker;
    const sharing = yield* byId(orgId, row.recordId);
    if (sharing === undefined || !liveParticipantNews(notice.kind, sharing, personId)) continue;
    if (actor !== personId) {
      if (yield* canHearRecord(orgId, personId, row.recordId)) result.push(notice);
      continue;
    }
    if (notice.kind !== "tookOff") continue;
    const adder = yield* adderOf(orgId, notice);
    const readers = new Set([
      row.ownerKind === "person" ? AvalonPersonId.make(row.ownerId) : undefined,
      adder,
    ]);
    const [leaver] =
      mover !== undefined
        ? []
        : yield* sql<{ name: string }>`SELECT
      display_name AS name FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}`;
    for (const reader of readers)
      if (
        reader !== undefined &&
        reader !== personId &&
        (yield* canHearRecord(orgId, reader, row.recordId))
      )
        result.push({
          ...notice,
          personId: reader,
          kind: "left",
          ...(leaver === undefined ? {} : { by: firstName(leaver.name) }),
        });
  }
  return result;
});

/** Who to tell that a task came to them or left them, and why; or that a project took them on. */
export const movedNotices = (
  before: RecordRow | undefined,
  after: RecordRow,
): Array<AssignNotice> => {
  if (after.registerId === "projects") return projectNotices(before, after);
  if (after.registerId !== "work") return [];
  // A suggestion is nobody's until a person keeps it: its holder hears of it then, once.
  if (isSuggestion(after)) return [];
  const participants = participantNotices(before, after);
  const kept = before !== undefined && isSuggestion(before);
  if (
    before !== undefined &&
    !kept &&
    before.ownerKind === after.ownerKind &&
    before.ownerId === after.ownerId
  ) {
    const changed =
      before.title !== after.title ||
      before.dueAt !== after.dueAt ||
      before.dueAllDay !== after.dueAllDay ||
      before.state !== after.state ||
      before.waitingOnKind !== after.waitingOnKind ||
      before.waitingOnId !== after.waitingOnId ||
      before.notes !== after.notes ||
      before.stepsJson !== after.stepsJson ||
      before.urgent !== after.urgent;
    if (!changed) return participants;
    const readers = new Set(alsoOnPeople(after));
    if (after.ownerKind === "person") readers.add(AvalonPersonId.make(after.ownerId));
    for (const notice of participants) readers.delete(notice.personId);
    return [
      ...participants,
      ...[...readers].map((personId) => ({
        personId,
        kind: "updated" as const,
        row: after,
        before,
        why: null,
      })),
    ];
  }
  const why = reasonOf(after);
  return [
    ...participants,
    ...(after.ownerKind === "person"
      ? [{ personId: AvalonPersonId.make(after.ownerId), kind: "given" as const, row: after, why }]
      : []),
    ...(before?.ownerKind === "person" && !kept && before.ownerId !== after.ownerId
      ? [
          {
            personId: AvalonPersonId.make(before.ownerId),
            kind: "taken" as const,
            row: after,
            why,
            to: { kind: after.ownerKind, id: after.ownerId },
          },
        ]
      : []),
  ];
};

/** The reader's clock and the company's zone, whose calendar a due day is on. */
type NoticeClock = TextClock & { readonly company: string };

const clockOf = Effect.fn("AvalonAssignNotices.clockOf")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [profile] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  const company = yield* ownerZone(orgId);
  return { zone: profile?.zone ?? company, company, locale: yield* textLocale(orgId) };
});

const dueWords = (row: RecordRow, clock: NoticeClock) =>
  row.dueAt === null
    ? null
    : dueWhenText(row.dueAt, row.dueAllDay === 1, clock.company, clock).replace(/,/g, "");

/** What an update changed, new value then old: "due Fri 8 Jan, was Mon 15 Mar". Null when it has no short words. */
const changeText = ({ row, before }: AssignNotice, clock: NoticeClock) => {
  if (before === undefined) return null;
  const due = dueWords(row, clock);
  const wasDue = dueWords(before, clock);
  const parts = [
    ...(row.title === before.title ? [] : [`was called “${before.title}”`]),
    ...(due === wasDue
      ? []
      : [`${due === null ? "no due date" : `due ${due}`}, was ${wasDue ?? "not dated"}`]),
    ...(row.state === before.state
      ? []
      : [
          `${AVALON_TASK_STATE_WORDS[row.state].toLowerCase()}, was ${AVALON_TASK_STATE_WORDS[before.state].toLowerCase()}`,
        ]),
  ];
  return parts.length === 0 ? null : parts.join("; ");
};

const participantLine = {
  putOn: (task: string) => `put you on ${task}`,
  tookOff: (task: string) => `took you off ${task}`,
  left: (task: string) => `left ${task}`,
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** A sentence ends once: a note that ends in its own stop gets no second one. */
const ended = (text: string) => (/[.!?…]["”’)]?$/.test(text) ? text : `${text}.`);

/** A held "gave you" line: the task, its rev and who gave it, so a retried call holds nothing more. */
const GIVEN_HELD = STORED_ID.assignGiven;

/** The day a task's holder is back and hears it is theirs, while that line waits on them away. */
export const toldWhenBack = Effect.fn("AvalonAssignNotices.toldWhenBack")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  holder: AvalonWorkPrincipal,
) {
  if (holder._tag !== "person") return undefined;
  const sql = yield* SqlClient.SqlClient;
  const prefix = `${GIVEN_HELD}${recordId}:`;
  // An agent's held "gave you" line, or a person's held news that they gave it (`tellOnTasks`).
  const [held] = yield* sql`SELECT 1 FROM avalon_held_posts
    WHERE org_id = ${orgId} AND person_id = ${holder.personId} AND delivered_at IS NULL
      AND (substr(kind, 1, ${prefix.length}) = ${prefix}
        OR (substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
          AND json_extract(body, '$.kind') = 'given'
          AND json_extract(body, '$.recordId') = ${recordId}))
    LIMIT 1`;
  return held === undefined ? undefined : yield* awayBackOn(orgId, holder.personId);
});

/**
 * A task that leaves someone before their held "gave you" line posts was never theirs to hear
 * of: the line is dropped, and so is the notice that it was taken. Returns the notices left.
 */
const dropUnheard = Effect.fn("AvalonAssignNotices.dropUnheard")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  notices: ReadonlyArray<AssignNotice>,
) {
  const sql = yield* SqlClient.SqlClient;
  const left: Array<AssignNotice> = [];
  for (const notice of notices) {
    if (notice.kind !== "taken") {
      left.push(notice);
      continue;
    }
    const prefix = `${GIVEN_HELD}${notice.row.recordId}:`;
    const dropped = yield* sql`DELETE FROM avalon_held_posts
      WHERE org_id = ${orgId} AND person_id = ${personId} AND delivered_at IS NULL
        AND substr(kind, 1, ${prefix.length}) = ${prefix}
      RETURNING hold_id`;
    if (dropped.length === 0) left.push(notice);
  }
  return left;
});

/** Their open direct chat with `via`, if they have one. */
const directChat = Effect.fn("AvalonAssignNotices.directChat")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  via: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [open] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${person} AND m.left_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct'
      AND c.direct_key = ${LeadAccess.directKey(person, via)}
    ORDER BY c.chat_id LIMIT 1`;
  return open === undefined ? undefined : AvalonChatId.make(open.chatId);
});

/**
 * A person's task or project news for one banner (`deliverHeld`, `taskNewsBanner`).
 * A nudge's row stays as that day's record of it.
 */
export const TASK_NEWS = STORED_ID.taskNews;

/** One mover's taps on someone's tasks within this long are told as one banner. */
const NEWS_BURST_MS = MINUTE_MS;

const TaskNews = Schema.Struct({
  /** Who moved it: a person, or the agent whose turn did when no chat with them could open. */
  by: Schema.String,
  name: Schema.String,
  codingAgent: Schema.optional(Schema.Boolean),
  noticeId: Schema.optional(AvalonMessageId),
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

const encodeNews = Schema.encodeEffect(Schema.fromJsonString(TaskNews));

const taskMoveMessageId = (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  change: string,
  urgent: boolean,
) =>
  AvalonMessageId.make(
    `${STORED_ID.taskMoveDash}${shortHash(JSON.stringify([orgId, personId, change, urgent]), 32)}`,
  );

/** When `by`'s banner to `person` goes: with their news already waiting, else after a burst; after any hold. */
const newsDue = Effect.fn("AvalonAssignNotices.newsDue")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  by: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = yield* holdFor({ orgId, personId: person, chatId: undefined, unasked: true });
  const [waiting] = yield* sql<{ at: number }>`SELECT deliver_at AS at FROM avalon_held_posts
    WHERE org_id = ${orgId} AND person_id = ${person} AND delivered_at IS NULL
      AND substr(kind, 1, ${TASK_NEWS.length}) = ${TASK_NEWS}
      AND json_extract(body, '$.by') = ${by}
    ORDER BY deliver_at LIMIT 1`;
  return { held, at: Math.max(waiting?.at ?? now + NEWS_BURST_MS, held?.at ?? now) };
});

/** Holds one piece of news for `person` under `kind`; false when a retry already held it. */
const holdNews = Effect.fn("AvalonAssignNotices.holdNews")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly person: AvalonPersonId;
  readonly kind: string;
  readonly news: TaskNews;
  readonly chatId: string;
  readonly now: number;
  readonly deliverAt: number;
  readonly deliveredAt: number | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [already] = yield* sql`SELECT 1 FROM avalon_held_posts
    WHERE org_id = ${input.orgId} AND person_id = ${input.person} AND kind = ${input.kind} LIMIT 1`;
  if (already !== undefined) return false;
  const body = yield* encodeNews(input.news).pipe(Effect.orDie);
  yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
      audience, held_at, deliver_at, delivered_at)
    VALUES (${SecureRandom.uuidV4Unsafe()}, ${input.orgId}, ${input.chatId}, ${input.person},
      ${input.kind}, ${body}, 'chat', ${input.now}, ${input.deliverAt}, ${input.deliveredAt})`;
  return true;
});

/**
 * Posts the task change and queues its banner with the mover's news already waiting.
 * When starting a new batch, the banner waits a minute or until the recipient's hours open.
 */
export const tellOnTasks = Effect.fn("AvalonAssignNotices.tellOnTasks")(function* (
  mover: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    /** Whose direct chat with them, muted, keeps the banner silent; null in a company with none. */
    readonly agentId: AvalonAgentId | null;
    /** Keys each hold, so a retried call holds nothing more. */
    readonly change: string;
    /** The one hold's key in place of the change's: a nudge is one a day. */
    readonly key?: string;
  },
  notices: ReadonlyArray<AssignNotice>,
) {
  const told = new Set<string>();
  if (notices.length === 0) return told;
  const { orgId } = mover;
  const sql = yield* SqlClient.SqlClient;
  const chats = Option.getOrUndefined(yield* Effect.serviceOption(AvalonChatService));
  const nameOf = (kind: "person" | "agent", id: string) =>
    (kind === "person"
      ? sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = ${id}`
      : sql<{ name: string }>`SELECT display_name AS name FROM avalon_agents
          WHERE org_id = ${orgId} AND agent_id = ${id}`
    ).pipe(Effect.map((rows) => rows[0]?.name ?? null));
  const name = (yield* nameOf("person", mover.personId)) ?? "Someone";
  const coding = (yield* CodingAgentCall) !== undefined;
  const now = yield* Clock.currentTimeMillis;
  const byPerson = new Map<string, Array<AssignNotice>>();
  for (const notice of yield* forDelivery(orgId, notices, mover.personId))
    byPerson.set(notice.personId, [...(byPerson.get(notice.personId) ?? []), notice]);
  for (const [personId, all] of byPerson) {
    const person = AvalonPersonId.make(personId);
    if (person === mover.personId) continue;
    const theirs = yield* dropUnheard(orgId, person, all);
    if (theirs.length === 0) continue;
    const via =
      mover.agentId === null ? null : yield* Reach.carrierFor(orgId, person, mover.agentId);
    const existingChat = via === null ? undefined : yield* directChat(orgId, person, via);
    const chatId =
      existingChat ??
      (chats === undefined ||
      via === null ||
      !theirs.some((notice) => notice.row.registerId === "work")
        ? undefined
        : yield* chats
            .createDirect({ _tag: "person", orgId, personId: person }, { orgId, agentId: via })
            .pipe(
              Effect.map((direct) => direct.chatId),
              Effect.orElseSucceed(() => undefined),
            ));
    const { held, at } = yield* newsDue(orgId, person, mover.personId, now);
    const clock = yield* clockOf(orgId, person);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const posted: Array<TaskNews> = [];
        const markedUrgent: Array<TaskNews> = [];
        for (const notice of theirs) {
          const kind = `${TASK_NEWS}${mover.key ?? `${mover.change}:${notice.kind}:${notice.row.recordId}`}`;
          const to = notice.to;
          const show =
            chats !== undefined &&
            chatId !== undefined &&
            (held?.why !== "away" || notice.row.urgent === 1) &&
            (notice.row.registerId === "work" ||
              (notice.row.registerId === "projects" &&
                (yield* canHearRecord(orgId, person, notice.row.recordId))));
          const urgent = show && notice.row.urgent === 1;
          const change = notice.kind === "updated" ? changeText(notice, clock) : null;
          const noticeId = show
            ? taskMoveMessageId(orgId, person, mover.change, urgent)
            : undefined;
          const news: TaskNews = {
            by: mover.personId,
            name: participantKind(notice.kind) && !coding ? firstName(name) : name,
            ...(coding ? { codingAgent: true } : {}),
            ...(noticeId === undefined ? {} : { noticeId }),
            kind: notice.kind,
            recordId: notice.row.recordId,
            key: notice.row.key,
            title: notice.row.title,
            register: notice.row.registerId,
            to:
              to === undefined || (to.kind === "person" && to.id === mover.personId)
                ? null
                : yield* nameOf(to.kind, to.id),
            ...(change === null ? {} : { change }),
          };
          const fresh = yield* holdNews({
            orgId,
            person,
            kind,
            news,
            chatId: chatId ?? "",
            now,
            deliverAt: urgent ? now : at,
            deliveredAt: urgent ? now : null,
          });
          if (fresh && show) (urgent ? markedUrgent : posted).push(news);
        }
        if (chats === undefined || chatId === undefined) return;
        for (const [news, urgent] of [
          [posted, false],
          [markedUrgent, true],
        ] as const) {
          if (news.length === 0) continue;
          const messageId = taskMoveMessageId(orgId, person, mover.change, urgent);
          yield* chats.notice({
            orgId,
            chatId,
            messageId,
            audience: "chat",
            body: newsText(news, true),
            ...(urgent ? {} : { silent: true }),
          });
          // A move made on a screen has no chat of the mover's to say when they'll hear it.
          if (urgent)
            yield* queuePersonPush({
              orgId,
              chatId,
              personId: person,
              senderId: mover.personId,
              messageId,
              urgent,
            });
        }
      }),
    );
    told.add(person);
  }
  return told;
});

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
 * chat notice, which apps open by the key they find in it and hide (`avalonNoticeWords`).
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
