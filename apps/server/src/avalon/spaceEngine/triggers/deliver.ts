import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonEngineTriggerWhen,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { DAY_MS, HOUR_MS } from "../../durations.ts";
import {
  AvalonEventQueue,
  AvalonEventQueueConflict,
  AvalonEventQueueRetiredAgent,
  AvalonEventQueueUnknownAgent,
  AvalonEventQueueUnknownEvent,
} from "../../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { stampNotice } from "../../lead/OutsideContent.ts";
import { holderChat } from "../../pulse/holderNotice.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { cutLine, quoteLine } from "../../text.ts";
import { keepNoticeNames } from "../../chat/messageLinks.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { outsideIn } from "../build/outside.ts";
import { namedIn, shownRows } from "../build/records.ts";
import { listed } from "../build/words.ts";
import { figureLabel, labelOf } from "../service/words.ts";
import type { Company, FigureAsk, Raw, SpaceStore } from "../types.ts";
import { peopleNames } from "../store/titles.ts";
import { EVERYTHING } from "../waits/query.ts";
import { formatDueDay, SHOWN } from "../waits/tell.ts";
import { agentsAmong, askedIn, queueWake, writerAgent } from "./askAgent.ts";
import {
  GIVEN,
  figureNumber,
  formatAgentPrompt,
  formatFigureValue,
  formatNoticeBody,
  kindManyWord,
  kindOneWord,
  ownersInstruction,
  stageWord,
  TITLE_MAX,
  type FireContext,
} from "./evaluate.ts";
import { readLate } from "./late.ts";
import { dateLabel } from "./say.ts";
import { decodeChain, encodeChain, type DecodedTrigger, type StoredFireStatus } from "./schema.ts";
import { whoIs } from "./them.ts";

/**
 * How far one agent turn may lead to another through Spaces. What a woken agent changes waits for a
 * tap (`triggerMaker`), so this holds only for a turn a person joined.
 */
export const MAX_CHAIN_DEPTH = 2;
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
export const isRefusal = (error: unknown) =>
  isQueueRefusal(error) || (isChatError(error) && error.reason !== "unavailable");

export type ChainInfo = {
  readonly depth: number;
  readonly triggers: ReadonlyArray<string>;
};

export const emptyChain: ChainInfo = { depth: 0, triggers: [] };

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
    chainDepth: number;
    chainJson: string;
  }>`SELECT f.trigger_id AS "triggerId", f.chain_depth AS "chainDepth", f.chain_json AS "chainJson"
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
    const prev = Option.getOrElse(decodeChain(row.chainJson), () => []);
    for (const id of prev) triggers.add(id);
  }
  return { depth: maxDepth, triggers: [...triggers] };
});

export const loopReason = (triggerId: string, chain: ChainInfo): string | undefined => {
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

/** Resolves a person's active direct chat with any live lead (chief of staff preferred). */
export const personDirectChat = Effect.fn("SpaceTriggers.personDirectChat")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead !== undefined) {
    const direct = yield* directChatWith(sql, orgId, personId, lead.agentId);
    if (direct !== undefined) return direct;
  }
  const [fallback] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId"
    FROM avalon_chats c
    JOIN avalon_chat_members pm ON pm.org_id = c.org_id AND pm.chat_id = c.chat_id
      AND pm.principal_kind = 'person' AND pm.person_id = ${personId} AND pm.left_at IS NULL
    JOIN avalon_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN avalon_agents a ON a.org_id = am.org_id AND a.agent_id = am.agent_id AND a.retired_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
    ORDER BY c.created_at, c.chat_id LIMIT 1`;
  return fallback === undefined ? undefined : AvalonChatId.make(fallback.chatId);
});

const activePerson = Effect.fn("SpaceTriggers.activePerson")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row !== undefined;
});

