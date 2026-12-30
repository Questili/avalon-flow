import { textLocale } from "../work/companyProfile.ts";
import { agentWorkLimits } from "../agentWorkLimits.ts";
import { plural } from "../text.ts";
import {
  type AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  type AvalonMessageWhen,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_COMPANY_SETTINGS,
  AVALON_COMPANY_SETTINGS_DEFAULTS,
} from "@t3tools/contracts/avalonCompanySettings";
import {
  AvalonBudget as Budget,
  AvalonBudgetLimits,
  type AvalonEvent,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { canonicalTimeZone } from "@t3tools/contracts/avalonTime";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts/orchestrationV2";
import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { toPersistenceSqlError, PersistenceSqlError } from "../../persistence/Errors.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as Chat from "../chat/AvalonChatRepository.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as CompanySettings from "../companySettings/AvalonCompanySettings.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Queue from "./AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";
import { holds } from "../people/handoverRows.ts";
import { trackedCardTapIds } from "./cardTapDeliveries.ts";
import { ownerInChatSql, ownerLevelSql } from "../people/AvalonAccess.ts";
import * as Status from "../host/statusRows.ts";
import { shortHash } from "../shortHash.ts";
import { type PlanRoute, providerPlanReading } from "./providerPlanWindows.ts";

import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
type Priority = "P0" | "P1" | "P2" | "P3" | "P4";
export type Usage = {
  readonly providerTurnId: string;
  readonly turnTokenUsage?: TurnTokenUsage;
  readonly tokenUsage?: OrchestrationV2ProviderTurnTokenUsage;
  readonly usedTokens?: number | undefined;
};
type BudgetError = AvalonChatError | PersistenceSqlError;
const validCount = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value >= 0;
const count = (value: number | undefined) => (validCount(value) ? value! : 0);
const validLedger = (ledger: TurnTokenUsage) =>
  validCount(ledger.inputTokens) &&
  validCount(ledger.outputTokens) &&
  (ledger.cachedInputTokens === undefined || validCount(ledger.cachedInputTokens));
// A partial ledger counts what a running or stopped turn has used so far, which is still a floor.
const countedLedger = (ledger: TurnTokenUsage | undefined) =>
  (ledger?.usageStatus === "complete" || ledger?.usageStatus === "partial") && validLedger(ledger);
const rawUnits = (usage: ReadonlyArray<Usage>) => {
  let units = 0;
  const ids = new Set<string>();
  for (const turn of usage) {
    if (ids.has(turn.providerTurnId)) continue;
    ids.add(turn.providerTurnId);
    const ledger = turn.turnTokenUsage;
    if (!countedLedger(ledger) && validCount(turn.usedTokens)) {
      units += count(turn.usedTokens);
      continue;
    }
    const incoming = count(ledger?.inputTokens);
    const cached = Math.min(incoming, count(ledger?.cachedInputTokens));
    units +=
      incoming -
      cached +
      0.1 * cached +
      4 * count(ledger?.outputTokens) +
      count(ledger?.otherUsage?.inputTokens) +
      4 * count(ledger?.otherUsage?.outputTokens);
  }
  return units;
};
/**
 * The units a turn's provider turns cost, as the daily limit charges them. A provider turn without
 * a complete ledger counts its partial ledger or its last request's size: a floor until it ends.
 */
export const unitsOf = (usage: ReadonlyArray<Usage>) => {
  const units = rawUnits(usage);
  return Number.isFinite(units) ? units : 0;
};
/** Whose work a limit held back: the owner's own, or a teammate's. */
export type HeldBy = "org" | "teammates";
type RunningUsage = (input: {
  readonly threadId: ThreadId;
  readonly rootRunId: RunId | null;
}) => Effect.Effect<ReadonlyArray<Usage>, never, SqlClient.SqlClient>;

const OVERLAP_HEADROOM = 0.2;
/** What a running turn counts for at least, so a burst of claims doesn't each see the same room. */
const TURN_SHARE = 0.05;
type Admission = {
  readonly allowed: boolean;
  readonly atLimit: boolean;
  readonly nextReset: number;
  readonly remaining: number;
  readonly heldBy: HeldBy | null;
};
/**
 * SQL over the stored event aliased `e`: asked by someone below the owner level. Own words in a
 * chat need them in it; whoever `origin` names, a task change and a GitHub ask go by level alone
 * (the origin's chat is where it answers, not one they must be in). Owning the agent never counts.
 */
export const askedByTeammateSql = (sql: SqlClient.SqlClient, e: string) => {
  const at = (path: string) => sql.literal(`json_extract(${e}.json, '${path}')`);
  const org = sql.literal(`${e}.org_id`);
  return sql`((${at("$.origin.personId")} IS NOT NULL
      AND NOT ${sql.literal(ownerLevelSql(`${e}.org_id`, `json_extract(${e}.json, '$.origin.personId')`))})
    OR (${at("$.provenance._tag")} = 'human' AND NOT CASE WHEN ${at("$.chatId")} IS NULL
      THEN ${sql.literal(ownerLevelSql(`${e}.org_id`, `json_extract(${e}.json, '$.provenance.personId')`))}
      ELSE ${ownerInChatSql(sql, org, at("$.chatId"), at("$.provenance.personId"))} END)
    OR (${sql.literal(e)}.tag = 'github' AND ${at("$.askedBy")} IS NOT NULL
      AND NOT ${sql.literal(ownerLevelSql(`${e}.org_id`, `json_extract(${e}.json, '$.askedBy')`))}))`;
};
type Charge = {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly day: string;
  readonly units: number;
  readonly tokensJson: string;
};
// JSON has no representation for non-finite counters; retain their diagnostic values as strings.
const usageJsonValue = (value: unknown): unknown => {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return value.map(usageJsonValue);
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, usageJsonValue(item)]),
    );
  return value;
};
// No limit until the owner sets one: a limit nobody chose must never hold the company back.
const defaults: AvalonBudgetLimits = { leadUnits: null, workerUnits: null, teammateUnits: null };
export const USUAL_LIMITS = { leadUnits: 5_000_000, workerUnits: 6_000_000 };
const RESET_JITTER_MINUTES = 6 * 60;
const CHAT_TAGS = ["chat.message", "widget.action", "chat.reaction"];
const decodeLimits = Schema.decodeUnknownEffect(AvalonBudgetLimits);
const decodeStoredLimits = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonBudgetLimits));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow budget record not found.",
});
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Avalon Flow budget operation not allowed.",
});
const invalid = new AvalonChatError({
  reason: "invalid_state",
  message: "Invalid Avalon Flow budget data.",
});
const isChatError = Schema.is(AvalonChatError);
const isPersistenceError = Schema.is(PersistenceSqlError);
const mapError = (cause: unknown): BudgetError =>
  SqlError.isSqlError(cause)
    ? toPersistenceSqlError("AvalonBudget")(cause)
    : isChatError(cause) || isPersistenceError(cause)
      ? cause
      : invalid;

