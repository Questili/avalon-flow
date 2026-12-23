import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { tell, type News } from "../../bell/bell.ts";
import { DAY_MS, HOUR_MS } from "../../durations.ts";
import {
  AvalonEventQueue,
  AvalonEventQueueConflict,
  AvalonEventQueueRetiredAgent,
  AvalonEventQueueUnknownAgent,
  AvalonEventQueueUnknownEvent,
} from "../../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { quoteLine } from "../../text.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { outsideIn } from "../build/outside.ts";
import { namedIn, shownRows } from "../build/records.ts";
import { listed } from "../build/words.ts";
import { figureLabel, labelOf } from "../service/words.ts";
import type { Company, Raw, SpaceStore } from "../types.ts";
import { peopleNames } from "../store/titles.ts";
import { EVERYTHING } from "../waits/query.ts";
import { formatDueDay } from "../waits/tell.ts";
import { agentsAmong, askedIn, queueWake, writerAgent } from "./askAgent.ts";
import {
  GIVEN,
  LATE,
  figureNumber,
  formatFigureValue,
  kindManyWord,
  kindOneWord,
  ownersInstruction,
  stageWord,
  TITLE_MAX,
  type FireContext,
} from "./evaluate.ts";
import type { Fact, RecordFact } from "./facts.ts";
import { readLate } from "./late.ts";
import { agentsHere, isLateAgent } from "./lateAgent.ts";
import { dateLabel } from "./say.ts";
import { decodeChain, encodeChain, type DecodedTrigger, type StoredFireStatus } from "./schema.ts";
import { whoIs } from "./them.ts";

/**
 * How far one agent turn may lead to another through Spaces. What a woken agent changes waits for a
 * tap (`triggerMaker`), so this holds only for a turn a person joined.
 */
const MAX_CHAIN_DEPTH = 2;
/** More than this in one look is one notice with the count. */
export const ONE_BY_ONE = 5;
/** What one trigger may do in an hour. Past it, what comes waits and is told together. */
export const MAX_AGENT_TURNS_PER_HOUR = 20;
export const MAX_NOTICES_PER_HOUR = 60;

const encodeKeys = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const isChatError = Schema.is(AvalonChatError);
const isQueueRefusal = Schema.is(
  Schema.Union([
    AvalonEventQueueConflict,
    AvalonEventQueueRetiredAgent,
    AvalonEventQueueUnknownAgent,
    AvalonEventQueueUnknownEvent,
  ]),
);
/** An answer that trying again won't change. Anything else is trouble that passes. */
const isRefusal = (error: unknown) =>
  isQueueRefusal(error) || (isChatError(error) && error.reason !== "unavailable");

export type ChainInfo = {
  readonly depth: number;
  readonly triggers: ReadonlyArray<string>;
};

export const emptyChain: ChainInfo = { depth: 0, triggers: [] };

/** How a chain names the agent a trigger woke: it may wake another next, never the same one again. */
const wokenKey = (triggerId: string, agentId: string) => `${triggerId}:${agentId}`;

/**
 * Traces a Space change back to any Space trigger behind it: its `via` names the turn that wrote it
 * ("turn:<wakeupId>") or whose card a person tapped ("card:<wakeupId>:…").
 * Survives restarts because both `avalon_events` and `avalon_engine_trigger_fires` live in SQLite.
 */
export const traceChain = Effect.fn("SpaceTriggers.traceChain")(function* (
  orgId: AvalonOrgId,
  via: string | undefined,
) {
  const wakeupId = /^(?:turn|card):([^:]+)/.exec(via ?? "")?.[1];
  if (wakeupId === undefined) return emptyChain;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    triggerId: string;
    agentId: string;
    chainDepth: number;
    chainJson: string;
  }>`SELECT f.trigger_id AS "triggerId", e.agent_id AS "agentId", f.chain_depth AS "chainDepth", f.chain_json AS "chainJson"
    FROM avalon_events e
    JOIN avalon_engine_trigger_fires f
      ON f.org_id = e.org_id AND f.event_id = e.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId}`;
  if (rows.length === 0) return emptyChain;
  let maxDepth = 0;
  const triggers = new Set<string>();
  for (const row of rows) {
    maxDepth = Math.max(maxDepth, row.chainDepth + 1);
    triggers.add(row.triggerId);
    triggers.add(wokenKey(row.triggerId, row.agentId));
    const prev = Option.getOrElse(decodeChain(row.chainJson), () => []);
    for (const id of prev) triggers.add(id);
  }
  return { depth: maxDepth, triggers: [...triggers] };
});

const loopReason = (triggerId: string, chain: ChainInfo): string | undefined => {
  if (chain.triggers.includes(triggerId)) {
    return "Skipped: it was set off by its own work, which would go round in a loop.";
  }
  if (chain.depth > MAX_CHAIN_DEPTH) {
    return "Skipped: too many automations in a row had set each other off.";
  }
  return undefined;
};