const chatMembers = Effect.fn("SpaceTriggers.chatMembers")(function* (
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
  readonly chatService: Option.Option<AvalonChatService["Service"]>;
  readonly chatRepo: Option.Option<AvalonChatRepository["Service"]>;
  readonly chatHub: Option.Option<AvalonChatHub["Service"]>;
  readonly eventQueue: Option.Option<AvalonEventQueue["Service"]>;
};

export const postSystemNotice = Effect.fn("SpaceTriggers.postSystemNotice")(function* (
  deps: DeliveryDeps,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  body: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`SELECT 1 FROM avalon_messages
    WHERE org_id = ${orgId} AND message_id = ${messageId} LIMIT 1`;
  if (existing.length > 0) return;
  if (Option.isSome(deps.chatService)) {
    yield* deps.chatService.value.notice({ orgId, chatId, messageId, body, audience: "chat" });
    return;
  }
  if (Option.isNone(deps.chatRepo))
    return yield* new AvalonChatError({ reason: "unavailable", message: "Chats are unavailable." });
  const message = yield* deps.chatRepo.value.insertMessage({
    orgId,
    chatId,
    audience: "chat",
    messageId,
    author: { _tag: "system" },
    kind: "system",
    body,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: DateTime.formatIso(DateTime.makeUnsafe(at)),
    editedAt: null,
  });
  if (Option.isSome(deps.chatHub))
    yield* sql.afterCommit(deps.chatHub.value.publish({ type: "message.posted", orgId, message }));
});

/** What happened, in the trigger's own terms. Words are written later, for whoever reads them. */
export type Fact =
  | {
      readonly _tag: "record";
      readonly recordId: string;
      readonly when: Exclude<AvalonEngineTriggerWhen, { readonly _tag: "figure" }>;
      /** For a late record: the date it is late against, whom it waits on, and by which wait. */
      readonly due?: string;
      readonly holders?: ReadonlyArray<string>;
      readonly wait?: string;
      /** Whose change it was. Who did something isn't told of it. */
      readonly by?: string;
      /** Whom it put in the field, and those among them who had it or added it before. */
      readonly given?: { readonly to: ReadonlyArray<string>; readonly back: ReadonlyArray<string> };
    }
  | {
      readonly _tag: "figure";
      readonly ask: FigureAsk;
      readonly when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "figure" }>;
      readonly value: number;
      readonly home: string;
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
type RecordFact = Extract<Fact, { readonly _tag: "record" }>;

type Seen = {
  readonly title: string | undefined;
  readonly stage: string | undefined;
  readonly fields: Readonly<Record<string, string>>;
};

/** Why someone who can open a record may still not hear who has it, by its own cell. */
const givenShut = (fact: RecordFact, cell: Raw | undefined, personId: string) => {
  const inIt = typeof cell === "string" ? [cell] : Array.isArray(cell) ? cell : [];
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

const titlesFor = Effect.fn("SpaceTriggers.titlesFor")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  some: ReadonlyArray<FireCandidate>,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const ids = some.flatMap(({ fact }) => (fact._tag === "record" ? [fact.recordId] : []));
  return yield* store.titles(orgId, who, ids);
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

/** Where words from outside the company in this record came from, read as its maker. */
const outsideBehind = Effect.fn("SpaceTriggers.outsideBehind")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  maker: AvalonPersonId,
  company: Company,
  fact: Fact,
) {
  if (fact._tag === "figure") return [];
  const who = yield* store.who(orgId, { id: maker, owner: yield* ownerLevel(orgId, maker) });
  const row = yield* store.record(orgId, who, fact.recordId);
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

const lateSays = (
  { c }: Company,
  fact: Extract<Fact, { readonly _tag: "record" }>,
  one: string,
  today: string,
  locale: string,
) => {
  const due = fact.due ?? today;
  const day = formatDueDay(due, today, locale);
  const over = Math.round((Date.parse(today) - Date.parse(due.slice(0, 10))) / DAY_MS);
  const date = dateLabel(c, fact.when.kind, fact.wait);
  const of = date === undefined ? one : `“${date}” on ${one}`;
  if (over < 0 || (over === 0 && due.length === 10))
    return over === 0 ? `${of} is due today` : `${of} is due on ${day}`;
  return over < 2 ? `${of} is late (due ${day})` : `${of} is ${over} days late (due ${day})`;
};

/** Whoever it is written to by name, who gave it, and what each is called to them. */
type Given = {
  readonly to: string;
  readonly giver: string;
  readonly titles: ReadonlyMap<string, string>;
};

/** "Rhea gave you 2 jobs: “A” and “B”", or for anyone else only that someone has them. */
const givenSays = (
  { c }: Company,
  when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "given" }>,
  facts: ReadonlyArray<RecordFact>,
  what: string,
  given: Given | undefined,
) => {
  const field = c.kinds[when.kind]?.fields[when.field];
  if (given === undefined || !facts.every((fact) => fact.given?.to.includes(given.to)))
    return `${what} ${facts.length === 1 ? "has" : "have"} someone new under “${labelOf(when.field, field?.d)}”`;
  const { to, giver, titles } = given;
  const back = facts.every((fact) => fact.given?.back.includes(to));
  const did =
    field?.ty.t === "people"
      ? `put you ${back ? "back " : ""}on ${what}`
      : back
        ? `gave ${what} back to you`
        : `gave you ${what}`;
  const named = facts.flatMap((fact) => titles.get(fact.recordId) || []);
  const rest = facts.length - SHOWN;
  const which =
    facts.length === 1 || named.length < facts.length
      ? ""
      : `: ${listed([...named.slice(0, SHOWN).map((title) => quoteLine(title, TITLE_MAX)), ...(rest > 0 ? [`${rest} more`] : [])])}`;
  return `${giver} ${did}${which}`;
};

/**
 * Many at once, as one line: how many, and which only to someone they were given to, so it is the
 * same for all others who open them.
 */
const manyContext = (
  company: Company,
  spaceName: string,
  some: ReadonlyArray<FireCandidate>,
  moment: string,
  given: Given | undefined,
): FireContext => {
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
          ? givenSays(company, when, facts, `${facts.length} ${many}`, given)
          : `${facts.length} ${many} are ${late === facts.length ? "late" : late === 0 ? "due soon" : "late or due soon"}`;
  const names = facts.flatMap(({ recordId }) => {
    const title = given?.titles.get(recordId);
    return title === undefined ? [] : [{ text: cutLine(title, TITLE_MAX), key: recordId }];
  });
  return {
    headline: `${spaceName}: ${said}.`,
    records: facts.map((fact) => fact.recordId),
    names: names.slice(0, SHOWN),
  };
};

const contextOf = (
  company: Company,
  spaceName: string,
  { fact }: FireCandidate,
  seen: Seen,
  today: string,
  locale: string,
  given: Given | undefined,
): FireContext => {
  const { c } = company;
  if (fact._tag === "figure") {
    const { when } = fact;
    const said = (value: number) =>
      formatFigureValue(c, fact.ask.name, value, when.currency, fact.home);
    const way = when.side === "above" ? "went above" : "dropped below";
    return {
      headline: `${spaceName}: ${figureLabel(c, fact.ask.name)} is now ${said(fact.value)} (${way} ${said(when.threshold)}).`,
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
          ? givenSays(company, when, [fact], one, given)
          : lateSays(company, fact, one, today, locale);
  return {
    headline: `${spaceName}: ${said}.`,
    record: { id: recordId, ...seen },
    ...(seen.title === undefined
      ? {}
      : { names: [{ text: cutLine(seen.title, TITLE_MAX), key: recordId }] }),
  };
};

/** The chat a trigger speaks in and everyone who reads it there, or why it can't. */
const destinationOf = Effect.fn("SpaceTriggers.destination")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
) {
  const sql = yield* SqlClient.SqlClient;
  const action = trigger.action as Exclude<typeof trigger.action, { readonly _tag: "tell_them" }>;
  if (action._tag === "tell_person") {
    if (!(yield* activePerson(orgId, action.personId)))
      return "the recipient is no longer in the company";
    const chatId = yield* personDirectChat(orgId, action.personId);
    if (chatId === undefined) return "the recipient has no active direct chat";
    return { chatId, readers: [action.personId], agentId: undefined };
  }
  let chatId = action.chatId;
  let agentId: AvalonAgentId | undefined;
  if (action._tag === "agent_turn") {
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
    agentId = AvalonAgentId.make(lead.agentId);
    chatId ??=
      (yield* directChatWith(sql, orgId, trigger.madeBy, agentId)) ??
      AvalonChatId.make(lead.ownerChatId);
  }
  const readers = chatId === undefined ? undefined : yield* chatMembers(orgId, chatId);
  if (chatId === undefined || readers === undefined) return "that chat is no longer available";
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

/**
 * Executes one firing of a trigger, for one thing or for many at once as one notice with the count:
 * loop protection, what everyone it reaches may read, the hourly limit, and once only. The message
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
  const contextFor = (some: ReadonlyArray<FireCandidate>, seen: Seen | undefined, given?: Given) =>
    seen === undefined
      ? manyContext(company, spaceName, some, moment, given)
      : contextOf(company, spaceName, some[0]!, seen, today, locale, given);
  const outsideOf = (some: ReadonlyArray<FireCandidate>) =>
    some.length === 1
      ? outsideBehind(deps.store, orgId, trigger.madeBy, company, some[0]!.fact)
      : Effect.succeed([]);
  if (action._tag === "tell_them") {
    const { say } = action;
    const them = yield* theyAre(deps.store, orgId, company, trigger, action.who, facts);
    const [{ fact: first }] = facts as [FireCandidate, ...ReadonlyArray<FireCandidate>];
    const by = first._tag === "record" && first.given !== undefined ? first.by : undefined;
    const names = yield* peopleNames(orgId, [...them.keys(), ...(by === undefined ? [] : [by])]);
    const told: Array<{
      readonly name: string;
      readonly chatId: AvalonChatId;
      readonly open: ReadonlyArray<FireCandidate>;
      readonly seen: Seen | undefined;
      readonly outside: ReadonlyArray<string>;
      readonly given: Given | undefined;
    }> = [];
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    const not: Array<string> = [];
    const asked: Array<{
      readonly name: string;
      readonly agentId: AvalonAgentId;
      readonly chatId: AvalonChatId;
      readonly by: AvalonPersonId;
      readonly open: ReadonlyArray<FireCandidate>;
      readonly about: FireContext;
      readonly outside: ReadonlyArray<string>;
    }> = [];
    const agents =
      by === undefined ? new Set<string>() : yield* agentsAmong(orgId, [...them.keys()]);
    let reminded = false;
    for (const [id, all] of them) {
      if (by !== undefined && agents.has(id)) {
        const agentId = AvalonAgentId.make(id);
        const giver = { id: AvalonPersonId.make(by), name: names.get(by) ?? "Someone" };
        const name = names.get(id) ?? "The agent";
        // What it took on in its own turn it is already doing.
        const given: Array<FireCandidate> = [];
        for (const one of all)
          if (one.chain.depth <= MAX_CHAIN_DEPTH && (yield* writerAgent(orgId, one.via)) !== id)
            given.push(one);
        if (given.length === 0) continue;
        const where = yield* askedIn(orgId, giver, agentId, now);
        const open = yield* openTo(deps.store, orgId, giver.id, given, moment);
        const seen =
          open.length === 1
            ? yield* seenBy(deps.store, orgId, giver.id, company, open[0]!.fact, moment)
            : undefined;
        if (where.chatId === undefined) not.push(`${name} ${where.why}`);
        else if (open.length === 0 || typeof seen === "string")
          not.push(`${giver.name} can't open what ${name} was given`);
        else {
          const titles = yield* titlesFor(deps.store, orgId, giver.id, open);
          asked.push({
            name,
            agentId,
            chatId: where.chatId,
            by: giver.id,
            open,
            about: contextFor(open, seen, { to: id, giver: giver.name, titles }),
            outside: yield* outsideOf(open),
          });
        }
        continue;
      }
      const theirs = all.filter((one) => !reminds(one, id));
      reminded ||= theirs.length < all.length;
      if (theirs.length === 0 || !(yield* activePerson(orgId, id))) continue;
      const name = names.get(id) ?? "Someone";
      const open =
        theirs.length === 1 ? theirs : yield* openTo(deps.store, orgId, id, theirs, moment);
      const seen =
        open.length === 0
          ? "can't open any of them"
          : open.length === 1
            ? yield* seenBy(deps.store, orgId, id, company, open[0]!.fact, moment)
            : undefined;
      const chatId =
        typeof seen === "string"
          ? undefined
          : ((yield* personDirectChat(orgId, id)) ??
            (lead === undefined ? undefined : yield* holderChat(orgId, id, lead.agentId)));
      if (typeof seen === "string") not.push(`${name} ${seen}`);
      else if (chatId === undefined) not.push(`${name} has no direct chat yet`);
      else {
        const given =
          by === undefined
            ? undefined
            : {
                to: id,
                giver: names.get(by) ?? "Someone",
                titles: yield* titlesFor(deps.store, orgId, id, open),
              };
        told.push({ name, chatId, open, seen, outside: yield* outsideOf(open), given });
      }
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
    const { headline } =
      told.length === 0
        ? asked[0]!.about
        : contextFor(facts, facts.length === 1 ? told[0]!.seen : undefined);
    const whom = [...told, ...asked].map(({ name, open }) =>
      open.length === facts.length ? name : `${name} (${open.length} of them)`,
    );
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          for (const { chatId, open, seen, outside, given } of told) {
            const messageId = AvalonMessageId.make(
              `space-trig:${shortHash(`${orgId}\0${triggerId}\0${fireKey}\0${chatId}`, 32)}`,
            );
            const about = contextFor(open, seen, given);
            const body = formatNoticeBody(about, say);
            yield* keepNoticeNames(orgId, messageId, about.names ?? []);
            yield* postSystemNotice(deps, orgId, chatId, messageId, body, now);
            yield* stampNotice(orgId, messageId, outside);
          }
          for (const { agentId, chatId, by: personId, open, about, outside } of asked) {
            const key = `${fireKey}:${agentId}`;
            const eventId = yield* queueWake({
              queue: deps.eventQueue,
              orgId,
              trigger,
              fireKey: key,
              agentId,
              chatId,
              personId,
              what: formatAgentPrompt(GIVEN, about),
              about,
              spaceName,
              outside,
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
  const to = yield* destinationOf(orgId, trigger);
  if (typeof to === "string") return yield* skip(`Skipped because ${to}.`);
  const reader = action._tag === "tell_person" ? "the recipient" : "someone in that chat";
  let open: ReadonlyArray<FireCandidate> = facts;
  if (facts.length > 1)
    for (const id of to.readers) open = yield* openTo(deps.store, orgId, id, open, moment);
  if (open.length === 0) return yield* skip(`Skipped because ${reader} can't open any of them.`);
  const seen: Array<Seen> = [];
  if (open.length === 1)
    for (const id of to.readers) {
      const one = yield* seenBy(deps.store, orgId, id, company, open[0]!.fact, moment);
      if (typeof one === "string") return yield* skip(`Skipped because ${reader} ${one}.`);
      seen.push(one);
    }
  const shut = facts.length - open.length;
  const missed = shut === 0 ? "" : ` ${shut} more left out: ${reader} can't open them.`;

  const ctx = contextFor(open, open.length === 1 ? inCommon(seen) : undefined);
  const outside = yield* outsideOf(open);
  const tell = Effect.gen(function* () {
    const messageId = AvalonMessageId.make(
      `space-trig:${shortHash(`${orgId}\0${triggerId}\0${fireKey}`, 32)}`,
    );
    const body = formatNoticeBody(ctx, action.say);
    yield* keepNoticeNames(orgId, messageId, ctx.names ?? []);
    yield* postSystemNotice(deps, orgId, to.chatId, messageId, body, now);
    yield* stampNotice(orgId, messageId, outside);
    yield* note(left, "ran", `${ctx.headline}${missed}`, { messageId });
  });
  const wake = Effect.fnUntraced(function* (agentId: AvalonAgentId, say: string) {
    const eventId = yield* queueWake({
      queue: deps.eventQueue,
      orgId,
      trigger,
      fireKey,
      agentId,
      chatId: to.chatId,
      personId: trigger.madeBy,
      what: formatAgentPrompt(ownersInstruction(trigger.name, say), ctx),
      about: ctx,
      spaceName,
      outside,
      at: now,
    });
    yield* note(left, "ran", `${ctx.headline} Asked the agent.${missed}`, { eventId });
  });
  const send =
    action._tag === "agent_turn" && to.agentId !== undefined ? wake(to.agentId, action.say) : tell;
  yield* sql.withTransaction(send).pipe(
    Effect.catchIf(isRefusal, (error) =>
      Effect.logWarning("Space trigger was refused", {
        orgId,
        triggerId,
        error: String(error),
      }).pipe(
        Effect.andThen(
          note(
            left,
            "failed",
            action._tag === "agent_turn"
              ? "Could not queue the agent turn."
              : "Could not deliver the notice.",
          ),
        ),
      ),
    ),
  );
  return "done" as const;
});
