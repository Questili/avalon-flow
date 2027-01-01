import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineTrigger,
  AvalonEngineTriggerAction,
  AvalonEngineTriggerPauseInput,
  AvalonEngineTriggerRemoveInput,
  AvalonEngineTriggerRun,
  AvalonEngineTriggerRunsInput,
  AvalonEngineTriggersListInput,
  AvalonEngineTriggerWhen,
} from "@t3tools/contracts/avalonEngineTriggers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as Scheduler from "../../../scheduling/Scheduler.ts";
import { tell, tellOwners, type News } from "../../bell/bell.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonEventQueue } from "../../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { isOwnerLevelSql, ownerLevel } from "../../people/AvalonAccess.ts";
import { HOUR_MS } from "../../durations.ts";
import { shortHash } from "../../shortHash.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { WITH_NUMBER } from "../serials.ts";
import { outlinesFor } from "../service/compose.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import type { Automation } from "../automations.ts";
import { readBody } from "../build/body.ts";
import type { Def } from "../lang.ts";
import type { Company, SpaceNote, Who } from "../types.ts";
import { readCatalog } from "../store/catalog.ts";
import { peopleNames } from "../store/titles.ts";
import { EVERYTHING, readDone } from "../waits/query.ts";
import { inTheDay } from "../waits/tell.ts";
import { deliverFire, type DeliveryDeps } from "./deliver.ts";
import {
  emptyChain,
  MAX_AGENT_TURNS_PER_HOUR,
  MAX_NOTICES_PER_HOUR,
  ONE_BY_ONE,
  recordFire,
  traceChain,
  unfired,
  type ChainInfo,
} from "./limits.ts";
import { activePerson, peopleIn, type FireCandidate } from "./readers.ts";
import { momentOf } from "./moment.ts";
import { figureKeyOf, figureNumber, isCrossed, kindHasLateWait, periodRange } from "./evaluate.ts";
import { fixedWaits, lastDueDay, lateWindow, type LateHit } from "./late.ts";
import { agentsHere, givenBy, isLateAgent, lateAgents } from "./lateAgent.ts";
import { isPersonField, lostSays } from "./lost.ts";
import { readNeeds } from "./needs.ts";
import { automationSays, whenSays, wireAction, wireWhen } from "./say.ts";
import {
  decodeNeeds,
  encodeNeeds,
  decodeAction,
  decodeWhen,
  encodeAction,
  encodeWhen,
  ensureTriggerTables,
  type DecodedTrigger,
  type StoredTrigger,
} from "./schema.ts";
import { activePersonIn } from "../service/chatRefs.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

const RUNS_PAGE = 50;
const CHANGE_BATCH = 200;

/**
 * From an older list or a file, put on another step by a new version, or already there when a
 * service took over: nothing happened now.
 */
const NOT_NEWS = /^(?:(?:movein|adjust|import)\b|sync-)/;

const isChatError = Schema.is(AvalonChatError);
const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can see or change what a Space does by itself.",
});
const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that automation.",
});
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't load or save automations. Try again.",
});

const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space triggers operation failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

/** One an owner asks an agent for, beside those a Space's definition brings. */
type NewTrigger = {
  readonly orgId: AvalonOrgId;
  readonly space: string;
  readonly name?: string | undefined;
  readonly when: AvalonEngineTriggerWhen;
  readonly action: AvalonEngineTriggerAction;
  readonly sourceEvent?: string | undefined;
};

export class SpaceTriggers extends Context.Service<
  SpaceTriggers,
  {
    readonly list: (
      people: People,
      input: AvalonEngineTriggersListInput,
    ) => Answer<{ readonly triggers: ReadonlyArray<AvalonEngineTrigger> }>;
    /** What adding this would do, in a sentence, checked as `create` checks it; adds nothing. */
    readonly describe: (people: People, input: Omit<NewTrigger, "name">) => Answer<string>;
    readonly create: (people: People, input: NewTrigger) => Answer<AvalonEngineTrigger>;
    readonly pause: (
      people: People,
      input: AvalonEngineTriggerPauseInput,
    ) => Answer<AvalonEngineTrigger>;
    readonly remove: (
      people: People,
      input: AvalonEngineTriggerRemoveInput,
    ) => Answer<AvalonEngineTrigger>;
    readonly runs: (
      people: People,
      input: AvalonEngineTriggerRunsInput,
    ) => Answer<{ readonly runs: ReadonlyArray<AvalonEngineTriggerRun>; readonly next?: number }>;
    readonly tickOrg: (orgId: AvalonOrgId) => Effect.Effect<void>;
    readonly tickAll: () => Effect.Effect<void>;
  }
>()("t3/avalon/spaceEngine/triggers/SpaceTriggers") {}

const parseJsonObject = (text: string): Readonly<Record<string, unknown>> => {
  try {
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Readonly<Record<string, unknown>>)
      : {};
  } catch {
    return {};
  }
};

/** What is told in one message: each by itself, or all of it when it is many. */
const together = (
  all: ReadonlyArray<FireCandidate>,
): ReadonlyArray<ReadonlyArray<FireCandidate>> => {
  if (all.some((one) => one.save !== undefined)) {
    // What one save gave is one thing to hear of, and never what two people gave.
    const saves = [...Map.groupBy(all, (one) => one.save).values()];
    if (saves.length <= ONE_BY_ONE) return saves;
    return [
      ...Map.groupBy(all, ({ fact }) => (fact._tag === "record" ? fact.by : undefined)).values(),
    ];
  }
  return all.length > ONE_BY_ONE ? [all] : all.map((one) => [one]);
};

/** What a company's Spaces do by themselves: what their definitions name, and what all of them do. */
type PublishNote = {
  readonly seq: number;
  readonly by: string;
  readonly did: SpaceNote["did"];
  readonly version: number | null;
};
type DefOf = (version: number) => Def | undefined;
/**
 * Who made an automation what it is, by what went live after `since`, newest first: whoever brought
 * the Space back, or put live the version where it became this. Several owners may have since the
 * last look. Nobody when it was so before; without `defOf` it is known to be the same.
 */
