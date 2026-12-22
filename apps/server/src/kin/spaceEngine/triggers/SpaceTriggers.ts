import {
  KinChatError,
  KinOrgId,
  KinPersonId,
  type KinEngineTrigger,
  type KinEngineTriggerAction,
  type KinEngineTriggerCreateInput,
  type KinEngineTriggerPauseInput,
  type KinEngineTriggerRemoveInput,
  type KinEngineTriggerRun,
  type KinEngineTriggerRunsInput,
  type KinEngineTriggersListInput,
  type KinEngineTriggerWhen,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../../scheduling/Scheduler.ts";
import { KinChatHub } from "../../chat/KinChatHub.ts";
import { KinChatRepository } from "../../chat/KinChatRepository.ts";
import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { KinEventQueue } from "../../lead/KinEventQueue.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { personIn } from "../../spaces/KinSpaces.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { outlinesFor } from "../service/compose.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import type { Company, RawRow, SpaceStore, Who } from "../types.ts";
import {
  alreadyFired,
  deliverFire,
  emptyChain,
  personDirectChat,
  recordFire,
  traceChain,
  type DeliveryDeps,
} from "./deliver.ts";
import {
  defaultTriggerName,
  figureKeyOf,
  figureNumber,
  isCrossed,
  kindHasLateWait,
  kindOneWord,
  lateWaitsForRow,
  periodRange,
  stageWord,
} from "./evaluate.ts";
import {
  decodeAction,
  decodeWhen,
  encodeAction,
  encodeWhen,
  ensureTriggerTables,
  type DecodedTrigger,
  type StoredTrigger,
} from "./schema.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

const RUNS_PAGE = 50;
const CHANGE_BATCH = 200;
const LATE_PAGE = 200;

const isChatError = Schema.is(KinChatError);
const ownersOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can view or manage Space triggers.",
});
const notFound = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that trigger.",
});
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't load or save Space triggers. Try again.",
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

export class SpaceTriggers extends Context.Service<
  SpaceTriggers,
  {
    readonly list: (
      people: People,
      input: KinEngineTriggersListInput,
    ) => Answer<{ readonly triggers: ReadonlyArray<KinEngineTrigger> }>;
    readonly create: (
      people: People,
      input: KinEngineTriggerCreateInput & { readonly sourceEvent?: string | undefined },
    ) => Answer<KinEngineTrigger>;
    readonly pause: (people: People, input: KinEngineTriggerPauseInput) => Answer<KinEngineTrigger>;
    readonly remove: (
      people: People,
      input: KinEngineTriggerRemoveInput,
    ) => Answer<KinEngineTrigger>;
    readonly runs: (
      people: People,
      input: KinEngineTriggerRunsInput,
    ) => Answer<{ readonly runs: ReadonlyArray<KinEngineTriggerRun>; readonly next?: number }>;
    readonly tickOrg: (orgId: KinOrgId) => Effect.Effect<void>;
    readonly tickAll: () => Effect.Effect<void>;
  }