export const recordFire = Effect.fn("SpaceTriggers.recordFire")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly triggerId: string;
  readonly fireKey: string;
  readonly recordId: string | null;
  readonly status: StoredFireStatus;
  readonly summary: string;
  readonly messageId?: string | null;
  readonly eventId?: string | null;
  readonly chain: ChainInfo;
  readonly at: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const inserted = yield* sql<{ fireKey: string }>`
    INSERT INTO avalon_engine_trigger_fires
      (org_id, trigger_id, fire_key, record_id, status, summary, message_id, event_id,
       chain_depth, chain_json, at)
    VALUES
      (${input.orgId}, ${input.triggerId}, ${input.fireKey}, ${input.recordId},
       ${input.status}, ${input.summary}, ${input.messageId ?? null}, ${input.eventId ?? null},
       ${input.chain.depth}, ${encodeChain(input.chain.triggers)}, ${input.at})
    ON CONFLICT (org_id, trigger_id, fire_key) DO NOTHING
    RETURNING fire_key AS "fireKey"`;
  if (inserted.length > 0 && input.status === "ran") {
    yield* sql`UPDATE avalon_engine_triggers
      SET run_count = run_count + 1, last_ran_at = ${input.at}, updated_at = ${input.at}
      WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
  }
  return inserted.length > 0;
});

/** The ones among these that a trigger has not dealt with yet. */
export const unfired = Effect.fn("SpaceTriggers.unfired")(function* <
  A extends { readonly fireKey: string },
>(orgId: AvalonOrgId, triggerId: string, some: ReadonlyArray<A>) {
  if (some.length === 0) return some;
  const sql = yield* SqlClient.SqlClient;
  const fired = yield* sql<{
    key: string;
  }>`SELECT fire_key AS "key" FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${triggerId}
      AND fire_key IN (SELECT value FROM json_each(${encodeKeys(some.map((one) => one.fireKey))}))`;
  const done = new Set(fired.map((one) => one.key));
  return some.filter((one) => !done.has(one.fireKey));
});

const underHourlyCap = Effect.fn("SpaceTriggers.underHourlyCap")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const cap =
    trigger.action._tag === "agent_turn" ? MAX_AGENT_TURNS_PER_HOUR : MAX_NOTICES_PER_HOUR;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND status = 'ran'
      AND at >= ${now - HOUR_MS} AND at > ${trigger.startedAt}`;
  return (row?.n ?? 0) < cap;
});

/** Whether `more` agents may be woken now. One giving may name more than an hour holds, by itself. */
const agentsUnderCap = Effect.fn("SpaceTriggers.agentsUnderCap")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  more: number,
  now: number,
) {
  if (more === 0) return true;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND event_id IS NOT NULL
      AND at >= ${now - HOUR_MS} AND at > ${trigger.startedAt}`;
  const n = row?.n ?? 0;
  return n === 0 || n + more <= MAX_AGENT_TURNS_PER_HOUR;
});

export const activePerson = Effect.fn("SpaceTriggers.activePerson")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row !== undefined;
});

export const chatMembers = Effect.fn("SpaceTriggers.chatMembers")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_chats
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND archived_at IS NULL`;
  if (chat === undefined) return undefined;
  const members = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members
    WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  return members.map((one) => AvalonPersonId.make(one.personId));
});

export type DeliveryDeps = {
  readonly store: SpaceStore;
  readonly eventQueue: Option.Option<AvalonEventQueue["Service"]>;
};

export type FireCandidate = {
  readonly fireKey: string;
  readonly fact: Fact;
  readonly chain: ChainInfo;
  /** The save it came with, when what one save brought is told together. */
  readonly save?: string;
  /** What the change it came from keeps as its `via`. */
  readonly via?: string;
};

type Seen = {
  readonly title: string | undefined;
  readonly stage: string | undefined;
  readonly fields: Readonly<Record<string, string>>;
};

export const peopleIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((one) => typeof one === "string")
      : [];

/** Why someone who can open a record may still not hear who has it, by its own cell. */
const givenShut = (fact: RecordFact, cell: Raw | undefined, personId: string) => {
  const inIt = peopleIn(cell);
  return fact.given?.to.includes(personId) === true
    ? inIt.includes(personId)
      ? undefined
      : "can't see that it is theirs"
    : inIt.length > 0
      ? undefined
      : "can't see who has it";
};