/** What waits on the daily limit, by agent: everything the owner's view or a lead may name. */
export const heldWork = Effect.fn("AvalonBudget.waiting")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    agentId: AvalonAgentId;
    name: string;
    requests: number;
    tasks: number;
    other: number;
    until: number | null;
  }>`SELECT e.agent_id AS "agentId", COALESCE(l.name, e.agent_id) AS name,
      SUM(CASE WHEN e.tag IN ${sql.in(CHAT_TAGS)} THEN 1 ELSE 0 END) AS requests,
      SUM(CASE WHEN e.tag = 'record.changed' THEN 1 ELSE 0 END) AS tasks,
      SUM(CASE WHEN e.tag NOT IN ${sql.in([...CHAT_TAGS, "record.changed"])} THEN 1 ELSE 0 END)
        AS other,
      MAX(e.not_before) AS until
    FROM avalon_events e LEFT JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
    WHERE e.org_id = ${orgId} AND e.state = 'queued' AND e.budget_deferred = 1
    GROUP BY e.agent_id ORDER BY name, e.agent_id`;
  const until = Math.max(0, ...rows.map((row) => row.until ?? 0));
  return {
    until: until === 0 ? null : DateTime.formatIso(DateTime.makeUnsafe(until)),
    agents: rows.map(({ until: _until, ...row }) => row),
  };
});

/**
 * Whether teammates' turns have any daily limit: their own, else the agents'. With none, the
 * per-teammate turn cap (`LeadAccess.dailyTurns`) is lifted too; with any, it stays.
 */
export const teammatesLimited = Effect.fn("AvalonBudget.teammatesLimited")(function* (
  orgId: AvalonOrgId,
) {
  if (!(yield* agentWorkLimits)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [stored] = yield* sql<{ limits: string }>`SELECT limits_json AS limits
    FROM avalon_budget_limits WHERE org_id = ${orgId}`;
  if (stored === undefined) return false;
  // Unreadable limits keep the cap, as they would keep a limit.
  return yield* decodeStoredLimits(stored.limits).pipe(
    Effect.map((limits) => (limits.teammateUnits ?? limits.leadUnits) !== null),
    Effect.orElseSucceed(() => true),
  );
});

export class AvalonBudget extends Context.Service<
  AvalonBudget,
  {
    readonly view: (
      people: ReadonlyArray<PersonIdentity>,
      orgId: AvalonOrgId,
    ) => Effect.Effect<Budget, BudgetError>;
    readonly get: (orgId: AvalonOrgId) => Effect.Effect<Budget, BudgetError>;
    readonly allowance: (orgId: AvalonOrgId) => Effect.Effect<
      {
        readonly ownerUnits: number;
        readonly workerUnits: number;
        readonly teammates: number;
        readonly limits: AvalonBudgetLimits;
        readonly nextReset: number;
      },
      BudgetError
    >;
    readonly set: (
      people: ReadonlyArray<PersonIdentity>,
      input: { readonly orgId: AvalonOrgId; readonly limits: AvalonBudgetLimits },
    ) => Effect.Effect<Budget, BudgetError>;
    readonly admit: (
      orgId: AvalonOrgId,
      priority: Priority,
      asker?: "owner" | "teammate",
    ) => Effect.Effect<Admission, BudgetError>;
    readonly allowOverlap: (input: {
      readonly orgId: AvalonOrgId;
      readonly asker: "owner" | "teammate";
      readonly route: PlanRoute;
      readonly usage: RunningUsage;
    }) => Effect.Effect<boolean, BudgetError>;
    /**
     * Returns events a limit held back to the queue until the reset, and in the same transaction
     * posts the line whoever asked sees in that chat and the owner's one notice a day per limit.
     */
    readonly defer: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly events: ReadonlyArray<AvalonEvent>;
      readonly heldBy: HeldBy;
      readonly nextReset: number;
    }) => Effect.Effect<void, BudgetError>;
    /** Today's notice to the owner for a limit that was reached, once a day. */
    readonly notifyOwner: (orgId: AvalonOrgId, heldBy: HeldBy) => Effect.Effect<void, BudgetError>;
    /** Whether today's limit for delegated tasks leaves room for another. */
    readonly admitTask: (orgId: AvalonOrgId) => Effect.Effect<boolean, BudgetError>;
    readonly promptContext: (orgId: AvalonOrgId) => Effect.Effect<string, BudgetError>;
    readonly charge: (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
      readonly planRoute?: PlanRoute;
      readonly usage: ReadonlyArray<Usage>;
    }) => Effect.Effect<Charge, BudgetError>;
    /** A delegated task's thread bills `workerUnits` only, on the day it was first charged. */
    /** A nightly dream turn's usage, against the agents' limit as the owner's own work. */
    readonly chargeDream: (input: {
      readonly orgId: AvalonOrgId;
      readonly threadId: ThreadId;
      readonly planRoute?: PlanRoute;
      readonly usage: ReadonlyArray<Usage>;
    }) => Effect.Effect<{ readonly day: string; readonly units: number }, BudgetError>;
    readonly chargeTask: (input: {
      readonly orgId: AvalonOrgId;
      readonly threadId: ThreadId;
      readonly usage: ReadonlyArray<Usage>;
    }) => Effect.Effect<{ readonly day: string; readonly units: number }, BudgetError>;
  }
