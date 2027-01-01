import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { tell, type News } from "../../bell/bell.ts";
import {
  type AvalonEventQueue,
  AvalonEventQueueConflict,
  AvalonEventQueueRetiredAgent,
  AvalonEventQueueUnknownAgent,
  AvalonEventQueueUnknownEvent,
} from "../../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { shortHash } from "../../shortHash.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { stoppedFor } from "../../pulse/unread.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { listed } from "../build/words.ts";
import { figureLabel } from "../service/words.ts";
import type { Company, SpaceStore } from "../types.ts";
import { peopleNames } from "../store/titles.ts";
import { validZone } from "../../triggers/quietHold.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { EVERYTHING } from "../waits/query.ts";
import { agentsAmong, askedIn, queueWake, writerAgent } from "./askAgent.ts";
import {
  GIVEN,
  LATE,
  kindManyWord,
  kindOneWord,
  ownersInstruction,
  type FireContext,
} from "./evaluate.ts";
import type { Fact } from "./facts.ts";
import { behindFigure, contextFor, figureSays, manyContext, whatHappened } from "./happened.ts";
import { agentsHere, isLateAgent } from "./lateAgent.ts";
import {
  agentsUnderCap,
  encodeKeys,
  loopReason,
  MAX_CHAIN_DEPTH,
  ONE_BY_ONE,
  recordFire,
  underHourlyCap,
  unfired,
  wokenKey,
  type ChainInfo,
} from "./limits.ts";
import {
  activePerson,
  chatMembers,
  openTo,
  readAlike,
  seenBy,
  type FireCandidate,
  type Seen,
} from "./readers.ts";
import type { DecodedTrigger, StoredFireStatus } from "./schema.ts";
import { whoIs } from "./them.ts";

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

const CHAT_GONE = "Its chat is no longer available.";
const MAKER_NOT_THERE = "The person who set this is no longer in its chat.";

export type DeliveryDeps = {
  readonly store: SpaceStore;
  readonly eventQueue: Option.Option<AvalonEventQueue["Service"]>;
};

/**
 * The chat an agent is asked in and everyone who reads it there. Undefined while no agent can take
 * it; the reason once it never can again.
 */
const destinationOf = Effect.fn("SpaceTriggers.destination")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  action: Extract<DecodedTrigger["action"], { readonly _tag: "agent_turn" }>,
) {
  const sql = yield* SqlClient.SqlClient;
  const asked =
    action.agentId ?? (yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN }))?.agentId;
  if (asked === undefined) return undefined;
  const [lead] = yield* sql<{ agentId: string; ownerChatId: string; paused: number }>`
    SELECT l.agent_id AS "agentId", l.owner_chat_id AS "ownerChatId",
      a.paused_at IS NOT NULL AS paused
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.agent_id = ${asked}
      AND a.role = 'lead' AND a.retired_at IS NULL`;
  if (lead === undefined) return "Its agent has been retired.";
  if (lead.paused === 1) return undefined;
  const agentId = AvalonAgentId.make(lead.agentId);
  const chatId =
    action.chatId ??
    (yield* directChatWith(sql, orgId, trigger.madeBy, agentId)) ??
    AvalonChatId.make(lead.ownerChatId);
  const readers = yield* chatMembers(orgId, chatId);
  if (readers === undefined) return CHAT_GONE;
  if (!readers.includes(trigger.madeBy)) return MAKER_NOT_THERE;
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

/** Without the late records this person holds and stopped reading reminders about (`unread.ts`). */
const stillRead = Effect.fn("SpaceTriggers.stillRead")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  some: ReadonlyArray<FireCandidate>,
  now: number,
) {
  const isTheirs = ({ fact }: FireCandidate) =>
    fact._tag === "record" && fact.when._tag === "late" && fact.holders?.includes(person) === true;
  if (!some.some(isTheirs)) return some;
  const stopped = yield* stoppedFor(orgId, person, now);
  return some.filter(
    (one) =>
      one.fact._tag !== "record" ||
      !isTheirs(one) ||
      stopped(one.fact.recordId, one.fact.due) === undefined,
  );
});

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

/** Whom a trigger tells and what of it is theirs, or why it can never tell them again. */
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
      : "Whoever it tells is no longer in the company.";
  const members = yield* chatMembers(orgId, action.chatId);
  if (members === undefined) return CHAT_GONE;
  if (!members.includes(trigger.madeBy)) return MAKER_NOT_THERE;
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
 * Executes one firing of a trigger, for one thing or for many at once as one notice with the count.
 * The news or wake and the note that it ran are saved together or not at all, so trouble that passes
 * fails here and the next tick tries again. "limit" waits for the next hour; `gone` never passes.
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
    if (typeof them === "string") return { gone: them };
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
      const due = all.filter((one) => !reminds(one, personId));
      reminded ||= due.length < all.length;
      const theirs = yield* stillRead(orgId, personId, due, now);
      if (theirs.length < due.length)
        not.push(`${names.get(personId) ?? "Someone"} hasn't read the last two reminders`);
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
    const behind = new Map<string, ReadonlyArray<string>>();
    for (const { personId, open } of told)
      for (const { fact } of open)
        if (fact._tag === "figure") {
          const ids = yield* behindFigure(deps.store, orgId, company, personId, fact.ask.name);
          if (ids !== undefined) behind.set(`${personId} ${fact.ask.name}`, ids);
        }
    const zone = yield* ownerZone(orgId);
    const zones = new Map(
      (yield* sql<{ id: string; zone: string | null }>`SELECT person_id AS id, time_zone AS zone
        FROM avalon_people WHERE org_id = ${orgId}
          AND person_id IN ${sql.in(told.map(({ personId }) => personId))}`).flatMap((one) => {
        const own = validZone(one.zone);
        return own === undefined ? [] : [[one.id, own] as const];
      }),
    );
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
                whatHappened(
                  company,
                  fact,
                  { personId, giver: giverOf(fact), zone: zones.get(personId) ?? zone },
                  { company: zone, at: now, locale },
                ),
              ),
              records: [fact.recordId],
            }
          : {
              id: `${id}${fireKey}`,
              about: `${triggerId}:figure`,
              title: figureLabel(company.c, fact.ask.name),
              records: behind.get(`${personId} ${fact.ask.name}`) ?? [],
              line: lineOf(
                behind.get(`${personId} ${fact.ask.name}`)?.length === fact.value && fact.value > 0
                  ? spaceName
                  : `${spaceName} · ${figureSays(company, fact)}`,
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
  if (to === undefined) return yield* skip("Skipped because its agent is paused.");
  if (typeof to === "string") return { gone: to };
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