/** What one person can read of a fact, or why it isn't theirs to be told. */
const seenBy = Effect.fn("SpaceTriggers.seenBy")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  company: Company,
  fact: Fact,
  now: string,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  if (fact._tag === "figure") {
    const answer = yield* store.figure(orgId, who, fact.ask);
    const value =
      answer === undefined ? undefined : figureNumber(answer.value, fact.when.currency, fact.home);
    if (value === undefined) return "can't open this number";
    if (value !== fact.value) return "sees this number differently";
    return { title: undefined, stage: undefined, fields: {} } satisfies Seen;
  }
  const row = yield* store.record(orgId, who, fact.recordId);
  if (row === undefined) return "can't open this record";
  const { when } = fact;
  if (when._tag === "stage" && row.stage === null) return "can't see its step";
  if (when._tag === "given") {
    const shut = givenShut(fact, row.cells[when.field], personId);
    if (shut !== undefined) return shut;
  }
  if (when._tag === "late") {
    const hits = yield* readLate({
      orgId,
      who,
      kind: when.kind,
      wait: when.wait,
      days: when.days,
      now,
      recordId: row.id,
    });
    if (!hits.some((hit) => hit.due === fact.due)) return "can't see that it is late";
  }
  const titles = yield* store.titles(orgId, who, [row.id]);
  const [shown] = yield* shownRows(store, orgId, who, company.c, [row]);
  return {
    title: titles.get(row.id) || undefined,
    stage: row.stage === null ? undefined : stageWord(company.c, row.kind, row.stage),
    fields: shown?.fields ?? {},
  } satisfies Seen;
});

/** The ones among many that one person may be told of: as `seenBy`, without reading each in full. */
const openTo = Effect.fn("SpaceTriggers.openTo")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  some: ReadonlyArray<FireCandidate>,
  now: string,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const ids = some.flatMap(({ fact }) => (fact._tag === "record" ? [fact.recordId] : []));
  const open = new Set((yield* store.titles(orgId, who, ids)).keys());
  const when = some[0]?.fact.when;
  if (when?._tag === "late") {
    const { kind, wait, days } = when;
    const hits = yield* readLate({ orgId, who, kind, wait, days, now });
    const late = new Set(hits.map((hit) => `${hit.recordId} ${hit.due}`));
    return some.filter(
      ({ fact }) => fact._tag === "record" && late.has(`${fact.recordId} ${fact.due}`),
    );
  }
  if (when?._tag === "stage")
    for (const id of open)
      if ((yield* store.record(orgId, who, id))?.stage == null) open.delete(id);
  if (when?._tag === "given")
    for (const { fact } of some)
      if (fact._tag === "record" && open.has(fact.recordId)) {
        const row = yield* store.record(orgId, who, fact.recordId);
        if (givenShut(fact, row?.cells[when.field], personId) !== undefined)
          open.delete(fact.recordId);
      }
  return some.filter(({ fact }) => fact._tag === "record" && open.has(fact.recordId));
});

/** Where words from outside the company came from, in every record these words quote. */
export const outsideBehind = Effect.fn("SpaceTriggers.outsideBehind")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  reader: AvalonPersonId,
  company: Company,
  { record }: FireContext,
) {
  const who = yield* store.who(orgId, { id: reader, owner: yield* ownerLevel(orgId, reader) });
  const row = record === undefined ? undefined : yield* store.record(orgId, who, record.id);
  return row === undefined ? [] : yield* outsideIn(store, orgId, who, namedIn(company.c, [row]));
});

/** Only what every one of them reads, in the same words. */
const inCommon = ([first, ...others]: ReadonlyArray<Seen>): Seen => ({
  title: others.every((one) => one.title === first?.title) ? first?.title : undefined,
  stage: others.every((one) => one.stage === first?.stage) ? first?.stage : undefined,
  fields: Object.fromEntries(
    Object.entries(first?.fields ?? {}).filter(([name, value]) =>
      others.every((one) => one.fields[name] === value),
    ),
  ),
});

/** Which of these everyone in `readers` may be told of, and what they all read, or why none. */
export const readAlike = Effect.fn("SpaceTriggers.readAlike")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  company: Company,
  readers: ReadonlyArray<AvalonPersonId>,
  facts: ReadonlyArray<FireCandidate>,
  moment: string,
) {
  let open = facts;
  if (facts.length > 1)
    for (const id of readers) open = yield* openTo(store, orgId, id, open, moment);
  if (open.length === 0) return "can't open any of them";
  if (open.length > 1) return { open, seen: undefined };
  const seen: Array<Seen> = [];
  for (const id of readers) {
    const one = yield* seenBy(store, orgId, id, company, open[0]!.fact, moment);
    if (typeof one === "string") return one;
    seen.push(one);
  }
  return { open, seen: inCommon(seen) };
});

const lateSays = ({ c }: Company, fact: RecordFact, one: string, today: string, locale: string) => {
  const due = fact.due ?? today;
  const day = formatDueDay(due, today, locale);
  const over = Math.round((Date.parse(today) - Date.parse(due.slice(0, 10))) / DAY_MS);
  const date = dateLabel(c, fact.when.kind, fact.wait);
  const of = date === undefined ? one : `“${date}” on ${one}`;
  if (over < 0 || (over === 0 && due.length === 10))
    return over === 0 ? `${of} is due today` : `${of} is due on ${day}`;
  return over < 2 ? `${of} is late (due ${day})` : `${of} is ${over} days late (due ${day})`;
};

/**
 * What happened to one thing, for a row in someone's bell: its name and what it is for are said
 * beside it. A day is a date, which stays true.
 */