>()("t3/avalon/lead/AvalonBudget") {}

const validZone = (zone: string | null) => {
  if (zone === null) return null;
  try {
    return canonicalTimeZone(zone);
  } catch {
    return null;
  }
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const queue = yield* Queue.AvalonEventQueue;
  const chat = yield* Chat.AvalonChatRepository;
  const hub = yield* Hub.AvalonChatHub;
  const settings = yield* CompanySettings.AvalonCompanySettings;
  const warningSettings = Effect.fn("AvalonBudget.warningSettings")(
    (orgId: AvalonOrgId) => settings.get(orgId),
    Effect.map(({ values }) => values),
    Effect.catch(() =>
      Effect.logWarning("Avalon could not read company settings. Using defaults.").pipe(
        Effect.as(AVALON_COMPANY_SETTINGS_DEFAULTS),
      ),
    ),
  );
  const period = Effect.fn("AvalonBudget.period")(function* (orgId: AvalonOrgId) {
    const now = yield* Clock.currentTimeMillis;
    const zone = yield* cache.ownerTimeZone(orgId);
    const local = DateTime.makeZonedUnsafe(now, { timeZone: zone });
    return {
      day: DateTime.formatIsoDate(local),
      nextReset: DateTime.toEpochMillis(DateTime.add(DateTime.startOf(local, "day"), { days: 1 })),
      now,
    };
  });
  const ensure = Effect.fn("AvalonBudget.ensure")(function* (orgId: AvalonOrgId, day: string) {
    const rows = yield* sql`SELECT 1 FROM avalon_orgs WHERE org_id = ${orgId}`;
    if (rows.length === 0) return yield* notFound;
    yield* sql`INSERT INTO avalon_budget (org_id, day) VALUES (${orgId}, ${day}) ON CONFLICT DO NOTHING RETURNING org_id`;
  });
  const byLead = Effect.fn("AvalonBudget.byLead")(function* (orgId: AvalonOrgId, day: string) {
    return yield* sql<{ agentId: AvalonAgentId; name: string; leadUnits: number }>`
      SELECT w.agent_id AS "agentId", COALESCE(l.name, w.agent_id) AS name,
        SUM(c.units) AS "leadUnits"
      FROM avalon_budget_charges c
      JOIN avalon_wakeups w ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
      LEFT JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id
      WHERE c.org_id = ${orgId} AND c.day = ${day}
      GROUP BY w.agent_id ORDER BY "leadUnits" DESC, w.agent_id`;
  });
  // A turn is a teammate's when any event in it was asked by someone below the owner's level.
  const askedByTeammates = (orgId: AvalonOrgId, wakeupId: AvalonWakeupId | Statement.Fragment) =>
    sql`EXISTS (SELECT 1 FROM avalon_events e
      WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND ${askedByTeammateSql(sql, "e")})`;
  const waiting = (orgId: AvalonOrgId) =>
    heldWork(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const limitsOf = Effect.fn("AvalonBudget.limitsOf")(function* (stored: string | null) {
    if (stored === null) return defaults;
    const limits = yield* decodeStoredLimits(stored);
    return { ...limits, teammateUnits: limits.teammateUnits ?? null };
  });
  const totals = Effect.fn("AvalonBudget.totals")(function* (orgId: AvalonOrgId, day: string) {
    const [row] = yield* sql<{
      leadUnits: number;
      workerUnits: number;
      limits: string | null;
      teammates: number;
    }>`
      SELECT COALESCE(b.lead_units, 0) AS "leadUnits", COALESCE(b.worker_units, 0) AS "workerUnits",
        l.limits_json AS limits,
        (SELECT COALESCE(SUM(c.units), 0) FROM avalon_budget_charges c
          WHERE c.org_id = o.org_id AND c.day = ${day} AND c.teammate = 1) AS teammates
      FROM avalon_orgs o LEFT JOIN avalon_budget b ON b.org_id = o.org_id AND b.day = ${day}
      LEFT JOIN avalon_budget_limits l ON l.org_id = o.org_id
      WHERE o.org_id = ${orgId}`;
    if (row === undefined) return yield* notFound;
    return { ...row, limits: yield* limitsOf(row.limits) };
  });
  const ownerUnits = ({ leadUnits, teammates }: { leadUnits: number; teammates: number }) =>
    Math.max(0, leadUnits - teammates);
  // `full` adds what only the owner's view needs: who spent it, and what waits.
  const snapshot = Effect.fn("AvalonBudget.snapshot")(function* (
    orgId: AvalonOrgId,
    day: string,
    full = false,
  ) {
    const row = yield* totals(orgId, day);
    const teammates = row.teammates;
    // Whether turns found their fixed prefix cached: the day's input against its cached part.
    const [input] = full
      ? yield* sql<{ inputTokens: number; cachedInputTokens: number }>`
          SELECT COALESCE(SUM(json_extract(u.value, '$.turnTokenUsage.inputTokens')), 0)
              AS "inputTokens",
            COALESCE(SUM(json_extract(u.value, '$.turnTokenUsage.cachedInputTokens')), 0)
              AS "cachedInputTokens"
          FROM avalon_budget_charges c, json_each(c.tokens_json) u
          WHERE c.org_id = ${orgId} AND c.day = ${day}
            AND NOT EXISTS (SELECT 1 FROM avalon_wakeups w
              WHERE w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id AND w.kind = 'upkeep')`
      : [];
    return {
      orgId,
      day,
      leadUnits: row.leadUnits,
      workerUnits: row.workerUnits,
      limits: row.limits,
      leads: yield* byLead(orgId, day),
      ...(full
        ? {
            ownerUnits: ownerUnits(row),
            inputTokens: input?.inputTokens ?? 0,
            cachedInputTokens: input?.cachedInputTokens ?? 0,
            teammateUnits: teammates,
            usual: USUAL_LIMITS,
            limitsOn: yield* agentWorkLimits,
            waiting: yield* waiting(orgId),
          }
        : {}),
      teammates,
    };
  });
  const read = Effect.fn("AvalonBudget.read")(function* (orgId: AvalonOrgId, full: boolean) {
    const { day } = yield* period(orgId);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* ensure(orgId, day);
        return yield* snapshot(orgId, day, full);
      }),
    );
  }, Effect.mapError(mapError));
  const get = (orgId: AvalonOrgId) =>
    read(orgId, true).pipe(Effect.map(({ teammates: _teammates, ...budget }) => budget));
  const left = (limit: number | null, spent: number) =>
    limit === null ? 1 : limit === 0 ? 0 : Math.max(0, limit - spent) / limit;
  /** What is left for the owner's own work: teammates' spending never takes from it. */
  const ownerShare = (budget: {
    leadUnits: number;
    teammates: number;
    limits: AvalonBudgetLimits;
  }) => left(budget.limits.leadUnits, ownerUnits(budget));
  /** "7:00 am" on the reader's clock: a teammate's profile zone, else the owner's. */
  const clock = Effect.fn("AvalonBudget.clock")(function* (
    orgId: AvalonOrgId,
    at: number,
    reader?: AvalonPersonId,
  ) {
    const [person] =
      reader === undefined
        ? []
        : yield* sql<{ zone: string | null; owner: number }>`
            SELECT time_zone AS zone, EXISTS (SELECT 1 FROM avalon_agents a
              WHERE a.org_id = p.org_id AND a.owner_person_id = p.person_id) AS owner
            FROM avalon_people p WHERE org_id = ${orgId} AND person_id = ${reader}`;
    const own = person === undefined || person.owner === 1 ? null : validZone(person.zone);
    const timeZone = own ?? (yield* cache.ownerTimeZone(orgId));
    const text = formatAvalonWhen(at, "time", {
      zone: timeZone,
      locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    });
    // Each reader's client says it on their own clock; the body keeps this one for older ones.
    return {
      text,
      when: { at: DateTime.formatIso(DateTime.makeUnsafe(at)), zone: timeZone, text },
    };
  });
  const system = Effect.fn("AvalonBudget.system")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly audience: "owner" | "chat";
    readonly messageId: string;
    readonly body: string;
    readonly now: number;
    readonly when?: AvalonMessageWhen;
  }) {
    // Said once: a second hold in the same turn and chat has nothing new to say.
    const said = yield* sql`SELECT 1 FROM avalon_messages
      WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}`;
    if (said.length > 0) return true;
    const posted = yield* chat
      .insertMessage({
        orgId: input.orgId,
        chatId: input.chatId,
        audience: input.audience,
        messageId: AvalonMessageId.make(input.messageId),
        author: { _tag: "system" },
        kind: "text",
        body: input.body,
        ...(input.when === undefined ? {} : { when: input.when }),
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(input.now)),
        editedAt: null,
      })
      .pipe(
        // Never fails the turn: a notice is dropped rather than said where others read.
        Effect.asSome,
        Effect.catchIf(Chat.isPrivateWriteRefused, () => Effect.succeedNone),
      );
    if (Option.isNone(posted)) return false;
    yield* sql.afterCommit(
      hub.publish({ type: "message.posted", orgId: input.orgId, message: posted.value }),
    );
    return true;
  });
  /** One line per limit and day, in the chief of staff's chat when there is one. */
  const ownerNotice = Effect.fn("AvalonBudget.ownerNotice")(function* (
    orgId: AvalonOrgId,
    notice: HeldBy | number,
  ) {
    if (!(yield* agentWorkLimits)) return;
    const { day, nextReset, now } = yield* period(orgId);
    yield* ensure(orgId, day);
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead === undefined) return;
    const column =
      notice === "org"
        ? "exhausted_notified_at"
        : notice === "teammates"
          ? "teammates_notified_at"
          : "warned_at";
    const [state] = yield* sql<{ sent: number | null }>`SELECT ${sql(column)} AS sent
      FROM avalon_budget WHERE org_id = ${orgId} AND day = ${day}`;
    if (state?.sent != null) return;
    const { text: at, when } = yield* clock(orgId, nextReset);
    const held = yield* waiting(orgId);
    const list = held.agents
      .map((row) => {
        const parts = [
          row.requests > 0 ? plural(row.requests, "request") : null,
          row.tasks > 0 ? plural(row.tasks, "task") : null,
          row.other > 0 ? plural(row.other, "other item") : null,
        ].filter((part) => part !== null);
        return `${row.name} (${parts.join(", ")})`;
      })
      .join(", ");
    const [stored] = yield* sql<{ limits: string }>`SELECT limits_json AS limits
      FROM avalon_budget_limits WHERE org_id = ${orgId}`;
    const teammateLimit = (yield* limitsOf(stored?.limits ?? null)).teammateUnits != null;
    const leads = yield* byLead(orgId, day);
    const total = leads.reduce((sum, row) => sum + row.leadUnits, 0);
    const used =
      leads.length < 2 || total <= 0
        ? ""
        : ` Used today: ${leads.map((row) => `${row.name} ${Math.round((row.leadUnits / total) * 100)}%`).join(", ")}.`;
    const body =
      typeof notice === "number"
        ? `Your agents have used ${notice}% of today's limit. At the limit only your own messages run until ${at}. You can raise or remove the limit in Settings.`
        : notice === "teammates"
          ? teammateLimit
            ? `Today's limit for teammates' requests is used up, so they wait until ${at}${list === "" ? "" : `: ${list}`}. Raise or remove it in Settings to run them now.`
            : `Teammates' requests have used what's left of today's limit, so they wait until ${at}${list === "" ? "" : `: ${list}`}. Your own messages still run. Raise or remove the limit in Settings to run them now.`
          : `Today's limit for your agents is used up. Your own messages still run; ${list === "" ? "other work" : `this waits: ${list}. More`} waits until ${at}.${used} Raise or remove the limit in Settings to run it all now.`;
    const posted = yield* system({
      orgId,
      chatId: AvalonChatId.make(lead.ownerChatId),
      audience: "owner",
      messageId: `${STORED_ID.budgetNotice}${notice === "org" ? "" : typeof notice === "number" ? "-warning" : "-teammates"}:${orgId}:${day}`,
      body,
      now,
      when,
    });
    // Marked only once its line is stored, in the same transaction.
    if (posted)
      yield* sql`UPDATE avalon_budget SET ${sql(column)} = ${now}
        WHERE org_id = ${orgId} AND day = ${day} AND ${sql(column)} IS NULL`;
  });
  const dailyWarning = Effect.fn("AvalonBudget.dailyWarning")(function* (
    orgId: AvalonOrgId,
    ownerSpent: number,
    limit: number | null,
  ) {
    if (
      limit === null ||
      limit <= 0 ||
      ownerSpent < (AVALON_COMPANY_SETTINGS.dailyLimitWarnAtPercent.floor / 100) * limit
    )
      return;
    const { dailyLimitWarnAtPercent } = yield* warningSettings(orgId);
    if (dailyLimitWarnAtPercent !== "off" && ownerSpent >= (dailyLimitWarnAtPercent / 100) * limit)
      yield* ownerNotice(orgId, dailyLimitWarnAtPercent);
  });
  const recordPlanStatus = Effect.fn("AvalonBudget.recordPlanStatus")(
    function* (orgId: AvalonOrgId, route: PlanRoute) {
      const registry = yield* Effect.serviceOption(ProviderRegistry);
      if (Option.isNone(registry)) return;
      const providers = yield* registry.value.getProviders;
      const now = yield* Clock.currentTimeMillis;
      const reading = providerPlanReading(
        orgId,
        providers.find((provider) => provider.instanceId === route.instanceId),
        route.model,
        now,
      );
      if (reading === undefined)
        return yield* Effect.logDebug("Avalon provider plan reading unavailable");
      const { accountKey, providerName } = reading;
      if (reading.windows.length === 0) return;
      const { planWarnAtPercent } = yield* warningSettings(orgId);
      const zone = yield* cache.ownerTimeZone(orgId);
      for (const { id, kind, usedPercent, resetsAt } of reading.windows) {
        const exhausted = usedPercent >= 100;
        const nearLimit = planWarnAtPercent !== "off" && usedPercent >= planWarnAtPercent;
        const period = kind === "weekly" ? "week" : "month";
        const text = formatAvalonWhen(resetsAt, "dayTime", {
          zone,
          locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        });
        yield* Status.record(
          orgId,
          "provider_plan",
          !exhausted && !nearLimit
            ? Status.healthyStatus("provider_plan")
            : {
                state: exhausted ? "failing" : "needs_attention",
                sentence: `${providerName} has used ${Math.floor(usedPercent)}% of this ${period}'s plan and it resets ${text}.`,
                action: null,
              },
          { source: `${route.instanceId}:${accountKey}:${kind}:${id}`, expiresAt: resetsAt },
        ).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            () => Effect.logWarning("Avalon could not record provider plan status"),
          ),
        );
      }

      if (planWarnAtPercent === "off") return;
      const warnings = reading.windows.filter(
        ({ usedPercent }) => usedPercent >= planWarnAtPercent,
      );
      const isMarked = ({ kind, resetMinute }: (typeof warnings)[number]) =>
        sql`SELECT 1 FROM avalon_provider_plan_notices
          WHERE org_id = ${orgId} AND provider_instance_id = ${route.instanceId}
            AND account_key = ${accountKey} AND window_kind = ${kind}
            AND reset_minute BETWEEN ${resetMinute - RESET_JITTER_MINUTES} AND ${resetMinute + RESET_JITTER_MINUTES}
          LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));
      const pending = yield* Effect.filter(warnings, (window) =>
        Effect.map(isMarked(window), (marked) => !marked),
      );
      if (pending.length === 0) return;

      yield* sql.withTransaction(
        Effect.gen(function* () {
          const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
          if (lead === undefined) return;
          for (const window of pending) {
            if (yield* isMarked(window)) continue;
            const { kind, usedPercent, resetsAt, resetMinute } = window;
            const period = kind === "weekly" ? "week" : "month";
            const text = formatAvalonWhen(resetsAt, "dayTime", {
              zone,
              locale: yield* textLocale(orgId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              ),
            });
            const posted = yield* system({
              orgId,
              chatId: AvalonChatId.make(lead.ownerChatId),
              audience: "owner",
              messageId: `${STORED_ID.planWarning}${shortHash([orgId, route.instanceId, accountKey, kind, resetMinute].join("\0"), 32)}`,
              body: `${providerName} has used ${Math.floor(usedPercent)}% of this ${period}'s plan. It resets ${text}.`,
              now,
              when: { at: DateTime.formatIso(DateTime.makeUnsafe(resetsAt)), zone, text },
            });
            if (posted)
              yield* sql`INSERT INTO avalon_provider_plan_notices
              (org_id, provider_instance_id, account_key, window_kind, reset_minute, warned_at)
              VALUES (${orgId}, ${route.instanceId}, ${accountKey}, ${kind}, ${resetMinute}, ${now})`;
          }
        }),
      );
    },
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      () => Effect.logWarning("Avalon could not post a provider plan warning"),
    ),
  );
  const measure = Effect.fn("AvalonBudget.measure")(function* (
    usage: ReadonlyArray<Usage>,
    context: Readonly<Record<string, string>>,
  ) {
    const ids = new Set<string>();
    if (usage.length === 0)
      yield* Effect.logWarning("Avalon budget turn usage unavailable", {
        ...context,
      });
    for (const turn of usage) {
      if (ids.has(turn.providerTurnId)) continue;
      ids.add(turn.providerTurnId);
      const ledger = turn.turnTokenUsage;
      if (!countedLedger(ledger)) {
        yield* Effect.logWarning("Avalon budget using fallback usage", {
          ...context,
          usageStatus: ledger?.usageStatus ?? "missing",
          hasUsedTokens: validCount(turn.usedTokens),
        });
      }
      if (
        (countedLedger(ledger) || !validCount(turn.usedTokens)) &&
        Math.min(count(ledger?.inputTokens), count(ledger?.cachedInputTokens)) !==
          count(ledger?.cachedInputTokens)
      )
        yield* Effect.logWarning("Avalon budget clamped cached usage", {
          ...context,
        });
    }
    if (!Number.isFinite(rawUnits(usage)))
      yield* Effect.logWarning("Avalon budget usage overflow", {
        ...context,
      });
    return unitsOf(usage);
  });
  return AvalonBudget.of({
    get,
    allowance: Effect.fn("AvalonBudget.allowance")(function* (orgId) {
      const { day, nextReset } = yield* period(orgId);
      const budget = yield* totals(orgId, day);
      return {
        ownerUnits: ownerUnits(budget),
        workerUnits: budget.workerUnits,
        teammates: budget.teammates,
        limits: budget.limits,
        nextReset,
      };
    }, Effect.mapError(mapError)),
    view: Effect.fn("AvalonBudget.view")(function* (people, orgId) {
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const person = people.find((p) => p.orgId === orgId);
          if (person === undefined) return yield* notFound;
          const exists =
            yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${person.personId}`;
          if (exists.length === 0) return yield* notFound;
          const allowed = yield* holds(orgId, person.personId, "company").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          if (!allowed) return yield* notAllowed;
          return yield* get(orgId);
        }),
      );
    }, Effect.mapError(mapError)),
    set: Effect.fn("AvalonBudget.set")(function* (people, input) {
      const limits = yield* decodeLimits(input.limits);
      const { day } = yield* period(input.orgId);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* ensure(input.orgId, day);
          const person = people.find((p) => p.orgId === input.orgId);
          if (person === undefined) return yield* notFound;
          const allowed = yield* holds(input.orgId, person.personId, "company").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          if (!allowed) return yield* notAllowed;
          // A client that predates the teammates' limit leaves it as it was.
          const [stored] = yield* sql<{ limits: string }>`SELECT limits_json AS limits
            FROM avalon_budget_limits WHERE org_id = ${input.orgId}`;
          const json = yield* encodeJson({
            ...limits,
            teammateUnits:
              limits.teammateUnits !== undefined
                ? limits.teammateUnits
                : ((yield* limitsOf(stored?.limits ?? null)).teammateUnits ?? null),
          });
          yield* sql`INSERT INTO avalon_budget_limits (org_id, limits_json) VALUES (${input.orgId}, ${json}) ON CONFLICT DO NOTHING RETURNING org_id`;
          yield* sql`UPDATE avalon_budget_limits SET limits_json = ${json} WHERE org_id = ${input.orgId}`;
          yield* queue.reconsiderBudget(input.orgId);
          yield* (yield* AvalonRefreshObserver).touch(input.orgId, "budget");
          const { teammates: _teammates, ...budget } = yield* snapshot(input.orgId, day, true);
          return budget;
        }),
      );
    }, Effect.mapError(mapError)),
    admit: Effect.fn("AvalonBudget.admit")(function* (orgId, priority, asker = "owner") {
      const { day, nextReset } = yield* period(orgId);
      if (!(yield* agentWorkLimits))
        return { allowed: true, atLimit: false, nextReset, remaining: 1, heldBy: null };
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* ensure(orgId, day);
          const budget = yield* snapshot(orgId, day);
          const teammateLimit = budget.limits.teammateUnits;
          // The owner's work spends against the limit less what teammates spent. A teammate's
          // spends against the teammates' limit when one is set, else what is left of the org's.
          if (asker === "teammate" && teammateLimit != null) {
            const allowed = budget.teammates < teammateLimit;
            return {
              allowed,
              atLimit: false,
              nextReset,
              remaining: left(teammateLimit, budget.teammates),
              heldBy: allowed ? null : ("teammates" as const),
            };
          }
          const remaining =
            asker === "owner"
              ? ownerShare(budget)
              : left(budget.limits.leadUnits, budget.leadUnits);
          const allowed =
            priority === "P0" ||
            (priority === "P4"
              ? remaining > 0.3
              : remaining > 0 &&
                (priority === "P1" || (priority === "P2" ? remaining >= 0.2 : remaining > 0.4)));
          return {
            allowed,
            atLimit: remaining === 0,
            nextReset,
            remaining,
            heldBy: allowed ? null : asker === "owner" ? ("org" as const) : ("teammates" as const),
          };
        }),
      );
    }, Effect.mapError(mapError)),
    allowOverlap: Effect.fn("AvalonBudget.allowOverlap")(function* ({
      orgId,
      asker,
      route,
      usage,
    }) {
      if (!(yield* agentWorkLimits)) return true;
      const { day, now } = yield* period(orgId);
      const registry = yield* Effect.serviceOption(ProviderRegistry);
      if (Option.isSome(registry)) {
        const providers = yield* registry.value.getProviders;
        const plan = providerPlanReading(
          orgId,
          providers.find((provider) => provider.instanceId === route.instanceId),
          route.model,
          now,
        );
        // The plan warning only warns; a used-up plan is what holds a second turn back.
        if (plan?.windows.some(({ usedPercent }) => usedPercent >= 100)) return false;
      }

      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const budget = yield* totals(orgId, day);
          const teammateOnly = asker === "teammate" && budget.limits.teammateUnits !== null;
          const leftOf =
            asker === "owner"
              ? budget.limits.leadUnits
              : (budget.limits.teammateUnits ?? budget.limits.leadUnits);
          if (leftOf === null) return true;
          const settled =
            asker === "owner"
              ? ownerUnits(budget)
              : teammateOnly
                ? budget.teammates
                : budget.leadUnits;
          const running = yield* sql<{
            threadId: ThreadId | null;
            rootRunId: RunId | null;
            charged: number;
            teammate: number;
          }>`SELECT w.thread_id AS "threadId", w.run_id AS "rootRunId",
            COALESCE(c.units, 0) AS charged, ${askedByTeammates(orgId, sql`w.wakeup_id`)} AS teammate
            FROM avalon_wakeups w LEFT JOIN avalon_budget_charges c
              ON c.org_id = w.org_id AND c.wakeup_id = w.wakeup_id AND c.day = ${day}
            WHERE w.org_id = ${orgId} AND w.status = 'running'
            ORDER BY w.started_at, w.wakeup_id`;
          let spent = settled;
          for (const run of running) {
            if (asker === "owner" && run.teammate === 1) continue;
            if (teammateOnly && run.teammate !== 1) continue;
            const { threadId, rootRunId } = run;
            const measured =
              threadId === null || rootRunId === null
                ? 0
                : unitsOf(
                    yield* usage({ threadId, rootRunId }).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                    ),
                  );
            spent += Math.max(0, Math.max(measured, leftOf * TURN_SHARE) - run.charged);
          }
          return left(leftOf, spent) >= OVERLAP_HEADROOM;
        }),
      );
    }, Effect.mapError(mapError)),
    defer: Effect.fn("AvalonBudget.defer")(
      function* (input) {
        if (input.events.length === 0) return [];
        const { now } = yield* period(input.orgId);
        const cardTaps = yield* trackedCardTapIds(
          input.orgId,
          input.events
            .filter((event) => event._tag === "widget.action")
            .map((event) => event.eventId),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        yield* queue.release({
          orgId: input.orgId,
          wakeupId: input.wakeupId,
          eventIds: input.events.map((event) => event.eventId),
          notBefore: input.nextReset,
          countAttempt: false,
          budgetDeferred: true,
        });
        if (cardTaps.length > 0) {
          // A card tap gets its card back. It must not become claimable at the budget reset.
          yield* sql`UPDATE avalon_events SET state = 'expired'
            WHERE org_id = ${input.orgId} AND state = 'queued' AND budget_deferred = 1
              AND event_id IN ${sql.in(cardTaps)}`;
        }
        const [lead] = yield* sql<{ name: string; ownerChatId: string }>`
        SELECT name, owner_chat_id AS "ownerChatId" FROM avalon_leads
        WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} ORDER BY agent_id`;
        const affected = Map.groupBy(input.events, (event) =>
          "chatId" in event && event.chatId !== undefined ? event.chatId : lead?.ownerChatId,
        );
        const notified = new Set<string>();
        if (lead !== undefined) {
          const why =
            input.heldBy === "teammates"
              ? "today's limit for teammates' requests is used up"
              : "today's limit is used up";
          // Where each asked: a message's or card's own chat, reported work's, else the lead's own.
          // Each chat reads the time on the clock of the person who asked there.
          const chats = new Map<string, AvalonPersonId | undefined>();
          for (const event of input.events) {
            // Bills read in the background say it on their batch's card (`Bills.paused`).
            if (event._tag === "bills.read" || cardTaps.includes(event.eventId)) continue;
            const chatId =
              "chatId" in event && event.chatId !== undefined ? event.chatId : lead.ownerChatId;
            const asker = event.provenance._tag === "human" ? event.provenance.personId : undefined;
            if (!chats.has(chatId) || chats.get(chatId) === undefined) chats.set(chatId, asker);
          }
          for (const [chatId, asker] of chats) {
            const { text: at, when } = yield* clock(input.orgId, input.nextReset, asker);
            notified.add(chatId);
            yield* system({
              orgId: input.orgId,
              chatId: AvalonChatId.make(chatId),
              audience: "chat",
              messageId: `${STORED_ID.waiting}${input.wakeupId}:${chatId}`,
              body: `${lead.name} will pick this up at ${at}: ${why}.`,
              now,
              when,
            });
          }
        }
        yield* ownerNotice(input.orgId, input.heldBy);
        return Array.from(affected, ([chatId, events]) => ({
          chatId: chatId === undefined ? undefined : AvalonChatId.make(chatId),
          personId: AvalonBlocks.onlyAsker(events.map(AvalonBlocks.eventAsker)),
          detail: events.every((event) => cardTaps.includes(event.eventId))
            ? ("expired_tap" as const)
            : chatId !== undefined && notified.has(chatId)
              ? ("reset" as const)
              : ("silent" as const),
          releaseAt: events.some((event) => !cardTaps.includes(event.eventId))
            ? input.nextReset
            : undefined,
        }));
      },
      (effect, input) =>
        sql.withTransaction(effect).pipe(
          Effect.mapError(mapError),
          Effect.tap((affected) =>
            Effect.forEach(
              affected,
              (one) =>
                AvalonBlocks.record({
                  ...one,
                  orgId: input.orgId,
                  agentId: input.agentId,
                  wakeupId: input.wakeupId,
                  rule: input.heldBy === "teammates" ? "cap.daily_teammates" : "cap.daily",
                  attempted: "turn",
                  place: input.heldBy === "teammates" ? "teammate" : "owner",
                }),
              { discard: true },
            ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          ),
          Effect.asVoid,
        ),
    ),
    notifyOwner: Effect.fn("AvalonBudget.notifyOwner")(
      (orgId, heldBy) => ownerNotice(orgId, heldBy),
      (effect) => sql.withTransaction(effect).pipe(Effect.mapError(mapError)),
    ),
    admitTask: Effect.fn("AvalonBudget.admitTask")(function* (orgId) {
      if (!(yield* agentWorkLimits)) return true;
      const budget = yield* read(orgId, false);
      return budget.limits.workerUnits === null || budget.workerUnits < budget.limits.workerUnits;
    }),
    promptContext: Effect.fn("AvalonBudget.promptContext")(function* (orgId) {
      if (!(yield* agentWorkLimits)) return "no daily limit";
      const budget = yield* read(orgId, false);
      return budget.limits.leadUnits === null
        ? "no daily limit"
        : `${Math.floor(ownerShare(budget) * 100)}% of today left`;
    }),
    charge: Effect.fn("AvalonBudget.charge")(function* (input) {
      const units = yield* measure(input.usage, { orgId: input.orgId, wakeupId: input.wakeupId });
      const tokensJson = yield* encodeJson(usageJsonValue(input.usage));
      const { day } = yield* period(input.orgId);
      const charged = yield* sql.withTransaction(
        Effect.gen(function* () {
          const existing =
            yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
          if (existing.length === 0) return yield* notFound;
          const [stored] =
            yield* sql<Charge>`SELECT org_id AS "orgId", wakeup_id AS "wakeupId", day, units, tokens_json AS "tokensJson" FROM avalon_budget_charges WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
          if (stored !== undefined && (stored.tokensJson === tokensJson || units <= stored.units))
            return stored;
          const delta = Math.max(0, units - (stored?.units ?? 0));
          const chargedUnits = Math.max(units, stored?.units ?? 0);
          yield* ensure(input.orgId, day);
          const before = yield* snapshot(input.orgId, day);
          if (!Number.isFinite(before.leadUnits + delta)) return yield* invalid;
          const [charged] = yield* sql<{ teammate: number }>`INSERT INTO avalon_budget_charges
              (org_id, wakeup_id, day, units, tokens_json, teammate)
            VALUES (${input.orgId}, ${input.wakeupId}, ${day}, ${chargedUnits}, ${tokensJson},
              ${askedByTeammates(input.orgId, input.wakeupId)})
            ON CONFLICT (org_id, wakeup_id) DO UPDATE SET units = excluded.units,
              tokens_json = excluded.tokens_json, teammate = excluded.teammate
            RETURNING teammate`;
          const teammate = charged?.teammate === 1 ? 1 : 0;
          yield* sql`UPDATE avalon_budget SET lead_units = lead_units + ${delta} WHERE org_id = ${input.orgId} AND day = ${day}`;
          const limit = before.limits.leadUnits;
          const ownerSpent = ownerUnits(before) + delta * (1 - teammate);
          if (teammate === 0 && (yield* agentWorkLimits))
            yield* dailyWarning(input.orgId, ownerSpent, limit);
          // Upkeep keeps its raw SDK price sample; this charge owns the accounting ledger.
          yield* sql`UPDATE avalon_wakeups SET tokens_json = ${tokensJson} WHERE org_id = ${input.orgId}
            AND wakeup_id = ${input.wakeupId} AND kind = 'turn'`;
          return {
            orgId: input.orgId,
            wakeupId: input.wakeupId,
            day: stored?.day ?? day,
            units: chargedUnits,
            tokensJson,
          };
        }),
      );
      if (input.planRoute !== undefined && input.usage.length > 0)
        yield* recordPlanStatus(input.orgId, input.planRoute);
      return charged;
    }, Effect.mapError(mapError)),
    chargeDream: Effect.fn("AvalonBudget.chargeDream")(function* (input) {
      const units = yield* measure(input.usage, { orgId: input.orgId, threadId: input.threadId });
      const tokensJson = yield* encodeJson(usageJsonValue(input.usage));
      const { day } = yield* period(input.orgId);
      const charged = yield* sql.withTransaction(
        Effect.gen(function* () {
          const [stored] = yield* sql<{
            day: string;
            units: number;
            tokensJson: string;
          }>`SELECT day, units, tokens_json AS "tokensJson" FROM avalon_dream_charges WHERE org_id = ${input.orgId} AND thread_id = ${input.threadId} ORDER BY thread_id`;
          if (stored !== undefined && (stored.tokensJson === tokensJson || units <= stored.units))
            return { day: stored.day, units: stored.units };
          const delta = Math.max(0, units - (stored?.units ?? 0));
          const charged = stored?.day ?? day;
          yield* ensure(input.orgId, charged);
          const before = yield* snapshot(input.orgId, charged);
          if (!Number.isFinite(before.leadUnits + delta)) return yield* invalid;
          yield* sql`INSERT INTO avalon_dream_charges (org_id, thread_id, day, units, tokens_json)
            VALUES (${input.orgId}, ${input.threadId}, ${charged}, ${units}, ${tokensJson})
            ON CONFLICT (org_id, thread_id) DO UPDATE SET units = excluded.units,
              tokens_json = excluded.tokens_json`;
          yield* sql`UPDATE avalon_budget SET lead_units = lead_units + ${delta} WHERE org_id = ${input.orgId} AND day = ${charged}`;
          const limit = before.limits.leadUnits;
          const ownerSpent = ownerUnits(before) + delta;
          if (yield* agentWorkLimits) yield* dailyWarning(input.orgId, ownerSpent, limit);
          return { day: charged, units };
        }),
      );
      if (input.planRoute !== undefined && input.usage.length > 0)
        yield* recordPlanStatus(input.orgId, input.planRoute);
      return charged;
    }, Effect.mapError(mapError)),
    chargeTask: Effect.fn("AvalonBudget.chargeTask")(function* (input) {
      const units = yield* measure(input.usage, { orgId: input.orgId, threadId: input.threadId });
      const tokensJson = yield* encodeJson(usageJsonValue(input.usage));
      const { day } = yield* period(input.orgId);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const [stored] = yield* sql<{
            day: string;
            units: number;
            tokensJson: string;
          }>`SELECT day, units, tokens_json AS "tokensJson" FROM avalon_task_charges WHERE org_id = ${input.orgId} AND thread_id = ${input.threadId} ORDER BY thread_id`;
          if (stored !== undefined && (stored.tokensJson === tokensJson || units <= stored.units))
            return { day: stored.day, units: stored.units };
          const delta = Math.max(0, units - (stored?.units ?? 0));
          const charged = stored?.day ?? day;
          yield* ensure(input.orgId, charged);
          const before = yield* snapshot(input.orgId, charged);
          if (!Number.isFinite(before.workerUnits + delta)) return yield* invalid;
          yield* sql`INSERT INTO avalon_task_charges (org_id, thread_id, day, units, tokens_json)
            VALUES (${input.orgId}, ${input.threadId}, ${charged}, ${units}, ${tokensJson})
            ON CONFLICT (org_id, thread_id) DO UPDATE SET units = excluded.units,
              tokens_json = excluded.tokens_json`;
          yield* sql`UPDATE avalon_budget SET worker_units = worker_units + ${delta} WHERE org_id = ${input.orgId} AND day = ${charged}`;
          return { day: charged, units };
        }),
      );
    }, Effect.mapError(mapError)),
  });
});

export const layer = Layer.effect(AvalonBudget, make).pipe(
  Layer.provideMerge(CompanySettings.layer),
);