const makerSince = (
  published: ReadonlyArray<PublishNote>,
  since: number,
  { name, when }: Automation,
  defOf: DefOf | undefined,
): string | undefined => {
  /** As written. One the app adds by itself goes by the whole kind it watches. */
  const does = (def: Def | undefined) =>
    JSON.stringify(
      isLateAgent({ part: name }) && when.on === "late"
        ? def?.kinds[when.kind]
        : def?.automations?.[name],
    );
  for (const [at, { seq, by, did, version }] of published.entries()) {
    if (seq <= since) return undefined;
    if (did === "archived" || did === "asleep") continue;
    const before = published[at + 1];
    if (did !== "published" || version === null) return by;
    if (before === undefined || before.did === "archived") return by;
    if (defOf !== undefined && does(defOf(version)) !== does(defOf(version - 1))) return by;
  }
  return undefined;
};
const everyAutomation = ({ c }: Company) => [...c.automations, ...lateAgents(c)];

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* SpaceRecords;
  const scheduler = yield* Effect.serviceOption(Scheduler.Scheduler);
  const eventQueue = yield* Effect.serviceOption(AvalonEventQueue);
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const deps: DeliveryDeps = { store, eventQueue };

  yield* ensureTriggerTables();

  const requireOwner = Effect.fn("SpaceTriggers.requireOwner")(function* (
    people: People,
    orgId: AvalonOrgId,
  ) {
    const person = yield* activePersonIn(people, orgId);
    if (!(yield* ownerLevel(orgId, person.personId))) return yield* ownersOnly;
    return person;
  });

  const maxSeq = Effect.fn("SpaceTriggers.maxSeq")(function* (orgId: string) {
    const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
      FROM avalon_engine_changes WHERE org_id = ${orgId}`;
    return row?.seq ?? 0;
  });

  const decodeRow = Effect.fn("SpaceTriggers.decodeRow")(function* (row: StoredTrigger) {
    return {
      part: row.part,
      needs: yield* decodeNeeds(row.needsJson),
      orgId: row.orgId,
      triggerId: row.triggerId,
      space: row.space,
      name: row.name,
      when: yield* decodeWhen(row.whenJson),
      action: yield* decodeAction(row.actionJson),
      madeBy: AvalonPersonId.make(row.madeBy),
      madeByName: row.madeByName,
      state: row.state,
      pausedWhy: row.pausedWhy,
      cursorSeq: row.cursorSeq,
      crossed: row.crossed === 1,
      episode: row.episode,
      startedAt: row.startedAt,
      asleep: row.asleep === 1,
      lastRanAt: row.lastRanAt,
      runCount: row.runCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    } satisfies DecodedTrigger;
  });

  const toWire = Effect.fn("SpaceTriggers.toWire")(function* (row: DecodedTrigger) {
    const needs = yield* readNeeds(AvalonOrgId.make(row.orgId), row.madeBy, row.needs);
    return {
      triggerId: row.triggerId,
      space: row.space,
      name: row.name,
      when: row.when,
      action: row.action,
      state: row.state,
      madeBy: { id: row.madeBy, name: row.madeByName || row.madeBy },
      pausedWhy: row.pausedWhy,
      runCount: row.runCount,
      lastRanAt: row.lastRanAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...(row.part === null ? {} : { part: isLateAgent(row) ? "late_agent" : row.part }),
      needs,
    } satisfies AvalonEngineTrigger;
  });

  const selectColumns = `t.org_id AS "orgId", t.trigger_id AS "triggerId", t.space, t.name,
    t.when_json AS "whenJson", t.action_json AS "actionJson", t.made_by AS "madeBy",
    COALESCE(p.display_name, t.made_by) AS "madeByName", t.source_event AS "sourceEvent",
    t.part, t.settled_seq AS "settledSeq", t.needs_json AS "needsJson",
    t.state, t.paused_by AS "pausedBy", t.paused_at AS "pausedAt", t.paused_why AS "pausedWhy",
    t.cursor_seq AS "cursorSeq", t.crossed, t.episode,
    t.started_at AS "startedAt", t.asleep, t.last_ran_at AS "lastRanAt",
    t.run_count AS "runCount", t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

  const loadOne = Effect.fn("SpaceTriggers.loadOne")(function* (
    orgId: AvalonOrgId,
    triggerId: string,
  ) {
    const [row] = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
      FROM avalon_engine_triggers t
      LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
      WHERE t.org_id = ${orgId} AND t.trigger_id = ${triggerId}`;
    if (row === undefined) return yield* notFound;
    return yield* decodeRow(row);
  });

  /** Evaluates whether a figure trigger is currently crossed, in `who`'s sight. */
  const readFigureCrossed = Effect.fn("SpaceTriggers.readFigureCrossed")(function* (
    orgId: AvalonOrgId,
    space: string,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "figure" }>,
    who: Who,
  ) {
    const today = (yield* momentOf(orgId)).slice(0, 10);
    const home = yield* homeCurrency(orgId);
    const ask = {
      name: figureKeyOf(space, when.figure),
      ...periodRange(today, when.period),
    };
    const answer = yield* store.figure(orgId, who, ask);
    if (answer === undefined) return { ask, home, value: undefined, crossed: false };
    const value = figureNumber(answer.value, when.currency, home);
    return {
      ask,
      home,
      value,
      crossed: value !== undefined && isCrossed(when.side, value, when.threshold),
    };
  });

  /** Counts a late record as dealt with, without telling anyone. */
  const oldNews = (orgId: AvalonOrgId, triggerId: string, hit: LateHit, at: number) =>
    recordFire({
      orgId,
      triggerId,
      fireKey: hit.fireKey,
      recordId: hit.recordId,
      status: "baseline",
      summary: "It was so before this started.",
      chain: emptyChain,
      at,
    });

  /** What is late for a trigger and not dealt with yet. */
  const lateFor = Effect.fn("SpaceTriggers.lateFor")(function* (
    orgId: AvalonOrgId,
    trigger: Pick<DecodedTrigger, "triggerId" | "part">,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "late" }>,
    who: Who,
    now: string,
  ) {
    const { kind, wait, days } = when;
    const window = yield* lateWindow({
      orgId,
      who,
      kind,
      wait,
      days,
      now,
      unfired: trigger.triggerId,
    });
    if (!isLateAgent(trigger) || window.hits.length === 0) return window;
    const agents = yield* agentsHere(orgId);
    const hits = window.hits.filter((hit) => hit.holders.some((holder) => agents.has(holder)));
    return { hits, through: now };
  });

  /**
   * Starts a trigger from what is true now: what is already late or past its limit is old news, and
   * is not told. Returns how much of it became so since the trigger last looked.
   */
  const startFromNow = Effect.fn("SpaceTriggers.startFromNow")(function* (
    orgId: AvalonOrgId,
    trigger: Pick<DecodedTrigger, "triggerId" | "part" | "space" | "when" | "crossed">,
    who: Who,
    at: number,
  ) {
    const { triggerId, space, when } = trigger;
    if (when._tag === "figure") {
      const { crossed } = yield* readFigureCrossed(orgId, space, when, who);
      yield* sql`UPDATE avalon_engine_triggers
        SET crossed = ${crossed ? 1 : 0}, cursor_seq = ${yield* maxSeq(orgId)}
        WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
      return crossed && !trigger.crossed ? 1 : 0;
    }
    if (when._tag !== "late") return 0;
    const now = yield* momentOf(orgId);
    const { hits } = yield* lateFor(orgId, trigger, when, who, now);
    for (const hit of hits) yield* oldNews(orgId, triggerId, hit, at);
    return hits.length;
  });

  const validateWhen = (company: Company, space: string, when: AvalonEngineTriggerWhen) => {
    const outline = outlinesFor(company).find((one) => one.space === space);
    if (outline === undefined)
      return invalid(`There is no live Space "${space}". Publish it first.`);
    if (when._tag === "figure") {
      const key = figureKeyOf(space, when.figure);
      if (!key.startsWith(`${space}__`))
        return invalid(
          `"${when.figure}" is kept in another Space. Put the automation in that Space, so it rests when that one does.`,
        );
      const fig = company.c.figures[key];
      if (fig === undefined) {
        const available = Object.keys(company.c.figures)
          .filter((name) => name.startsWith(`${space}__`))
          .map((name) => name.replace("__", "."));
        return invalid(
          `Space "${space}" has no figure "${when.figure}".${available.length ? ` Available: ${available.join(", ")}.` : ""}`,
        );
      }
      if (fig.node.ty.t !== "num" && fig.node.ty.t !== "money") {
        return invalid(
          `Figure "${when.figure}" is not a number or amount, so it can't cross a threshold.`,
        );
      }
      return undefined;
    }
    const kind = company.c.kinds[when.kind];
    if (kind === undefined || !outline.kinds.includes(when.kind)) {
      return invalid(
        `Space "${space}" has no kind "${when.kind}". It has ${outline.kinds.join(", ") || "none"}.`,
      );
    }
    if (when._tag === "stage" && !kind.stages.includes(when.stage)) {
      return invalid(
        `Kind "${when.kind}" has no stage "${when.stage}".${kind.stages.length ? ` Stages: ${kind.stages.join(", ")}.` : " It has no stages."}`,
      );
    }
    if (when._tag === "given" && !isPersonField(company.c, when.kind, when.field)) {
      return invalid(`Kind "${when.kind}" has no person field "${when.field}".`);
    }
    if (when._tag === "late") {
      if (!kindHasLateWait(company.c, when.kind, when.wait)) {
        return invalid(
          when.wait === undefined
            ? `Kind "${when.kind}" doesn't have a due date to watch for becoming late.`
            : `Kind "${when.kind}" has no wait named "${when.wait}" with a due date.`,
        );
      }
    }
    return undefined;
  };

  const resolveTargetLabel = Effect.fn("SpaceTriggers.resolveTargetLabel")(function* (
    orgId: AvalonOrgId,
    makerId: AvalonPersonId,
    action: AvalonEngineTriggerAction,
  ) {
    // Read again each time it runs: roles and people on a record change.
    if (action._tag === "tell_them") return action.who.join(", ");
    if (action._tag === "tell_person") {
      const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${action.personId} AND removed_at IS NULL`;
      if (person === undefined) return yield* invalid("That person isn't in this company.");
      return person.name;
    }
    if (action._tag === "tell_chat") {
      const [chat] = yield* sql<{ title: string | null }>`SELECT c.title FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = ${makerId} AND m.left_at IS NULL
        WHERE c.org_id = ${orgId} AND c.chat_id = ${action.chatId} AND c.archived_at IS NULL`;
      if (chat === undefined)
        return yield* invalid("That chat wasn't found, is archived, or you aren't in it.");
      return chat.title?.trim() || "that chat";
    }
    const agentId =
      action.agentId ?? (yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN }))?.agentId;
    if (agentId === undefined) return yield* invalid("No agent looks after this company yet.");
    const [agent] = yield* sql<{ name: string; ownerChatId: string }>`
      SELECT l.name, l.owner_chat_id AS "ownerChatId" FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}
        AND a.role = 'lead' AND a.retired_at IS NULL`;
    if (agent === undefined) return yield* invalid("That agent isn't available.");
    if (action.chatId !== undefined) {
      const [member] = yield* sql`SELECT 1 FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = ${makerId} AND m.left_at IS NULL
        WHERE c.org_id = ${orgId} AND c.chat_id = ${action.chatId} AND c.archived_at IS NULL`;
      if (member === undefined) {
        return yield* invalid("That chat wasn't found, is archived, or you aren't in it.");
      }
    } else {
      const direct = yield* directChatWith(sql, orgId, makerId, agentId);
      const [inOwnerChat] =
        direct !== undefined
          ? [{ ok: 1 }]
          : yield* sql`SELECT 1 AS ok FROM avalon_chat_members
              WHERE org_id = ${orgId} AND chat_id = ${agent.ownerChatId}
                AND principal_kind = 'person' AND person_id = ${makerId} AND left_at IS NULL`;
      if (inOwnerChat === undefined) {
        return yield* invalid(`Open a direct chat with ${agent.name} before setting this.`);
      }
    }
    return agent.name;
  });

  /** What one from a definition is called: a sentence that names whoever it acts as. */
  const nameNow = Effect.fn("SpaceTriggers.nameNow")(function* (
    orgId: AvalonOrgId,
    company: Company,
    trigger: Pick<DecodedTrigger, "space" | "part" | "name">,
    maker: AvalonPersonId,
  ) {
    const automation = everyAutomation(company).find(
      (one) => one.space === trigger.space && one.name === trigger.part,
    );
    if (automation === undefined) return trigger.name;
    const me = (yield* peopleNames(orgId, [maker])).get(maker) ?? "its owner";
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    const home = yield* homeCurrency(orgId);
    return automationSays(company.c, automation, home, { me, agent: lead?.name ?? "an agent" });
  });

  // The definition each company's automations were last settled from.
  const settledFrom = new Map<string, number>();

  /** Each version of a Space as it was written, read once it is asked for. */
  const defsIn = Effect.fn("SpaceTriggers.defsIn")(function* (orgId: AvalonOrgId, space: string) {
    const rows = yield* sql<{ version: number; body: string }>`SELECT version, body
      FROM avalon_engine_versions WHERE org_id = ${orgId} AND space = ${space}`;
    const bodies = new Map(rows.map((one) => [one.version, one.body]));
    const read = new Map<number, Def | undefined>();
    return (version: number) => {
      if (!read.has(version)) read.set(version, readBody(space, bodies.get(version) ?? "").def);
      return read.get(version);
    };
  });

  /**
   * Switches on what live Spaces bring, each acting as whoever made it what it is (`makerSince`), so
   * nobody's access is ever used for what they didn't agree to. One that is off stays off.
   */
  const settle = Effect.fn("SpaceTriggers.settle")(function* (
    orgId: AvalonOrgId,
    company: Company,
  ) {
    if (settledFrom.get(orgId) === company.definition) return;
    const home = yield* homeCurrency(orgId);
    const now = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
          FROM avalon_engine_triggers t
          LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
          WHERE t.org_id = ${orgId} AND t.part IS NOT NULL`;
        const had = new Map(rows.map((row) => [row.triggerId, row]));
        for (const { space } of company.sources) {
          // Uses the partial index `avalon_engine_changes_def (org_id, seq) WHERE rid IS NULL`.
          const published = yield* sql<PublishNote>`SELECT seq, by_id AS "by",
              json_extract(became, '$.did') AS did, json_extract(became, '$.version') AS version
            FROM avalon_engine_changes WHERE org_id = ${orgId} AND rid IS NULL
              AND op = 'publish' AND json_extract(became, '$.space') = ${space}
              AND (json_extract(became, '$.beside') IS NULL
                OR json_extract(became, '$.did') = 'archived')
            ORDER BY seq DESC`;
          const [live] = published;
          if (live === undefined) continue;
          let defOf: DefOf = () => undefined;
          let isRead = false;
          for (const automation of everyAutomation(company)) {
            if (automation.space !== space) continue;
            const part = automation.name;
            const triggerId = `trg_${shortHash(`${orgId}\0${space}\0${part}`, 16)}`;
            const row = had.get(triggerId);
            had.delete(triggerId);
            const when = wireWhen(company.c, automation, home);
            const whenJson = yield* encodeWhen(when);
            const actionJson = yield* encodeAction(wireAction(automation));
            const needsJson = encodeNeeds("agent" in automation.does ? automation.does.needs : []);
            const again = row === undefined || row.settledSeq < live.seq;
            const watchesElse = row?.whenJson !== whenJson;
            const isSame =
              row !== undefined &&
              !watchesElse &&
              row.state !== "removed" &&
              row.actionJson === actionJson &&
              row.needsJson === needsJson;
            if (!again && isSame) continue;
            if (again && !isSame && !isRead) {
              defOf = yield* defsIn(orgId, space);
              isRead = true;
            }
            const made = again
              ? makerSince(published, row?.settledSeq ?? 0, automation, isSame ? undefined : defOf)
              : undefined;
            const isKept = isSame && made === undefined;
            const maker = AvalonPersonId.make(made ?? row?.madeBy ?? live.by);
            const name = yield* nameNow(orgId, company, { space, part, name: part }, maker);
            const off = row?.state === "paused" && row.pausedBy !== null;
            const fresh = !off && !isKept && (watchesElse || row?.state !== "active");
            const seq = Math.max(row?.cursorSeq ?? 0, live.seq);
            if (row === undefined)
              yield* sql`INSERT INTO avalon_engine_triggers
                (org_id, trigger_id, space, name, when_json, action_json, made_by, part, settled_seq,
                 needs_json, state, cursor_seq, started_at, created_at, updated_at)
              VALUES (${orgId}, ${triggerId}, ${space}, ${name}, ${whenJson}, ${actionJson},
                ${maker}, ${part}, ${live.seq}, ${needsJson}, 'active', ${seq}, ${now}, ${now}, ${now})`;
            else {
              yield* sql`UPDATE avalon_engine_triggers SET name = ${name}, when_json = ${whenJson},
                  action_json = ${actionJson}, needs_json = ${needsJson}, made_by = ${maker},
                  settled_seq = ${live.seq}, updated_at = ${now}
                WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
              if (fresh)
                yield* sql`UPDATE avalon_engine_triggers SET state = 'active', paused_by = NULL,
                    paused_at = NULL, paused_why = NULL, cursor_seq = ${seq}, started_at = ${now},
                    asleep = 0
                  WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
            }
            if (!fresh) continue;
            const who = yield* store.who(orgId, { id: maker, owner: true });
            yield* startFromNow(
              orgId,
              { triggerId, part, space, when, crossed: row?.crossed === 1 },
              who,
              now,
            );
          }
          for (const row of had.values())
            if (row.space === space && row.state !== "removed")
              yield* sql`UPDATE avalon_engine_triggers SET state = 'removed', paused_by = NULL,
                  paused_why = NULL, updated_at = ${now}
                WHERE org_id = ${orgId} AND trigger_id = ${row.triggerId}`;
        }
      }),
    );
    settledFrom.set(orgId, company.definition);
  });

  const list = Effect.fn("SpaceTriggers.list")(
    function* (people: People, input: AvalonEngineTriggersListInput) {
      yield* requireOwner(people, input.orgId);
      yield* settle(input.orgId, yield* store.company(input.orgId));
      const rows = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
        FROM avalon_engine_triggers t
        LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
        WHERE t.org_id = ${input.orgId}
          ${input.space === undefined ? sql`` : sql`AND t.space = ${input.space}`}
          ${input.includeRemoved === true ? sql`` : sql`AND t.state <> 'removed'`}
        ORDER BY t.created_at DESC, t.trigger_id`;
      const triggers = yield* Effect.forEach(rows, (row) => Effect.flatMap(decodeRow(row), toWire));
      return { triggers };
    },
    settled,
    withSql,
  );

  const drafted = Effect.fn("SpaceTriggers.drafted")(function* (
    people: People,
    input: Omit<NewTrigger, "name">,
  ) {
    const person = yield* requireOwner(people, input.orgId);
    const company = yield* store.company(input.orgId);
    const problem = validateWhen(company, input.space, input.when);
    if (problem !== undefined) return yield* problem;
    if (
      input.action._tag === "tell_them" ||
      (input.action._tag === "agent_turn" && input.action.agentId === undefined)
    )
      return yield* invalid("Say which person, chat or agent this is for.");
    const targetLabel = yield* resolveTargetLabel(input.orgId, person.personId, input.action);
    const home = yield* homeCurrency(input.orgId);
    const says = `${input.action._tag === "agent_turn" ? "Ask" : "Tell"} ${targetLabel} ${whenSays(company.c, input.space, input.when, home)}`;
    return { person, says };
  });

  const describe = Effect.fn("SpaceTriggers.describe")(
    function* (people: People, input: Omit<NewTrigger, "name">) {
      return (yield* drafted(people, input)).says;
    },
    settled,
    withSql,
  );

  const create = Effect.fn("SpaceTriggers.create")(
    function* (people: People, input: NewTrigger) {
      const { person, says } = yield* drafted(people, input);
      const name = input.name?.trim() || says;
      const now = yield* Clock.currentTimeMillis;
      const triggerId = `trg_${SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)}`;
      const who = yield* store.who(input.orgId, { id: person.personId, owner: true });
      const whenJson = yield* encodeWhen(input.when);
      const actionJson = yield* encodeAction(input.action);
      const savedId = yield* sql.withTransaction(
        Effect.gen(function* () {
          // Double-tap / retry idempotency: scoped to the same maker, name, and originating event
          // so different owners (whose agent turns route to their own direct chat) or distinct
          // requests never collide.
          const [existing] = yield* sql<{ triggerId: string }>`SELECT trigger_id AS "triggerId"
            FROM avalon_engine_triggers
            WHERE org_id = ${input.orgId} AND space = ${input.space}
              AND part IS NULL AND state = 'active'
              AND made_by = ${person.personId}
              AND name = ${name}
              AND source_event IS ${input.sourceEvent ?? null}
              AND when_json = ${whenJson} AND action_json = ${actionJson}
            ORDER BY created_at ASC, trigger_id ASC
            LIMIT 1`;
          if (existing !== undefined) return existing.triggerId;
          const cursorSeq = yield* maxSeq(input.orgId);
          yield* sql`INSERT INTO avalon_engine_triggers
            (org_id, trigger_id, space, name, when_json, action_json, made_by, source_event,
             state, cursor_seq, started_at, created_at, updated_at)
          VALUES
            (${input.orgId}, ${triggerId}, ${input.space}, ${name}, ${whenJson}, ${actionJson},
             ${person.personId}, ${input.sourceEvent ?? null}, 'active', ${cursorSeq},
             ${now}, ${now}, ${now})`;
          yield* startFromNow(
            input.orgId,
            { triggerId, part: null, space: input.space, when: input.when, crossed: false },
            who,
            now,
          );
          return triggerId;
        }),
      );
      return yield* toWire(yield* loadOne(input.orgId, savedId));
    },
    settled,
    withSql,
  );

  /** Why a trigger may not run any more because of who made it. It has their access and no other. */
  const makerGone = Effect.fn("SpaceTriggers.makerGone")(function* (
    orgId: AvalonOrgId,
    trigger: DecodedTrigger,
  ) {
    const [here] = yield* sql`SELECT 1 FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${trigger.madeBy} AND removed_at IS NULL`;
    const other = "Another owner can switch it on again as themselves.";
    if (here === undefined) return `The person who switched this on has left. ${other}`;
    if (yield* ownerLevel(orgId, trigger.madeBy)) return undefined;
    return `${trigger.madeByName} switched this on and is no longer an owner. ${other}`;
  });

  const pause = Effect.fn("SpaceTriggers.pause")(
    function* (people: People, input: AvalonEngineTriggerPauseInput) {
      const person = yield* requireOwner(people, input.orgId);
      const existing = yield* loadOne(input.orgId, input.triggerId);
      if (existing.state === "removed") {
        return yield* invalid("This was removed and can't be switched on again.");
      }
      const now = yield* Clock.currentTimeMillis;
      if (input.paused) {
        yield* sql`UPDATE avalon_engine_triggers
          SET state = 'paused', paused_by = ${person.personId}, paused_at = ${now},
              paused_why = NULL, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
      } else {
        const company = yield* store.company(input.orgId);
        const outline = outlinesFor(company).find((one) => one.space === existing.space);
        const lost = outline && (yield* lostSays(store, input.orgId, outline, existing.when));
        if (lost !== undefined) return yield* invalid(lost);
        const problem = validateWhen(company, existing.space, existing.when);
        if (problem !== undefined) return yield* problem;
        // It acts as whoever switches it on, so it has to work for them: their chats, their access.
        yield* resolveTargetLabel(input.orgId, person.personId, existing.action);
        const who = yield* store.who(input.orgId, { id: person.personId, owner: true });
        const cursorSeq = yield* maxSeq(input.orgId);
        const said = yield* nameNow(input.orgId, company, existing, person.personId);
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE avalon_engine_triggers
              SET state = 'active', made_by = ${person.personId}, name = ${said},
                  paused_by = NULL, paused_at = NULL, paused_why = NULL,
                  cursor_seq = ${cursorSeq}, started_at = ${now}, asleep = 0, updated_at = ${now}
              WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
            yield* startFromNow(input.orgId, existing, who, now);
          }),
        );
      }
      return yield* toWire(yield* loadOne(input.orgId, input.triggerId));
    },
    settled,
    withSql,
  );

  const remove = Effect.fn("SpaceTriggers.remove")(
    function* (people: People, input: AvalonEngineTriggerRemoveInput) {
      yield* requireOwner(people, input.orgId);
      const existing = yield* loadOne(input.orgId, input.triggerId);
      if (existing.part !== null)
        return yield* invalid(
          "This comes with the Space. Switch it off here, or take it out by changing the Space.",
        );
      if (existing.state !== "removed") {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_engine_triggers
          SET state = 'removed', updated_at = ${now}
          WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
      }
      return yield* toWire(yield* loadOne(input.orgId, input.triggerId));
    },
    settled,
    withSql,
  );

  const runs = Effect.fn("SpaceTriggers.runs")(
    function* (people: People, input: AvalonEngineTriggerRunsInput) {
      yield* requireOwner(people, input.orgId);
      yield* loadOne(input.orgId, input.triggerId);
      const rows = yield* sql<{
        fireKey: string;
        recordId: string | null;
        status: "ran" | "skipped" | "failed";
        summary: string;
        at: number;
      }>`SELECT fire_key AS "fireKey", record_id AS "recordId", status, summary, at
        FROM avalon_engine_trigger_fires
        WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}
          AND status <> 'baseline'
          ${input.before === undefined ? sql`` : sql`AND at < ${input.before}`}
        ORDER BY at DESC, fire_key DESC
        LIMIT ${RUNS_PAGE + 1}`;
      const last = rows.length > RUNS_PAGE ? rows[RUNS_PAGE - 1]!.at : undefined;
      if (last === undefined) return { runs: rows };
      // The next page starts before this moment, so every run of the moment belongs on this one.
      const tied = yield* sql<(typeof rows)[number]>`SELECT fire_key AS "fireKey",
          record_id AS "recordId", status, summary, at FROM avalon_engine_trigger_fires
        WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}
          AND status <> 'baseline' AND at = ${last} ORDER BY fire_key DESC`;
      return { runs: [...rows.filter((row) => row.at > last), ...tied], next: last };
    },
    settled,
    withSql,
  );

  /** Turns a trigger off by itself and tells its maker why, or each owner when the maker can't act. */
  const stop = Effect.fn("SpaceTriggers.stop")(function* (
    orgId: AvalonOrgId,
    trigger: DecodedTrigger,
    why: string,
    makerGone = false,
  ) {
    const at = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const stopped = yield* sql`UPDATE avalon_engine_triggers
          SET state = 'paused', paused_at = ${at}, paused_why = ${why}, updated_at = ${at}
          WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND state = 'active'
          RETURNING trigger_id`;
        if (stopped.length === 0) return;
        yield* recordFire({
          orgId,
          triggerId: trigger.triggerId,
          fireKey: `stopped:${at}`,
          recordId: null,
          status: "skipped",
          summary: `Switched off. ${why}`,
          chain: emptyChain,
          at,
        });
        const news: News = {
          id: `space-trig-stop:${trigger.triggerId}:${at}`,
          about: `${trigger.triggerId}:stop`,
          title: trigger.name,
          line: `Switched off. ${why}`,
          to: { _tag: "space", space: trigger.space },
        };
        yield* makerGone
          ? tellOwners({ orgId, news, coOwners: true })
          : tell({ orgId, personId: trigger.madeBy, news: [news] });
      }),
    );
  });

  /** Tells one by one, or as one notice when it is many. False when the rest waits for its hour. */
  const fire = Effect.fn("SpaceTriggers.fire")(function* (
    { orgId, company, spaceName, trigger, now }: Run,
    candidates: ReadonlyArray<FireCandidate>,
  ) {
    for (const some of together(candidates)) {
      const result = yield* deliverFire(deps, orgId, company, trigger, spaceName, some, now);
      if (result === "done") continue;
      if (typeof result === "object") {
        yield* stop(orgId, trigger, result.gone);
        return true;
      }
      const at = yield* Clock.currentTimeMillis;
      yield* recordFire({
        orgId,
        triggerId: trigger.triggerId,
        fireKey: `waits:${Math.floor(at / HOUR_MS)}`,
        recordId: null,
        status: "skipped",
        summary:
          trigger.action._tag === "agent_turn" || result === "agents"
            ? `It asked an agent ${MAX_AGENT_TURNS_PER_HOUR} times in an hour, the most it may. What comes now waits, and is passed on together.`
            : `It sent ${MAX_NOTICES_PER_HOUR} notifications in an hour, the most it may. What comes now waits, and is told together.`,
        chain: emptyChain,
        at,
      });
      return false;
    }
    return true;
  });

  type Run = {
    readonly orgId: AvalonOrgId;
    readonly company: Company;
    readonly spaceName: string;
    readonly trigger: DecodedTrigger;
    readonly who: Who;
    /** The company's own time and its newest change, both read before anything else. */
    readonly now: string;
    readonly seq: number;
  };

  /** A line in what it did, for something it left alone on purpose. */
  const noted = Effect.fn("SpaceTriggers.noted")(function* (
    orgId: AvalonOrgId,
    triggerId: string,
    summary: string,
  ) {
    const at = yield* Clock.currentTimeMillis;
    yield* recordFire({
      orgId,
      triggerId,
      fireKey: `note:${at}`,
      recordId: null,
      status: "skipped",
      summary,
      chain: emptyChain,
      at,
    });
  });

  /** Where a change keeps what a field was and became. */
  const pathOf = Effect.fn("SpaceTriggers.pathOf")(function* (
    orgId: AvalonOrgId,
    { kind, field }: Extract<AvalonEngineTriggerWhen, { readonly _tag: "given" }>,
  ) {
    const column = (yield* readCatalog(orgId)).get(kind)?.live.get(field);
    return `$."${column?.field ?? ""}"`;
  });

  /** Moves past what happened while it waited, and says how much of that it watches for. */
  const passedOver = Effect.fn("SpaceTriggers.passedOver")(function* (
    orgId: AvalonOrgId,
    trigger: DecodedTrigger,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "added" | "given" | "stage" }>,
    seq: number,
  ) {
    const matches =
      when._tag === "added"
        ? sql`c.op = 'add'`
        : when._tag === "given"
          ? sql`COALESCE(json_extract(c.became, ${yield* pathOf(orgId, when)}), '[]') <> '[]'`
          : sql`json_extract(c.became, '$.stage') = ${when.stage}
            AND json_extract(c.was, '$.stage') IS NOT ${when.stage}`;
    const [row] = yield* sql<{ n: number }>`SELECT COUNT(DISTINCT c.rid) AS n
      FROM avalon_engine_changes c
      JOIN avalon_engine_kinds k ON k.org_id = c.org_id AND k.kind = c.kind
      WHERE c.org_id = ${orgId} AND c.seq > ${trigger.cursorSeq} AND c.seq <= ${seq}
        AND k.name = ${when.kind} AND c.op IN ('add', 'edit', 'move') AND ${matches}`;
    yield* sql`UPDATE avalon_engine_triggers SET cursor_seq = ${seq}
      WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId}`;
    return row?.n ?? 0;
  });

  const runChanges = Effect.fn("SpaceTriggers.runChanges")(function* (
    run: Run,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "added" | "stage" }>,
  ) {
    const { orgId, trigger, seq } = run;
    let cursor = trigger.cursorSeq;
    let old = 0;
    const found: Array<{ fireKey: string; recordId: string; via: string; by: string }> = [];
    while (cursor < seq) {
      const changes = yield* sql<{
        seq: number;
        recordId: string;
        op: string;
        via: string;
        by: string;
        was: string;
        became: string;
      }>`SELECT c.seq, i.id AS "recordId", c.op, c.via, c.by_id AS "by", c.was, c.became
        FROM avalon_engine_changes c
        JOIN avalon_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
        JOIN avalon_engine_kinds k ON k.org_id = c.org_id AND k.kind = c.kind
        WHERE c.org_id = ${orgId} AND c.seq > ${cursor} AND c.seq <= ${seq} AND k.name = ${when.kind}
          AND c.op IN ('add', 'move')
        ORDER BY c.seq ASC
        LIMIT ${CHANGE_BATCH}`;
      for (const change of changes) {
        const { recordId, via, by } = change;
        const became = parseJsonObject(change.became).stage;
        const matches =
          when._tag === "added"
            ? change.op === "add"
            : became === when.stage && parseJsonObject(change.was).stage !== when.stage;
        if (!matches) continue;
        if (NOT_NEWS.test(via)) {
          old += 1;
          continue;
        }
        const fireKey =
          when._tag === "added"
            ? `added:${recordId}`
            : `stage:${recordId}:${when.stage}:${change.seq}`;
        found.push({ fireKey, recordId, via, by });
      }
      cursor = changes.length < CHANGE_BATCH ? seq : changes.at(-1)!.seq;
    }
    return yield* passOn(
      run,
      found.map(({ fireKey, recordId, via, by }) => ({
        fireKey,
        fact: { _tag: "record", recordId, when, by } as const,
        via,
      })),
      old,
    );
  });

  /** Tells what changes brought, and moves past them once all of it is told. */
  const passOn = Effect.fn("SpaceTriggers.passOn")(function* (
    run: Run,
    found: ReadonlyArray<
      Omit<FireCandidate, "chain" | "fact"> & {
        readonly fact: Extract<FireCandidate["fact"], { readonly _tag: "record" }>;
        readonly via: string;
      }
    >,
    old: number,
  ) {
    const { orgId, trigger, who, seq } = run;
    const waiting = yield* unfired(orgId, trigger.triggerId, found);
    // Reversed since: there is nothing to open any more.
    const there = yield* store.titles(
      orgId,
      who,
      waiting.map((one) => one.fact.recordId),
    );
    const chains = new Map<string, ChainInfo>();
    const candidates: Array<FireCandidate> = [];
    for (const { via, ...one } of waiting) {
      if (!there.has(one.fact.recordId)) continue;
      const chain = chains.get(via) ?? (yield* traceChain(orgId, via));
      chains.set(via, chain);
      candidates.push({ ...one, via, chain });
    }
    if (!(yield* fire(run, candidates))) return false;
    yield* sql`UPDATE avalon_engine_triggers SET cursor_seq = ${seq}
      WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND cursor_seq < ${seq}`;
    if (old > 0)
      yield* noted(
        orgId,
        trigger.triggerId,
        `${old} came from a file, a connected service, an older list or a new version of the Space. Nobody was told.`,
      );
    return true;
  });

  /** Who is newly in a field and still there, by the change that last put them there. */
  const runGiven = Effect.fn("SpaceTriggers.runGiven")(function* (
    run: Run,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "given" }>,
  ) {
    const { orgId, trigger, seq, now } = run;
    const path = yield* pathOf(orgId, when);
    const rows = yield* sql<{
      seq: number;
      recordId: string;
      at: number;
      by: string;
      via: string;
      op: string;
      was: string;
      became: string;
    }>`SELECT c.seq, i.id AS "recordId", c.at, c.by_id AS "by", c.via, c.op,
        json_array(json_extract(c.was, ${path})) AS was,
        json_array(json_extract(c.became, ${path})) AS became
      FROM avalon_engine_changes c JOIN avalon_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
      WHERE +c.org_id = ${orgId} AND +c.seq <= ${seq}
        AND (c.op = 'add' OR json_type(c.became, ${path}) IS NOT NULL)
        AND c.rid IN (SELECT n.rid FROM avalon_engine_changes n
          JOIN avalon_engine_kinds k ON k.org_id = n.org_id AND k.kind = n.kind
          WHERE n.org_id = ${orgId} AND n.seq > ${trigger.cursorSeq} AND n.seq <= ${seq}
            AND k.name = ${when.kind} AND n.op IN ('add', 'edit', 'move')
            AND COALESCE(json_extract(n.became, ${path}), '[]') <> '[]')
      ORDER BY c.seq`;
    const people = (text: string) => peopleIn((JSON.parse(text) as ReadonlyArray<unknown>)[0]);
    const done = yield* readDone({
      orgId,
      who: EVERYTHING,
      moment: now,
      kind: when.kind,
      ids: [...new Set(rows.map((row) => row.recordId))],
    });
    let old = 0;
    const found: Array<Parameters<typeof passOn>[1][number]> = [];
    for (const [recordId, all] of Map.groupBy(rows, (row) => row.recordId)) {
      if (done.has(recordId)) continue;
      const steps = all.map((row) => ({
        ...row,
        was: people(row.was),
        became: people(row.became),
      }));
      const put = steps.at(-1)!.became.map((person) => ({
        person,
        at: steps.findLastIndex(
          (step) => step.became.includes(person) && !step.was.includes(person),
        ),
      }));
      for (const [index, some] of Map.groupBy(put, (one) => one.at)) {
        const step = steps[index];
        if (step === undefined || step.seq <= trigger.cursorSeq) continue;
        if (!["add", "edit", "move"].includes(step.op)) continue;
        if (NOT_NEWS.test(step.via)) {
          old += 1;
          continue;
        }
        const to = some.flatMap(({ person }) => (person === step.by ? [] : [person]));
        if (to.length === 0) continue;
        const before = steps.slice(0, index);
        const back = to.filter((person) =>
          before.some(
            (one) =>
              one.became.includes(person) ||
              one.was.includes(person) ||
              (one.op === "add" && one.by === person),
          ),
        );
        found.push({
          fireKey: `given:${recordId}:${step.seq}`,
          fact: { _tag: "record", recordId, when, by: step.by, given: { to, back } },
          save: `${step.by}\0${step.via.replace(WITH_NUMBER, "")}\0${step.at}`,
          via: step.via,
        });
      }
    }
    return yield* passOn(run, found, old);
  });

  const runLate = Effect.fn("SpaceTriggers.runLate")(function* (
    run: Run,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "late" }>,
  ) {
    const { orgId, company, trigger, who, now } = run;
    // A date passes at midnight, and nobody needs to hear it then.
    if (!inTheDay(now.slice(11, 16))) return now;
    const zone = yield* ownerZone(orgId);
    const { hits, through } = yield* lateFor(orgId, trigger, when, who, now);
    const candidates: Array<FireCandidate> = [];
    for (const hit of hits) {
      const { recordId, due, holders, wait, fireKey } = hit;
      const [latest] = yield* sql<{
        via: string;
        at: number;
      }>`SELECT c.via, c.at FROM avalon_engine_changes c
        JOIN avalon_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
        WHERE c.org_id = ${orgId} AND i.id = ${recordId}
        ORDER BY c.seq DESC LIMIT 1`;
      if (latest !== undefined && NOT_NEWS.test(latest.via)) {
        const day = timeIn(latest.at, zone).slice(0, 10);
        if (due.slice(0, 10) <= lastDueDay(day, when.days)) {
          yield* oldNews(orgId, trigger.triggerId, hit, latest.at);
          continue;
        }
      }
      const chain = yield* traceChain(orgId, latest?.via);
      const fact = { _tag: "record", recordId, when, due, holders, wait } as const;
      const [agentId] = holders;
      if (!isLateAgent(trigger) || agentId === undefined) {
        candidates.push({ fireKey, fact, chain });
        continue;
      }
      const kind = company.c.kinds[when.kind]!;
      const given = yield* givenBy(orgId, company.c, kind, when.wait, recordId, agentId);
      // Late when it was given: being given it is what asked for it.
      const from = given === undefined ? now : timeIn(given.at, zone);
      if (given?.wakes === true && due < from.slice(0, due.length)) {
        yield* oldNews(orgId, trigger.triggerId, hit, given.at);
        continue;
      }
      const by =
        given !== undefined && (yield* activePerson(orgId, AvalonPersonId.make(given.by)))
          ? given.by
          : trigger.madeBy;
      candidates.push({ fireKey, fact: { ...fact, by }, chain, save: `${by}\0${agentId}` });
    }
    if (!(yield* fire(run, candidates))) return false;
    return fixedWaits(company.c.kinds[when.kind]!, when.wait) ? through : now;
  });

  const runFigure = Effect.fn("SpaceTriggers.runFigure")(function* (
    run: Run,
    when: Extract<AvalonEngineTriggerWhen, { readonly _tag: "figure" }>,
  ) {
    const { orgId, trigger, who, seq } = run;
    const { ask, home, value, crossed } = yield* readFigureCrossed(orgId, trigger.space, when, who);
    if (value === undefined) return true;
    let { episode } = trigger;
    if (crossed && !trigger.crossed) {
      episode += 1;
      const [latest] = yield* sql<{ via: string }>`SELECT via FROM avalon_engine_changes
        WHERE org_id = ${orgId} AND seq > ${trigger.cursorSeq} AND rid IS NOT NULL
        ORDER BY seq DESC LIMIT 1`;
      const [news] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_engine_changes
        WHERE org_id = ${orgId} AND seq > ${trigger.cursorSeq} AND rid IS NOT NULL
          AND via NOT GLOB 'movein*' AND via NOT GLOB 'adjust*' AND via NOT GLOB 'import*'
          AND via NOT GLOB 'sync-*' LIMIT 1`;
      if (latest !== undefined && news === undefined)
        yield* noted(orgId, trigger.triggerId, "Old records brought it there. Nobody was told.");
      else {
        const chain = yield* traceChain(orgId, latest?.via);
        const fact = { _tag: "figure", ask, when, value, home } as const;
        const fireKey = `figure:ep:${episode}`;
        if (!(yield* fire(run, [{ fireKey, fact, chain }]))) return false;
      }
    }
    if (crossed !== trigger.crossed || seq > trigger.cursorSeq)
      yield* sql`UPDATE avalon_engine_triggers SET crossed = ${crossed ? 1 : 0}, episode = ${episode},
          cursor_seq = MAX(cursor_seq, ${seq})
        WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId}`;
    return true;
  });

  // Only completed evaluations can rest. Changes invalidate them even within the
  // same minute, and a fresh service always settles the live definitions first.
  type Stamp = { orgId: string; definition: number; seq: number; startedAt: number };
  type Look = Stamp & { from: string; through: string | undefined; late: boolean };
  const looked = new Map<string, Look>();
  const currentLook = (triggerId: string, { orgId, definition, seq, startedAt }: Stamp) => {
    const last = looked.get(triggerId);
    return last?.orgId === orgId &&
      last.definition === definition &&
      last.seq === seq &&
      last.startedAt === startedAt
      ? last
      : undefined;
  };
  const covers = (look: Look, now: string) =>
    look.through === undefined ||
    (look.late && !inTheDay(now.slice(11, 16))) ||
    (look.from <= now && now <= look.through);

  const runOne = Effect.fn("SpaceTriggers.runOne")(function* (
    orgId: AvalonOrgId,
    company: Company,
    trigger: DecodedTrigger,
    now: string,
    seq: number,
  ) {
    const { triggerId, space, when } = trigger;
    const gone = yield* makerGone(orgId, trigger);
    if (gone !== undefined) return yield* stop(orgId, trigger, gone, true);
    const outline = outlinesFor(company).find((one) => one.space === space);
    const missing = (yield* readNeeds(orgId, trigger.madeBy, trigger.needs)).some(
      (need) => !need.ready,
    );
    if (outline === undefined || company.paused.has(space) || missing) {
      if (!trigger.asleep)
        yield* sql`UPDATE avalon_engine_triggers SET asleep = 1
          WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
      return;
    }
    const lost = yield* lostSays(store, orgId, outline, when);
    if (lost !== undefined) return yield* stop(orgId, trigger, lost);
    const problem = validateWhen(company, space, when);
    if (problem !== undefined) return yield* stop(orgId, trigger, problem.message);
    const who = yield* store.who(orgId, { id: trigger.madeBy, owner: true });
    if (trigger.asleep) {
      const at = yield* Clock.currentTimeMillis;
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_engine_triggers SET asleep = 0
            WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
          const missed =
            when._tag === "added" || when._tag === "given" || when._tag === "stage"
              ? yield* passedOver(orgId, trigger, when, seq)
              : yield* startFromNow(orgId, trigger, who, at);
          if (missed === 0) return;
          yield* noted(
            orgId,
            triggerId,
            when._tag === "figure"
              ? "The number crossed its limit while this was waiting. Nobody was told."
              : `${missed} came up while this was waiting. Nobody was told.`,
          );
        }),
      );
    }
    const stamp = { orgId, definition: company.definition, seq, startedAt: trigger.startedAt };
    const last = currentLook(triggerId, stamp);
    if (last && covers(last, now)) return;
    looked.delete(triggerId);
    const run: Run = { orgId, company, spaceName: outline.name, trigger, who, now, seq };
    const finished =
      when._tag === "late"
        ? yield* runLate(run, when)
        : when._tag === "figure"
          ? yield* runFigure(run, when)
          : when._tag === "given"
            ? yield* runGiven(run, when)
            : yield* runChanges(run, when);
    if (finished)
      looked.set(triggerId, {
        ...stamp,
        from: now,
        late: when._tag === "late",
        through: typeof finished === "string" ? finished : when._tag === "figure" ? now : undefined,
      });
  });

  // One look at a company at a time, so each counts what the one before it sent.
  const looking = yield* KeyedLock.make<string>();
  const lookAt = Effect.fn("SpaceTriggers.lookAt")(
    function* (orgId: AvalonOrgId) {
      const company = yield* store.company(orgId);
      yield* settle(orgId, company);
      const rows = yield* NodeSqliteClient.readOnly(
        sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
          FROM avalon_engine_triggers t
          LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
          WHERE t.org_id = ${orgId} AND t.state = 'active'
          ORDER BY t.created_at, t.trigger_id`,
      );
      if (rows.length === 0) return;
      const now = yield* NodeSqliteClient.readOnly(momentOf(orgId));
      const seq = yield* NodeSqliteClient.readOnly(maxSeq(orgId));
      // Last, so its row in a bell, which also says why, is the one that stays.
      for (const row of rows.toSorted((a, b) => Number(isLateAgent(a)) - Number(isLateAgent(b))))
        yield* Effect.flatMap(decodeRow(row), (trigger) =>
          runOne(orgId, company, trigger, now, seq),
        ).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logWarning("Space trigger evaluation failed", {
                  orgId,
                  triggerId: row.triggerId,
                  cause: Cause.pretty(cause),
                }),
          ),
        );
    },
    withSql,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("Space triggers org tick failed", {
            cause: Cause.pretty(cause),
          }),
    ),
  );

  const tickOrg = (orgId: AvalonOrgId) => looking.withLock(orgId, lookAt(orgId));

  const tickAll = Effect.fn("SpaceTriggers.tickAll")(
    function* () {
      // Check read-only first so 5-second idle polls never touch the SQLite writer connection.
      // A changed definition may introduce the first trigger. Makers and connected
      // apps can change independently of the Space's change sequence.
      const rows = yield* NodeSqliteClient.readOnly(
        sql<
          Stamp & {
            triggerId: string | null;
            ready: number | null;
          }
        >`WITH companies AS MATERIALIZED (
            SELECT c.org_id, c.definition,
              (SELECT COALESCE(MAX(seq), 0) FROM avalon_engine_changes WHERE org_id = c.org_id) AS seq
            FROM avalon_engine_companies c
          )
          SELECT c.org_id AS "orgId", c.definition, c.seq, t.trigger_id AS "triggerId",
            COALESCE(t.started_at, 0) AS "startedAt", (t.asleep = 0 AND t.needs_json = '[]'
              AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}) AS ready
          FROM companies c
          LEFT JOIN avalon_engine_triggers t ON t.org_id = c.org_id AND t.state = 'active'
          LEFT JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
          ORDER BY c.org_id`,
      );
      for (const [org, triggers] of Map.groupBy(rows, (row) => row.orgId)) {
        const orgId = AvalonOrgId.make(org);
        let now: string | undefined;
        for (const row of triggers) {
          if (settledFrom.get(org) === row.definition) {
            if (row.triggerId === null) continue;
            const last = row.ready && currentLook(row.triggerId, row);
            if (last) {
              if (last.through === undefined) continue;
              now ??= yield* NodeSqliteClient.readOnly(momentOf(orgId));
              if (covers(last, now)) continue;
            }
          }
          yield* tickOrg(orgId);
          break;
        }
      }
    },
    withSql,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("Space triggers tick failed", { cause: Cause.pretty(cause) }),
    ),
  );

  if (Option.isSome(scheduler)) {
    yield* scheduler.value.register("avalon-engine-triggers", tickAll());
  }

  return SpaceTriggers.of({ list, describe, create, pause, remove, runs, tickOrg, tickAll });
});

export const layer = Layer.effect(SpaceTriggers, make);