const whatHappened = (
  { c }: Company,
  fact: RecordFact,
  /** Whoever reads it, and who gave it. */
  to: { readonly personId: string; readonly giver: string },
  today: string,
  locale: string,
) => {
  const { when } = fact;
  if (when._tag === "added") return `New ${kindOneWord(c, when.kind).toLowerCase()}`;
  if (when._tag === "stage") return stageWord(c, when.kind, when.stage);
  if (when._tag === "late") {
    const due = fact.due ?? today;
    const date = dateLabel(c, when.kind, fact.wait);
    const over = due.slice(0, 10) < today;
    const day = formatDueDay(due, today, locale);
    return date === undefined
      ? `${over ? "Was due" : "Due"} ${day}`
      : `${date} ${over ? "was due" : "is due"} ${day}`;
  }
  const field = c.kinds[when.kind]?.fields[when.field];
  if (fact.given?.to.includes(to.personId) !== true)
    return `Someone new under “${labelOf(when.field, field?.d)}”`;
  const back = fact.given.back.includes(to.personId);
  return field?.ty.t === "people"
    ? `${to.giver} put you ${back ? "back " : ""}on it`
    : `${to.giver} gave it ${back ? "back " : ""}to you`;
};

/** "Rhea gave you job “A”", to the agent it was given to. */
const givenTo = (
  { c }: Company,
  some: ReadonlyArray<FireCandidate>,
  seen: Seen | undefined,
  giver: string,
) => {
  const { when } = some[0]!.fact;
  if (when._tag !== "given") return "";
  const kind = kindOneWord(c, when.kind).toLowerCase();
  const what =
    some.length > 1
      ? `${some.length} ${kindManyWord(c, when.kind).toLowerCase()}`
      : seen?.title === undefined
        ? `a ${kind}`
        : `${kind} ${quoteLine(seen.title, TITLE_MAX)}`;
  const people = c.kinds[when.kind]?.fields[when.field]?.ty.t === "people";
  return `${giver} ${people ? "put you on" : "gave you"} ${what}`;
};

/** Many at once, as one line: how many of what. */
const manyContext = (
  company: Company,
  spaceName: string,
  some: ReadonlyArray<FireCandidate>,
  moment: string,
): FireContext & { readonly said: string } => {
  const { c } = company;
  const facts = some.flatMap(({ fact }) => (fact._tag === "record" ? [fact] : []));
  const { when } = facts[0]!;
  const many = kindManyWord(c, when.kind).toLowerCase();
  const over = (due = moment) => due < moment.slice(0, due.length);
  const late = facts.filter((fact) => over(fact.due)).length;
  const said =
    when._tag === "added"
      ? `${facts.length} new ${many}`
      : when._tag === "stage"
        ? `${facts.length} ${many} reached ${stageWord(c, when.kind, when.stage)}`
        : when._tag === "given"
          ? `${facts.length} ${many} have someone new under “${labelOf(when.field, c.kinds[when.kind]?.fields[when.field]?.d)}”`
          : `${facts.length} ${many} are ${late === facts.length ? "late" : late === 0 ? "due soon" : "late or due soon"}`;
  return {
    said,
    headline: `${spaceName}: ${said}.`,
    records: facts.map((fact) => fact.recordId),
  };
};

const BEHIND = 3;
/**
 * The records a count is of, as this person may open them, where the Space keeps a list of the same:
 * "Gloves, Masks and 2 more" says what is low, and "4, above 0" doesn't.
 */
const behindFigure = Effect.fn("SpaceTriggers.behindFigure")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  { c }: Company,
  personId: AvalonPersonId,
  figure: string,
) {
  const node = c.figures[figure]?.node;
  if (node?.op !== "agg" || node.fn !== "count" || node.where === undefined) return undefined;
  const { kind, where } = node;
  const list = c.lists.find((one) => one.kind === kind && Equal.equals(one.where, where));
  if (list === undefined) return undefined;
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const page = yield* store.list(orgId, who, { kind, list: list.id, size: BEHIND });
  if (page === undefined || page.rows.length === 0) return undefined;
  const titles = yield* store.titles(
    orgId,
    who,
    page.rows.map((row) => row.id),
  );
  const names = page.rows.map((row) => titles.get(row.id) || kindOneWord(c, kind));
  const left = page.count - names.length;
  return left > 0 ? `${names.join(", ")} and ${left} more` : listed(names);
});

/** "now ₹6,000 (went above ₹5,000)" */
const figureSays = ({ c }: Company, fact: Extract<Fact, { readonly _tag: "figure" }>) => {
  const said = (value: number) =>
    formatFigureValue(c, fact.ask.name, value, fact.when.currency, fact.home);
  return `${said(fact.value)}, ${fact.when.side} ${said(fact.when.threshold)}`;
};