>()("t3/kin/spaceEngine/triggers/SpaceTriggers") {}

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

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* SpaceRecords;
  const scheduler = yield* Effect.serviceOption(Scheduler.Scheduler);
  const chatService = yield* Effect.serviceOption(KinChatService);
  const chatRepo = yield* Effect.serviceOption(KinChatRepository);
  const chatHub = yield* Effect.serviceOption(KinChatHub);
  const eventQueue = yield* Effect.serviceOption(KinEventQueue);
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const deps: DeliveryDeps = { store, chatService, chatRepo, chatHub, eventQueue };

  yield* ensureTriggerTables();

  const requireOwner = Effect.fn("SpaceTriggers.requireOwner")(function* (
    people: People,
    orgId: KinOrgId,
  ) {
    const person = yield* personIn(people, orgId);
    if (!(yield* ownerLevel(orgId, person.personId))) return yield* ownersOnly;
    return person;
  });

  const maxSeq = Effect.fn("SpaceTriggers.maxSeq")(function* (orgId: string) {
    const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
      FROM kin_engine_changes WHERE org_id = ${orgId}`;
    return row?.seq ?? 0;
  });

  const momentOf = Effect.fn("SpaceTriggers.momentOf")(function* (orgId: KinOrgId) {
    const zone = yield* ownerZone(orgId);
    const now = timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    return { now, today: now.slice(0, 10) };
  });

  const decodeRow = Effect.fn("SpaceTriggers.decodeRow")(function* (row: StoredTrigger) {
    return {
      orgId: row.orgId,
      triggerId: row.triggerId,
      space: row.space,
      name: row.name,
      when: yield* decodeWhen(row.whenJson),
      action: yield* decodeAction(row.actionJson),
      madeBy: KinPersonId.make(row.madeBy),
      madeByName: row.madeByName,
      state: row.state,
      pausedWhy: row.pausedWhy,
      cursorSeq: row.cursorSeq,
      crossed: row.crossed === 1,
      episode: row.episode,
      lastRanAt: row.lastRanAt,
      runCount: row.runCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    } satisfies DecodedTrigger;
  });

  const toWire = (row: DecodedTrigger): KinEngineTrigger => ({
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
  });

  const selectColumns = `t.org_id AS "orgId", t.trigger_id AS "triggerId", t.space, t.name,
    t.when_json AS "whenJson", t.action_json AS "actionJson", t.made_by AS "madeBy",
    COALESCE(p.display_name, t.made_by) AS "madeByName", t.source_event AS "sourceEvent",
    t.state, t.paused_by AS "pausedBy", t.paused_at AS "pausedAt", t.paused_why AS "pausedWhy",
    t.cursor_seq AS "cursorSeq", t.crossed, t.episode, t.last_ran_at AS "lastRanAt",
    t.run_count AS "runCount", t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

  const loadOne = Effect.fn("SpaceTriggers.loadOne")(function* (
    orgId: KinOrgId,
    triggerId: string,
  ) {
    const [row] = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
      FROM kin_engine_triggers t
      LEFT JOIN kin_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
      WHERE t.org_id = ${orgId} AND t.trigger_id = ${triggerId}`;
    if (row === undefined) return yield* notFound;
    return yield* decodeRow(row);
  });

  /** Collects every currently late wait key for a kind, in `who`'s sight only. */
  const collectLateRows = Effect.fn("SpaceTriggers.collectLateRows")(function* (
    orgId: KinOrgId,
    company: Company,
    who: Who,
    kind: string,
    waitName: string | undefined,
    now: string,
  ) {
    const found: Array<{ readonly row: RawRow; readonly wait: string; readonly due: string }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const answer = yield* store.list(orgId, who, {
        kind,
        size: LATE_PAGE,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (answer === undefined) break;
      for (const row of answer.rows) {
        for (const hit of lateWaitsForRow(company.c, row, who.id, now, waitName)) {
          found.push({ row, ...hit });
        }
      }
      if (answer.next === undefined) break;
      cursor = answer.next;
    }
    return found;
  });

  const lateFireKey = (
    recordId: string,
    wait: string,
    due: string,
    namedWait: string | undefined,
  ) => (namedWait === undefined ? `late:${recordId}:${due}` : `late:${recordId}:${wait}:${due}`);

  /** Records already-late records as baseline so creating or resuming a trigger never floods old items. */
  const seedLateBaseline = Effect.fn("SpaceTriggers.seedLateBaseline")(function* (
    orgId: KinOrgId,
    triggerId: string,
    company: Company,
    who: Who,
    kind: string,
    waitName: string | undefined,
    at: number,
  ) {
    const { now } = yield* momentOf(orgId);
    const hits = yield* collectLateRows(orgId, company, who, kind, waitName, now);
    for (const hit of hits) {
      yield* recordFire({
        orgId,
        triggerId,
        fireKey: lateFireKey(hit.row.id, hit.wait, hit.due, waitName),
        recordId: hit.row.id,
        status: "baseline",
        summary: "Already late when trigger started.",
        chain: emptyChain,
        at,
      });
    }
  });

  /** Evaluates whether a figure trigger is currently crossed, in `who`'s sight. */
  const readFigureCrossed = Effect.fn("SpaceTriggers.readFigureCrossed")(function* (
    orgId: KinOrgId,
    space: string,
    when: Extract<KinEngineTriggerWhen, { readonly _tag: "figure" }>,
    who: Who,
  ) {
    const { today } = yield* momentOf(orgId);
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

  const validateWhen = (company: Company, space: string, when: KinEngineTriggerWhen) => {
    const outline = outlinesFor(company).find((one) => one.space === space);
    if (outline === undefined)
      return invalid(`There is no live Space "${space}". Publish it first.`);
    if (when._tag === "figure") {
      const key = figureKeyOf(space, when.figure);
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
        `Kind "${when.kind}" has no step "${when.stage}".${kind.stages.length ? ` Steps: ${kind.stages.join(", ")}.` : " It has no steps."}`,
      );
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
    orgId: KinOrgId,
    makerId: KinPersonId,
    action: KinEngineTriggerAction,
  ) {
    if (action._tag === "tell_person") {
      const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
        WHERE org_id = ${orgId} AND person_id = ${action.personId} AND removed_at IS NULL`;
      if (person === undefined) return yield* invalid("That person isn't in this company.");
      if ((yield* personDirectChat(orgId, action.personId)) === undefined) {
        return yield* invalid(`${person.name} doesn't have an active direct chat yet.`);
      }
      return person.name;
    }
    if (action._tag === "tell_chat") {
      const [chat] = yield* sql<{ title: string | null }>`SELECT title FROM kin_chats
        WHERE org_id = ${orgId} AND chat_id = ${action.chatId} AND archived_at IS NULL`;
      if (chat === undefined) return yield* invalid("That chat wasn't found or is archived.");
      return chat.title?.trim() || "that chat";
    }
    const [agent] = yield* sql<{ name: string; ownerChatId: string }>`
      SELECT l.name, l.owner_chat_id AS "ownerChatId" FROM kin_leads l
      JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${action.agentId}
        AND a.role = 'lead' AND a.retired_at IS NULL`;
    if (agent === undefined) return yield* invalid("That agent isn't available.");
    if (action.chatId !== undefined) {
      const [member] = yield* sql`SELECT 1 FROM kin_chats c
        JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = ${makerId} AND m.left_at IS NULL
        WHERE c.org_id = ${orgId} AND c.chat_id = ${action.chatId} AND c.archived_at IS NULL`;
      if (member === undefined) {
        return yield* invalid("That chat wasn't found, is archived, or you aren't in it.");
      }
    } else {
      const direct = yield* directChatWith(sql, orgId, makerId, action.agentId);
      const [inOwnerChat] =
        direct !== undefined
          ? [{ ok: 1 }]
          : yield* sql`SELECT 1 AS ok FROM kin_chat_members
              WHERE org_id = ${orgId} AND chat_id = ${agent.ownerChatId}
                AND principal_kind = 'person' AND person_id = ${makerId} AND left_at IS NULL`;
      if (inOwnerChat === undefined) {
        return yield* invalid(`Open a direct chat with ${agent.name} before setting this trigger.`);
      }
    }
    return agent.name;
  });

  const list = Effect.fn("SpaceTriggers.list")(
    function* (people: People, input: KinEngineTriggersListInput) {
      yield* requireOwner(people, input.orgId);
      const rows = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
        FROM kin_engine_triggers t
        LEFT JOIN kin_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
        WHERE t.org_id = ${input.orgId}
          ${input.space === undefined ? sql`` : sql`AND t.space = ${input.space}`}
          ${input.includeRemoved === true ? sql`` : sql`AND t.state <> 'removed'`}
        ORDER BY t.created_at DESC, t.trigger_id`;
      const triggers: Array<KinEngineTrigger> = [];
      for (const row of rows) triggers.push(toWire(yield* decodeRow(row)));
      return { triggers };
    },
    settled,
    withSql,
  );

  const create = Effect.fn("SpaceTriggers.create")(
    function* (
      people: People,
      input: KinEngineTriggerCreateInput & { readonly sourceEvent?: string | undefined },
    ) {
      const person = yield* requireOwner(people, input.orgId);
      const company = yield* store.company(input.orgId);
      const problem = validateWhen(company, input.space, input.when);
      if (problem !== undefined) return yield* problem;
      const targetLabel = yield* resolveTargetLabel(input.orgId, person.personId, input.action);
      const home = yield* homeCurrency(input.orgId);
      const name =
        input.name?.trim() ||
        defaultTriggerName(company.c, input.space, input.when, input.action, targetLabel, home);
      const now = yield* Clock.currentTimeMillis;
      const triggerId = `trg_${SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)}`;
      const cursorSeq = yield* maxSeq(input.orgId);
      const who = yield* store.who(input.orgId, { id: person.personId, owner: true });
      const initialCrossed =
        input.when._tag === "figure"
          ? (yield* readFigureCrossed(input.orgId, input.space, input.when, who)).crossed
          : false;
      const whenJson = yield* encodeWhen(input.when);
      const actionJson = yield* encodeAction(input.action);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO kin_engine_triggers
            (org_id, trigger_id, space, name, when_json, action_json, made_by, source_event,
             state, cursor_seq, crossed, episode, run_count, created_at, updated_at)
          VALUES
            (${input.orgId}, ${triggerId}, ${input.space}, ${name}, ${whenJson}, ${actionJson},
             ${person.personId}, ${input.sourceEvent ?? null}, 'active', ${cursorSeq},
             ${initialCrossed ? 1 : 0}, 0, 0, ${now}, ${now})`;
          if (input.when._tag === "late") {
            yield* seedLateBaseline(
              input.orgId,
              triggerId,
              company,
              who,
              input.when.kind,
              input.when.wait,
              now,
            );
          }
        }),
      );
      return toWire(yield* loadOne(input.orgId, triggerId));
    },
    settled,
    withSql,
  );

  const pause = Effect.fn("SpaceTriggers.pause")(
    function* (people: People, input: KinEngineTriggerPauseInput) {
      const person = yield* requireOwner(people, input.orgId);
      const existing = yield* loadOne(input.orgId, input.triggerId);
      if (existing.state === "removed") {
        return yield* invalid("This trigger was removed and can't be turned back on.");
      }
      const now = yield* Clock.currentTimeMillis;
      if (input.paused) {
        yield* sql`UPDATE kin_engine_triggers
          SET state = 'paused', paused_by = ${person.personId}, paused_at = ${now},
              paused_why = NULL, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
      } else {
        const [maker] = yield* sql`SELECT 1 FROM kin_people
          WHERE org_id = ${input.orgId} AND person_id = ${existing.madeBy} AND removed_at IS NULL`;
        if (maker === undefined) {
          return yield* invalid(
            "The person who set this trigger has left. Remove it and make a new one.",
          );
        }
        const company = yield* store.company(input.orgId);
        const cursorSeq = yield* maxSeq(input.orgId);
        const makerOwner = yield* ownerLevel(input.orgId, existing.madeBy);
        const makerWho = yield* store.who(input.orgId, { id: existing.madeBy, owner: makerOwner });
        const crossed =
          existing.when._tag === "figure"
            ? (yield* readFigureCrossed(input.orgId, existing.space, existing.when, makerWho))
                .crossed
            : false;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE kin_engine_triggers
              SET state = 'active', paused_by = NULL, paused_at = NULL, paused_why = NULL,
                  cursor_seq = ${cursorSeq}, crossed = ${crossed ? 1 : 0}, updated_at = ${now}
              WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
            if (existing.when._tag === "late") {
              yield* seedLateBaseline(
                input.orgId,
                existing.triggerId,
                company,
                makerWho,
                existing.when.kind,
                existing.when.wait,
                now,
              );
            }
          }),
        );
      }
      return toWire(yield* loadOne(input.orgId, input.triggerId));
    },
    settled,
    withSql,
  );

  const remove = Effect.fn("SpaceTriggers.remove")(
    function* (people: People, input: KinEngineTriggerRemoveInput) {
      yield* requireOwner(people, input.orgId);
      const existing = yield* loadOne(input.orgId, input.triggerId);
      if (existing.state !== "removed") {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE kin_engine_triggers
          SET state = 'removed', updated_at = ${now}
          WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
      }
      return toWire(yield* loadOne(input.orgId, input.triggerId));
    },
    settled,
    withSql,
  );

  const runs = Effect.fn("SpaceTriggers.runs")(
    function* (people: People, input: KinEngineTriggerRunsInput) {
      yield* requireOwner(people, input.orgId);
      yield* loadOne(input.orgId, input.triggerId);
      const rows = yield* sql<{
        fireKey: string;
        recordId: string | null;
        status: "ran" | "skipped" | "failed";
        summary: string;
        at: number;
      }>`SELECT fire_key AS "fireKey", record_id AS "recordId", status, summary, at
        FROM kin_engine_trigger_fires
        WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}
          AND status <> 'baseline'
          ${input.before === undefined ? sql`` : sql`AND at < ${input.before}`}
        ORDER BY at DESC, fire_key DESC
        LIMIT ${RUNS_PAGE + 1}`;
      const shown = rows.slice(0, RUNS_PAGE);
      const next = rows.length > RUNS_PAGE ? shown.at(-1)?.at : undefined;
      return { runs: shown, ...(next === undefined ? {} : { next }) };
    },
    settled,
    withSql,
  );

  const autoPauseDeparted = Effect.fn("SpaceTriggers.autoPauseDeparted")(function* (
    orgId: KinOrgId,
    trigger: DecodedTrigger,
    now: number,
  ) {
    yield* sql`UPDATE kin_engine_triggers
      SET state = 'paused', paused_at = ${now},
          paused_why = 'The person who set this has left.', updated_at = ${now}
      WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND state = 'active'`;
    yield* recordFire({
      orgId,
      triggerId: trigger.triggerId,
      fireKey: `maker_left:${now}`,
      recordId: null,
      status: "skipped",
      summary: "Paused because the person who set this trigger has left.",
      chain: emptyChain,
      at: now,
    });
  });

  const evalChangeTrigger = Effect.fn("SpaceTriggers.evalChangeTrigger")(function* (
    orgId: KinOrgId,
    company: Company,
    spaceName: string,
    trigger: DecodedTrigger,
    makerWho: Who,
    when: Extract<KinEngineTriggerWhen, { readonly _tag: "added" | "stage" }>,
  ) {
    const kindLabel = kindOneWord(company.c, when.kind);
    let cursor = trigger.cursorSeq;
    while (true) {
      const changes = yield* sql<{
        seq: number;
        recordId: string;
        op: string;
        via: string;
        was: string;
        became: string;
      }>`SELECT c.seq, i.id AS "recordId", c.op, c.via, c.was, c.became
        FROM kin_engine_changes c
        JOIN kin_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
        JOIN kin_engine_kinds k ON k.org_id = c.org_id AND k.kind = c.kind
        WHERE c.org_id = ${orgId} AND c.seq > ${cursor} AND k.name = ${when.kind}
          AND c.op IN ('add', 'move')
        ORDER BY c.seq ASC
        LIMIT ${CHANGE_BATCH}`;
      if (changes.length === 0) break;
      for (const change of changes) {
        cursor = change.seq;
        let matches = false;
        let fireKey = "";
        let headline = "";
        if (when._tag === "added") {
          matches = change.op === "add";
          fireKey = `added:${change.recordId}`;
        } else {
          const was = parseJsonObject(change.was);
          const became = parseJsonObject(change.became);
          matches = became.stage === when.stage && was.stage !== when.stage;
          fireKey = `stage:${change.recordId}:${when.stage}:${change.seq}`;
        }
        if (!matches) continue;
        if (yield* alreadyFired(orgId, trigger.triggerId, fireKey)) continue;
        const row = yield* store.record(orgId, makerWho, change.recordId);
        if (row === undefined) continue;
        const titles = yield* store.titles(orgId, makerWho, [change.recordId]);
        const title = titles.get(change.recordId) || change.recordId;
        headline =
          when._tag === "added"
            ? `${spaceName}: new ${kindLabel.toLowerCase()} "${title}".`
            : `${spaceName}: ${kindLabel.toLowerCase()} "${title}" reached ${stageWord(company.c, when.kind, when.stage)}.`;
        const chain = yield* traceChain(orgId, change.via);
        yield* deliverFire(deps, orgId, company, trigger, makerWho, {
          fireKey,
          kind: "record",
          recordId: change.recordId,
          row,
          spaceName,
          kindLabel,
          headline,
          chain,
        });
      }
      yield* sql`UPDATE kin_engine_triggers SET cursor_seq = ${cursor}
        WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND cursor_seq < ${cursor}`;
      if (changes.length < CHANGE_BATCH) break;
    }
    const latest = yield* maxSeq(orgId);
    if (latest > cursor) {
      yield* sql`UPDATE kin_engine_triggers SET cursor_seq = ${latest}
        WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND cursor_seq < ${latest}`;
    }
  });

  const evalLateTrigger = Effect.fn("SpaceTriggers.evalLateTrigger")(function* (
    orgId: KinOrgId,
    company: Company,
    spaceName: string,
    trigger: DecodedTrigger,
    makerWho: Who,
    when: Extract<KinEngineTriggerWhen, { readonly _tag: "late" }>,
  ) {
    const { now } = yield* momentOf(orgId);
    const kindLabel = kindOneWord(company.c, when.kind);
    const hits = yield* collectLateRows(orgId, company, makerWho, when.kind, when.wait, now);
    if (hits.length === 0) return;
    const titles = yield* store.titles(
      orgId,
      makerWho,
      hits.map((one) => one.row.id),
    );
    for (const hit of hits) {
      const fireKey = lateFireKey(hit.row.id, hit.wait, hit.due, when.wait);
      if (yield* alreadyFired(orgId, trigger.triggerId, fireKey)) continue;
      // Check latest change on this record to catch self-triggered edits pushing due into the past.
      const [latest] = yield* sql<{ via: string }>`SELECT c.via FROM kin_engine_changes c
        JOIN kin_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
        WHERE c.org_id = ${orgId} AND i.id = ${hit.row.id}
        ORDER BY c.seq DESC LIMIT 1`;
      const chain = yield* traceChain(orgId, latest?.via);
      const title = titles.get(hit.row.id) || hit.row.id;
      yield* deliverFire(deps, orgId, company, trigger, makerWho, {
        fireKey,
        kind: "record",
        recordId: hit.row.id,
        row: hit.row,
        spaceName,
        kindLabel,
        due: hit.due,
        headline: `${spaceName}: ${kindLabel.toLowerCase()} "${title}" is late (due ${hit.due}).`,
        chain,
      });
    }
  });

  const evalFigureTrigger = Effect.fn("SpaceTriggers.evalFigureTrigger")(function* (
    orgId: KinOrgId,
    company: Company,
    spaceName: string,
    trigger: DecodedTrigger,
    makerWho: Who,
    when: Extract<KinEngineTriggerWhen, { readonly _tag: "figure" }>,
  ) {
    const reading = yield* readFigureCrossed(orgId, trigger.space, when, makerWho);
    const latestSeq = yield* maxSeq(orgId);
    if (reading.value === undefined) return;
    if (!reading.crossed) {
      if (trigger.crossed || latestSeq > trigger.cursorSeq) {
        yield* sql`UPDATE kin_engine_triggers
          SET crossed = 0, cursor_seq = MAX(cursor_seq, ${latestSeq})
          WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId}`;
      }
      return;
    }
    if (trigger.crossed) {
      if (latestSeq > trigger.cursorSeq) {
        yield* sql`UPDATE kin_engine_triggers SET cursor_seq = ${latestSeq}
          WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND cursor_seq < ${latestSeq}`;
      }
      return;
    }
    // Transition 0 -> 1: trace the most recent change since cursor_seq for loop detection.
    const [latestChange] = yield* sql<{ via: string }>`SELECT via FROM kin_engine_changes
      WHERE org_id = ${orgId} AND seq > ${trigger.cursorSeq} AND rid IS NOT NULL
      ORDER BY seq DESC LIMIT 1`;
    const chain = yield* traceChain(orgId, latestChange?.via);
    // Deliver first so a crash before updating `crossed` replays safely via `fireKey` dedupe.
    const nextEpisode = trigger.episode + 1;
    yield* deliverFire(deps, orgId, company, trigger, makerWho, {
      fireKey: `figure:ep:${nextEpisode}`,
      kind: "figure",
      ask: reading.ask,
      spaceName,
      figureValue: reading.value,
      threshold: when.threshold,
      ...(when.currency === undefined ? {} : { currency: when.currency }),
      side: when.side,
      home: reading.home,
      chain,
    });
    yield* sql`UPDATE kin_engine_triggers
      SET crossed = 1, episode = ${nextEpisode}, cursor_seq = MAX(cursor_seq, ${latestSeq})
      WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId}`;
  });

  const tickOrg = Effect.fn("SpaceTriggers.tickOrg")(
    function* (orgId: KinOrgId) {
      const rows = yield* sql<StoredTrigger>`SELECT ${sql.literal(selectColumns)}
        FROM kin_engine_triggers t
        LEFT JOIN kin_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
        WHERE t.org_id = ${orgId} AND t.state = 'active'
        ORDER BY t.created_at, t.trigger_id`;
      if (rows.length === 0) return;
      const company = yield* store.company(orgId);
      const outlines = new Map(outlinesFor(company).map((one) => [one.space, one]));
      const now = yield* Clock.currentTimeMillis;

      for (const row of rows) {
        yield* Effect.gen(function* () {
          const trigger = yield* decodeRow(row);
          if (company.paused.has(trigger.space)) return;
          const outline = outlines.get(trigger.space);
          if (outline === undefined) return;
          const [maker] = yield* sql`SELECT 1 FROM kin_people
            WHERE org_id = ${orgId} AND person_id = ${trigger.madeBy} AND removed_at IS NULL`;
          if (maker === undefined) {
            yield* autoPauseDeparted(orgId, trigger, now);
            return;
          }
          // Re-evaluated on every tick: runs as maker's current access, never with more rights.
          const makerOwner = yield* ownerLevel(orgId, trigger.madeBy);
          const makerWho = yield* store.who(orgId, { id: trigger.madeBy, owner: makerOwner });
          if (trigger.when._tag === "added" || trigger.when._tag === "stage") {
            if (company.c.kinds[trigger.when.kind] === undefined) return;
            yield* evalChangeTrigger(orgId, company, outline.name, trigger, makerWho, trigger.when);
          } else if (trigger.when._tag === "late") {
            if (company.c.kinds[trigger.when.kind] === undefined) return;
            yield* evalLateTrigger(orgId, company, outline.name, trigger, makerWho, trigger.when);
          } else {
            const key = figureKeyOf(trigger.space, trigger.when.figure);
            if (company.c.figures[key] === undefined) return;
            yield* evalFigureTrigger(orgId, company, outline.name, trigger, makerWho, trigger.when);
          }
        }).pipe(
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
      }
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

  const tickAll = Effect.fn("SpaceTriggers.tickAll")(
    function* () {
      const orgs = yield* sql<{ orgId: string }>`SELECT DISTINCT org_id AS "orgId"
        FROM kin_engine_triggers WHERE state = 'active' ORDER BY org_id`;
      for (const { orgId } of orgs) {
        yield* tickOrg(KinOrgId.make(orgId));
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
    yield* scheduler.value.register("kin-engine-triggers", tickAll());
  }

  return SpaceTriggers.of({ list, create, pause, remove, runs, tickOrg, tickAll });
});

export const layer = Layer.effect(SpaceTriggers, make);
export type { SpaceStore };