const contextOf = (
  company: Company,
  spaceName: string,
  { fact }: FireCandidate,
  seen: Seen,
  today: string,
  locale: string,
): FireContext => {
  const { c } = company;
  if (fact._tag === "figure") {
    return {
      headline: `${spaceName}: ${figureLabel(c, fact.ask.name)} is ${figureSays(company, fact)}.`,
    };
  }
  const { when, recordId } = fact;
  const kind = kindOneWord(c, when.kind).toLowerCase();
  const one =
    seen.title === undefined ? `a ${kind}` : `${kind} ${quoteLine(seen.title, TITLE_MAX)}`;
  const said =
    when._tag === "added"
      ? seen.title === undefined
        ? `a new ${kind}`
        : `new ${one}`
      : when._tag === "stage"
        ? `${one} reached ${stageWord(c, when.kind, when.stage)}`
        : when._tag === "given"
          ? `${one} has someone new under “${labelOf(when.field, c.kinds[when.kind]?.fields[when.field]?.d)}”`
          : lateSays(company, fact, one, today, locale);
  return {
    headline: `${spaceName}: ${said}.`,
    record: { id: recordId, ...seen },
  };
};

/** What happened, in words for whoever reads `seen`: one thing, or many with their count. */
export const contextFor = Effect.fn("SpaceTriggers.contextFor")(function* (
  orgId: AvalonOrgId,
  company: Company,
  spaceName: string,
  some: ReadonlyArray<FireCandidate>,
  seen: Seen | undefined,
  moment: string,
  /** Who gave it, to the agent it was given to. */
  giver?: string,
) {
  const about =
    seen === undefined
      ? manyContext(company, spaceName, some, moment)
      : contextOf(
          company,
          spaceName,
          some[0]!,
          seen,
          moment.slice(0, 10),
          yield* textLocale(orgId),
        );
  const context: FireContext =
    giver === undefined
      ? about
      : { ...about, headline: `${spaceName}: ${givenTo(company, some, seen, giver)}.` };
  return context;
});

/** The chat an agent is asked in and everyone who reads it there, or why it can't be. */
const destinationOf = Effect.fn("SpaceTriggers.destination")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  action: Extract<DecodedTrigger["action"], { readonly _tag: "agent_turn" }>,
) {
  const sql = yield* SqlClient.SqlClient;
  const asked =
    action.agentId ?? (yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN }))?.agentId;
  if (asked === undefined) return "no agent looks after this company yet";
  const [lead] = yield* sql<{ agentId: string; ownerChatId: string }>`
    SELECT l.agent_id AS "agentId", l.owner_chat_id AS "ownerChatId"
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.agent_id = ${asked}
      AND a.role = 'lead' AND a.retired_at IS NULL AND a.paused_at IS NULL`;
  if (lead === undefined) return "that agent is paused or retired";
  const agentId = AvalonAgentId.make(lead.agentId);
  const chatId =
    action.chatId ??
    (yield* directChatWith(sql, orgId, trigger.madeBy, agentId)) ??
    AvalonChatId.make(lead.ownerChatId);
  const readers = yield* chatMembers(orgId, chatId);
  if (readers === undefined) return "that chat is no longer available";
  if (!readers.includes(trigger.madeBy)) return "the person who set this is no longer in that chat";
  return { chatId, readers, agentId };
});

/** Everyone a definition's `tell` means, by role or as each record names them, with what is theirs. */
const theyAre = Effect.fn("SpaceTriggers.theyAre")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  company: Company,
  trigger: DecodedTrigger,
  names: ReadonlyArray<string>,
  some: ReadonlyArray<FireCandidate>,
) {
  const holding = yield* store.holding(orgId);
  const theirs = new Map<AvalonPersonId, Array<FireCandidate>>();
  for (const candidate of some) {
    const { fact } = candidate;
    const fields = fact._tag === "record" ? company.c.kinds[fact.when.kind]?.fields : undefined;
    const row =
      fact._tag === "record" && names.some((name) => fields?.[name] !== undefined)
        ? yield* store.record(orgId, EVERYTHING, fact.recordId)
        : undefined;
    const { by, given, when } = fact._tag === "record" ? fact : {};
    const ids = names.flatMap((name): ReadonlyArray<string> => {
      // An owner who asked to hear of all of it hears of their own too.
      if (name === "me" && given === undefined) return [trigger.madeBy];
      const people =
        given !== undefined && when?._tag === "given" && when.field === name
          ? given.to
          : whoIs(name, { space: trigger.space, madeBy: trigger.madeBy, holding, row });
      return people.filter((person) => person !== by);
    });
    for (const id of new Set(ids)) {
      const person = AvalonPersonId.make(id);
      const had = theirs.get(person);
      if (had === undefined) theirs.set(person, [candidate]);
      else had.push(candidate);
    }
  }
  return theirs;
});

/** The Space's own reminder reaches whoever a late record waits on. */
const reminds = ({ fact }: FireCandidate, person: AvalonPersonId) =>
  fact._tag === "record" &&
  fact.when._tag === "late" &&
  (fact.when.days ?? 1) === 1 &&
  fact.holders?.includes(person) === true;

/**
 * One of each record: what reached a step twice between two looks is one thing to tell. Giving it to
 * two people in turn is two.
 */
const oncePerRecord = (some: ReadonlyArray<FireCandidate>) => [
  ...new Map(
    some.map((one) => [
      one.fact._tag === "record" && one.fact.given === undefined ? one.fact.recordId : one.fireKey,
      one,
    ]),
  ).values(),
];

/** Whom a trigger tells and what of it is theirs, or why it can tell nobody. */
const toldBy = Effect.fn("SpaceTriggers.toldBy")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  company: Company,
  trigger: DecodedTrigger,
  action: Exclude<DecodedTrigger["action"], { readonly _tag: "agent_turn" }>,
  some: ReadonlyArray<FireCandidate>,
) {
  if (action._tag === "tell_them")
    return yield* theyAre(store, orgId, company, trigger, action.who, some);
  if (action._tag === "tell_person")
    return (yield* activePerson(orgId, action.personId))
      ? new Map([[action.personId, some]])
      : "the recipient is no longer in the company";
  const members = yield* chatMembers(orgId, action.chatId);
  if (members === undefined) return "that chat is no longer available";
  if (!members.includes(trigger.madeBy)) return "the person who set this is no longer in that chat";
  return new Map(
    members.flatMap((id) => {
      const theirs = some.filter(
        ({ fact }) => id === trigger.madeBy || fact._tag === "figure" || fact.by !== id,
      );
      return theirs.length === 0 ? [] : [[id, theirs] as const];
    }),
  );
});

/**
 * Executes one firing of a trigger, for one thing or for many at once as one notice with the count:
 * loop protection, what everyone it reaches may read, the hourly limit, and once only. The news
 * or wake and the note that it ran are saved together or not at all, so trouble that passes fails
 * here and the next tick tries again. "limit" when it may do no more this hour.
 */
export const deliverFire = Effect.fn("SpaceTriggers.deliverFire")(function* (
  deps: DeliveryDeps,
  orgId: AvalonOrgId,
  company: Company,
  trigger: DecodedTrigger,
  spaceName: string,
  candidates: ReadonlyArray<FireCandidate>,
  /** The company's own time, "2026-12-22T10:00". */
  moment: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const { triggerId, action } = trigger;
  let left = yield* unfired(orgId, triggerId, candidates);
  /** One run to read, however many it was for. The others are only counted as dealt with. */
  const note = Effect.fnUntraced(function* (
    some: ReadonlyArray<FireCandidate>,
    status: StoredFireStatus,
    summary: string,
    ids: { readonly messageId?: string; readonly eventId?: string } = {},
  ) {
    const [first, ...others] = some;
    const { fireKey, fact } = first!;
    const chain: ChainInfo = {
      depth: Math.max(...some.map((one) => one.chain.depth)),
      triggers: [...new Set(some.flatMap((one) => one.chain.triggers))],
    };
    yield* recordFire({
      orgId,
      triggerId,
      fireKey,
      recordId: others.length === 0 && fact._tag === "record" ? fact.recordId : null,
      status,
      summary,
      ...ids,
      chain,
      at: now,
    });
    if (others.length > 0)
      yield* sql`INSERT INTO avalon_engine_trigger_fires
          (org_id, trigger_id, fire_key, status, summary, chain_depth, chain_json, at)
        SELECT ${orgId}, ${triggerId}, value, 'baseline', 'Told with others.', 0, '[]', ${now}
        FROM json_each(${encodeKeys(others.map((one) => one.fireKey))}) WHERE true
        ON CONFLICT (org_id, trigger_id, fire_key) DO NOTHING`;
  });
  const skip = (why: string) => Effect.as(note(left, "skipped", why), "done" as const);

  // Only a woken agent can change a Space again. A message to people ends there.
  if (action._tag === "agent_turn")
    for (const [why, some] of Map.groupBy(left, (one) => loopReason(triggerId, one.chain))) {
      if (why === undefined) continue;
      yield* note(some, "skipped", why);
      left = left.filter((one) => !some.includes(one));
    }
  if (left.length === 0) return "done" as const;
  if (!(yield* underHourlyCap(orgId, trigger, now))) return "limit" as const;
  const facts = oncePerRecord(left);
  const { fireKey } = left[0]!;
  const today = moment.slice(0, 10);
  const locale = yield* textLocale(orgId);
  const contextOfThese = (
    some: ReadonlyArray<FireCandidate>,
    seen: Seen | undefined,
    giver?: string,
  ) => contextFor(orgId, company, spaceName, some, seen, moment, giver);
  if (action._tag !== "agent_turn") {
    const late = isLateAgent(trigger);
    const them = late
      ? Map.groupBy(facts, ({ fact }) =>
          AvalonPersonId.make((fact._tag === "record" && fact.holders?.[0]) || ""),
        )
      : yield* toldBy(deps.store, orgId, company, trigger, action, facts);
    if (typeof them === "string") return yield* skip(`Skipped because ${them}.`);
    const [{ fact: first }] = facts as [FireCandidate, ...ReadonlyArray<FireCandidate>];
    const by =
      first._tag === "record" && (late || first.given !== undefined) ? first.by : undefined;
    const givers = facts.flatMap(({ fact }) => (fact._tag === "record" ? (fact.by ?? []) : []));
    const names = yield* peopleNames(orgId, [...new Set([...them.keys(), ...givers])]);
    const told: Array<{
      readonly personId: AvalonPersonId;
      readonly name: string;
      readonly open: ReadonlyArray<FireCandidate>;
      readonly seen: Seen | undefined;
      readonly why?: string;
    }> = [];
    const not: Array<string> = [];
    const asked: Array<{
      readonly name: string;
      readonly agentId: AvalonAgentId;
      readonly chatId: AvalonChatId;
      readonly by: AvalonPersonId;
      readonly open: ReadonlyArray<FireCandidate>;
      readonly says: FireContext;
    }> = [];
    const agents =
      by === undefined ? new Set<string>() : yield* agentsAmong(orgId, [...them.keys()]);
    const here = late ? yield* agentsHere(orgId) : new Map<string, null>();
    let reminded = false;
    const hears = Effect.fnUntraced(function* (
      personId: AvalonPersonId,
      name: string,
      theirs: ReadonlyArray<FireCandidate>,
      why?: string,
    ) {
      const open =
        theirs.length === 1 ? theirs : yield* openTo(deps.store, orgId, personId, theirs, moment);
      const seen =
        open.length === 0
          ? "can't open any of them"
          : open.length === 1
            ? yield* seenBy(deps.store, orgId, personId, company, open[0]!.fact, moment)
            : undefined;
      if (typeof seen === "string") not.push(`${name} ${seen}`);
      else told.push({ personId, name, open, seen, ...(why === undefined ? {} : { why }) });
    });
    for (const [personId, all] of them) {
      if (by !== undefined && (late || agents.has(personId))) {
        const agentId = AvalonAgentId.make(personId);
        const giver = { id: AvalonPersonId.make(by), name: names.get(by) ?? "Someone" };
        const name = names.get(personId) ?? "The agent";
        /** What is late is never left with nobody: whoever gave it hears of it instead. */
        const unasked = Effect.fnUntraced(function* (
          some: ReadonlyArray<FireCandidate>,
          why: string,
          short = "couldn't take it up",
        ) {
          not.push(why);
          if (late) yield* hears(giver.id, giver.name, some, `${name} ${short}`);
        });
        if (late && !agents.has(personId)) {
          const state = `is ${here.get(personId) ?? "unavailable"}`;
          yield* unasked(all, `${name} ${state}`, state);
          continue;
        }
        // What it took on in its own turn it is already doing.
        const given: Array<FireCandidate> = [];
        const looped: Array<FireCandidate> = [];
        for (const one of all) {
          if ((yield* writerAgent(orgId, one.via)) === agentId) continue;
          if (
            one.chain.depth > MAX_CHAIN_DEPTH ||
            one.chain.triggers.includes(wokenKey(triggerId, agentId))
          )
            looped.push(one);
          else given.push(one);
        }
        if (looped.length > 0)
          yield* unasked(
            looped,
            `${name} was already woken by this work, which would go round in a loop`,
          );
        if (given.length === 0) continue;
        const where = yield* askedIn(orgId, giver, agentId, now);
        const alike = yield* readAlike(deps.store, orgId, company, [giver.id], given, moment);
        if (where.chatId === undefined) yield* unasked(given, `${name} ${where.why}`);
        else if (typeof alike === "string")
          not.push(`${giver.name} can't open what ${name} was given`);
        else {
          const { open, seen } = alike;
          const says = yield* contextOfThese(open, seen, late ? undefined : giver.name);
          asked.push({ name, agentId, chatId: where.chatId, by: giver.id, open, says });
        }
        continue;
      }
      const theirs = all.filter((one) => !reminds(one, personId));
      reminded ||= theirs.length < all.length;
      if (theirs.length === 0 || !(yield* activePerson(orgId, personId))) continue;
      yield* hears(personId, names.get(personId) ?? "Someone", theirs);
    }
    const missed = not.length === 0 ? "" : ` Not told: ${not.join("; ")}.`;
    if (told.length === 0 && asked.length === 0)
      return yield* skip(
        missed === ""
          ? reminded
            ? "The app's own reminder tells them."
            : "Nobody to tell."
          : `Nobody was told.${missed}`,
      );
    if (!(yield* agentsUnderCap(orgId, trigger, asked.length, now))) return "agents" as const;
    const { headline } =
      told.length === 0
        ? asked[0]!.says
        : yield* contextOfThese(facts, facts.length === 1 ? told[0]!.seen : undefined);
    const whom = [...told, ...asked].map(({ name, open }) =>
      open.length === facts.length ? name : `${name} (${open.length} of them)`,
    );
    const say = action.say?.trim();
    // Words of the owner's own are never lost to another trigger's row about the same thing.
    const about = (what: string) => (say ? `${what}:${triggerId}` : what);
    const giverOf = (fact: Fact) =>
      (fact._tag === "record" && fact.by !== undefined ? names.get(fact.by) : undefined) ??
      "Someone";
    const behind = new Map<string, string>();
    for (const { personId, open } of told)
      for (const { fact } of open)
        if (fact._tag === "figure") {
          const names = yield* behindFigure(deps.store, orgId, company, personId, fact.ask.name);
          if (names !== undefined) behind.set(`${personId} ${fact.ask.name}`, names);
        }
    const newsFor = ({ personId, open, why }: (typeof told)[number]): Array<News> => {
      const lineOf = (what: string) => [say, why, what].filter(Boolean).join(" · ");
      const id = `space-trig:${triggerId}:`;
      if (open.length > ONE_BY_ONE) {
        const { said, records } = manyContext(company, spaceName, open, moment);
        const givers = new Set(open.map(({ fact }) => giverOf(fact)));
        const theirs = open.every(
          ({ fact }) => fact._tag === "record" && fact.given?.to.includes(personId) === true,
        );
        const { when } = open[0]!.fact;
        const many = when._tag === "figure" ? "" : kindManyWord(company.c, when.kind).toLowerCase();
        const title = theirs
          ? `${listed([...givers])} gave you ${open.length} ${many}`
          : said.charAt(0).toUpperCase() + said.slice(1);
        return [
          {
            id: `${id}${open[0]!.fireKey}`,
            about: about(`${when._tag}:${shortHash((records ?? []).toSorted().join(), 32)}`),
            title,
            line: lineOf(spaceName),
            records: records ?? [],
            to: { _tag: "space", space: trigger.space },
          },
        ];
      }
      return open.map(({ fact, fireKey }) =>
        fact._tag === "record"
          ? {
              id: `${id}${fireKey}`,
              about: about(`${fact.recordId}:${fact.when._tag}`),
              title: kindOneWord(company.c, fact.when.kind),
              line: lineOf(
                whatHappened(company, fact, { personId, giver: giverOf(fact) }, today, locale),
              ),
              records: [fact.recordId],
            }
          : {
              id: `${id}${fireKey}`,
              about: `${triggerId}:figure`,
              title: figureLabel(company.c, fact.ask.name),
              line: lineOf(
                `${spaceName} · ${behind.get(`${personId} ${fact.ask.name}`) ?? figureSays(company, fact)}`,
              ),
              figure: fact.ask,
              to: { _tag: "space", space: trigger.space },
            },
      );
    };
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          for (const one of told)
            yield* tell({ orgId, personId: one.personId, news: newsFor(one) });
          for (const { agentId, chatId, by: personId, open } of asked) {
            const key = `${fireKey}:${agentId}`;
            const eventId = yield* queueWake({
              queue: deps.eventQueue,
              orgId,
              trigger,
              fireKey: key,
              agentId,
              chatId,
              personId,
              instruction: late ? LATE : GIVEN,
              facts: open.map((one) => one.fact),
              at: now,
            });
            // What it does next is traced back here (`traceChain`), one row for each agent.
            yield* note([{ ...open[0]!, fireKey: key }], "baseline", "Told with others.", {
              eventId,
            });
          }
          yield* note(left, "ran", `${headline} Told ${listed(whom)}.${missed}`);
        }),
      )
      .pipe(
        Effect.catchIf(isRefusal, (error) =>
          Effect.logWarning("Space trigger was refused", {
            orgId,
            triggerId,
            error: String(error),
          }).pipe(Effect.andThen(note(left, "failed", "Could not deliver the notice."))),
        ),
      );
    return "done" as const;
  }
  const to = yield* destinationOf(orgId, trigger, action);
  if (typeof to === "string") return yield* skip(`Skipped because ${to}.`);
  const alike = yield* readAlike(deps.store, orgId, company, to.readers, facts, moment);
  if (typeof alike === "string")
    return yield* skip(`Skipped because someone in that chat ${alike}.`);
  const { open, seen } = alike;
  const shut = facts.length - open.length;
  const missed = shut === 0 ? "" : ` ${shut} more left out: someone in that chat can't open them.`;

  const ctx = yield* contextOfThese(open, seen);
  const wake = Effect.fnUntraced(function* (agentId: AvalonAgentId, say: string) {
    const eventId = yield* queueWake({
      queue: deps.eventQueue,
      orgId,
      trigger,
      fireKey,
      agentId,
      chatId: to.chatId,
      personId: trigger.madeBy,
      instruction: ownersInstruction(trigger.name, say),
      facts: open.map((one) => one.fact),
      at: now,
    });
    yield* note(left, "ran", `${ctx.headline} Asked the agent.${missed}`, { eventId });
  });
  yield* sql.withTransaction(wake(to.agentId, action.say)).pipe(
    Effect.catchIf(isRefusal, (error) =>
      Effect.logWarning("Space trigger was refused", {
        orgId,
        triggerId,
        error: String(error),
      }).pipe(Effect.andThen(note(left, "failed", "Could not queue the agent turn."))),
    ),
  );
  return "done" as const;
});
