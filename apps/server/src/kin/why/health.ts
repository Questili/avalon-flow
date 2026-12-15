import {
  KIN_WHY_HEALTH_LATER_KINDS,
  KIN_WHY_PAGE_SIZE,
  KinWhyHealthEntry,
  KinTroubleCause,
  type KinWhyCode,
  type KinWhyHealthInput,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { agentWorkLimits } from "../agentWorkLimits.ts";
import { unreadableSenderCheckMailboxes } from "../arrivals/senderCheckHealth.ts";
import { MINUTE_MS, WEEK_MS } from "../durations.ts";
import type { KinBudget } from "../lead/KinBudget.ts";
import type { KinPictures } from "../pictures/KinPictures.ts";
import type { KinPushSender } from "../push/KinPushSenderService.ts";
import { allowance as scheduledAllowance } from "../scheduled/runs.ts";
import { personAccess } from "../scheduled/rows.ts";
import { requireOwnerZone } from "../work/recordRows.ts";
import { whyHealthState } from "./healthState.ts";

type Kind = KinWhyHealthEntry["kind"];
const LATER_KINDS: ReadonlySet<string> = new Set(KIN_WHY_HEALTH_LATER_KINDS);
const decode = Schema.decodeUnknownEffect(Schema.toType(KinWhyHealthEntry));
const isCause = Schema.is(KinTroubleCause);
const time = (value: number | null) => (value === null ? null : DateTime.makeUnsafe(value));

// Settings accept arbitrary strings; only model identifiers belong in a diagnostic record.
const modelId = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/u;

export const readHealth = Effect.fn("KinWhy.readHealth")(function* (
  { orgId, after, acceptKinds }: KinWhyHealthInput,
  settings: ServerSettings | undefined,
  {
    budget,
    pictures,
    sender,
  }: {
    readonly budget: Option.Option<KinBudget["Service"]>;
    readonly pictures: Option.Option<KinPictures["Service"]>;
    readonly sender: Option.Option<KinPushSender["Service"]>;
  },
) {
  const accepted = new Set<string>(acceptKinds ?? []);
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const local = DateTime.makeZonedUnsafe(now, { timeZone: yield* requireOwnerZone(orgId) });
  const resetMonth = DateTime.toEpochMillis(
    DateTime.add(DateTime.startOf(local, "month"), { months: 1 }),
  );
  const month = DateTime.formatIsoDate(local).slice(0, 7);
  const entries: Array<KinWhyHealthEntry> = [];
  // Every allowance here holds work only while the host applies limits; otherwise show the count alone.
  const limitsOn = yield* agentWorkLimits;
  const add = Effect.fn("KinWhy.healthEntry")(function* (
    kind: Kind,
    id: string,
    code: KinWhyCode,
    options: {
      readonly used?: number;
      readonly limit?: number | null;
      readonly resetsAt?: number;
      readonly at?: number;
      readonly personId?: string;
      readonly personName?: string;
      readonly providerId?: string;
      readonly mailbox?: string;
      readonly total?: number;
    } = {},
  ) {
    if (LATER_KINDS.has(kind) && !accepted.has(kind)) return;
    if (after !== undefined && (kind < after.kind || (kind === after.kind && id <= after.id)))
      return;
    entries.push(
      yield* decode({
        kind,
        id,
        code: !limitsOn && code === "no_allowance_limit" ? "allowance" : code,
        used: options.used ?? null,
        limit: limitsOn ? (options.limit ?? null) : null,
        at: time(options.at ?? null),
        resetsAt: time(options.resetsAt ?? null),
        personId: options.personId ?? null,
        personName: options.personName ?? null,
        providerId: options.providerId ?? null,
        ...(options.mailbox === undefined ? {} : { mailbox: options.mailbox }),
        ...(options.total === undefined ? {} : { total: options.total }),
      }),
    );
  });
  const allowance = (
    kind: Kind,
    id: string,
    used: number,
    limit: number | null,
    resetsAt: number,
  ) =>
    add(kind, id, limit === null ? "no_allowance_limit" : "allowance", { used, limit, resetsAt });
  if (Option.isSome(budget)) {
    const usage = yield* budget.value.allowance(orgId);
    yield* allowance(
      "agent_units",
      "daily",
      usage.ownerUnits,
      usage.limits.leadUnits,
      usage.nextReset,
    );
    yield* allowance(
      "teammate_units",
      "daily",
      usage.teammates,
      usage.limits.teammateUnits ?? null,
      usage.nextReset,
    );
    yield* allowance(
      "delegated_units",
      "daily",
      usage.workerUnits,
      usage.limits.workerUnits,
      usage.nextReset,
    );
  }
  if (Option.isSome(pictures)) {
    const usage = yield* pictures.value.allowance(orgId);
    yield* allowance("pictures", "monthly", usage.used, usage.limit, resetMonth);
  }

  const max = KIN_WHY_PAGE_SIZE + 1;
  const from = (kind: Kind, column: ReturnType<typeof sql.literal>) =>
    after === undefined || kind > after.kind
      ? sql``
      : kind === after.kind
        ? sql`AND ${column} > ${after.id}`
        : sql`AND 0`;
  for (const row of yield* sql<{ id: string; name: string }>`
    SELECT p.person_id AS id, p.display_name AS name FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      ${from("scheduled_runs", sql.literal("p.person_id"))}
    ORDER BY p.person_id LIMIT ${max}`) {
    const person = yield* personAccess(sql, orgId, row.id);
    if (person === undefined) continue;
    const usage = yield* scheduledAllowance(sql, orgId, row.id, person, now);
    yield* add("scheduled_runs", row.id, "allowance", {
      personId: row.id,
      personName: row.name,
      used: usage.usedToday,
      limit: usage.cap,
      resetsAt: usage.reset,
    });
  }

  for (const row of yield* sql<{ id: string; fired: number; cap: number }>`
    SELECT r.rule_id AS id, CASE WHEN r.month = ${month} THEN r.fired ELSE 0 END AS fired,
      r.monthly_cap AS cap FROM kin_mail_rules r
    JOIN kin_connections c ON c.org_id = r.org_id AND c.connection_id = r.connection_id
    WHERE r.org_id = ${orgId} AND r.state = 'on' AND c.person_id IS NULL
      AND NOT (
        json_valid(r.match_json)
        AND json_type(r.match_json, '$.classes') = 'array'
        AND EXISTS (
          SELECT 1 FROM json_each(r.match_json, '$.classes')
          WHERE value = 'known_biller'
        )
      )
      ${from("mail_rule_allowance", sql.literal("r.rule_id"))}
    ORDER BY r.rule_id LIMIT ${max}`) {
    yield* allowance("mail_rule_allowance", row.id, row.fired, row.cap, resetMonth);
  }

  for (const row of yield* sql<{ id: string; cause: string; openedAt: number }>`
    SELECT t.trouble_id AS id, t.cause, t.opened_at AS openedAt
    FROM kin_troubles t WHERE t.org_id = ${orgId} AND t.closed_at IS NULL
      ${from("host_trouble", sql.literal("t.trouble_id"))}
    ORDER BY t.trouble_id LIMIT ${max}`)
    yield* add("host_trouble", row.id, isCause(row.cause) ? row.cause : "unknown", {
      at: row.openedAt,
    });

  for (const [providerId, preference] of Object.entries(settings?.providerModelPreferences ?? {})) {
    if (!modelId.test(providerId)) continue;
    for (const model of new Set(preference.hiddenModels))
      if (modelId.test(model))
        yield* add("hidden_model", `${providerId}:${model}`, "hidden_model", { providerId });
  }
  for (const row of yield* sql<{
    id: string;
    providerId: string;
    window: "weekly" | "monthly";
    at: number;
    reset: number;
  }>`
    WITH warnings AS (
      SELECT provider_instance_id || ':' || window_kind || ':' || reset_minute AS id,
        provider_instance_id AS providerId, window_kind AS window, MAX(warned_at) AS at, reset_minute AS reset
      FROM kin_provider_plan_notices WHERE org_id = ${orgId} AND warned_at >= ${now - WEEK_MS}
        AND reset_minute * ${MINUTE_MS} > ${now}
      GROUP BY provider_instance_id, window_kind, reset_minute
    )
    SELECT * FROM warnings WHERE 1 = 1 ${from("provider_plan", sql.literal("id"))}
    ORDER BY id LIMIT ${max}`)
    if (modelId.test(row.providerId))
      yield* add(
        "provider_plan",
        row.id,
        row.window === "weekly" ? "plan_weekly" : "plan_monthly",
        { at: row.at, resetsAt: row.reset * MINUTE_MS, providerId: row.providerId },
      );

  // Migration status belongs to this database rather than to one company.
  const [migration] = yield* sql<{
    version: number;
  }>`SELECT MAX(migration_id) AS version FROM kin_sql_migrations`;
  if (migration?.version != null)
    yield* add("migration", "kin", "migration_applied", { used: migration.version });

  const runtime = whyHealthState(sql);
  yield* add(
    "memory_repository",
    "memory",
    runtime.memory === undefined
      ? "unknown"
      : runtime.memory.has(orgId)
        ? "memory_configured"
        : "health_unconfigured",
  );
  yield* add(
    "github_guard",
    "guard",
    runtime.guard === "ready"
      ? "guard_ready"
      : runtime.guard === "unavailable"
        ? "guard_unavailable"
        : runtime.guard === "not_configured"
          ? "health_unconfigured"
          : "unknown",
  );
  yield* add("background_errors", "trigger_handler", "background_error_count", {
    used: runtime.handlerErrors.get(orgId) ?? 0,
  });
  if (Option.isSome(sender))
    yield* add("background_errors", "push_log", "background_error_count", {
      used: yield* sender.value.lostDecisions,
    });
  const pulseError = runtime.pulseErrors.get(orgId);
  if (pulseError !== undefined)
    yield* add("background_errors", "pulse", "background_error_count", {
      used: pulseError.count,
      at: pulseError.since,
    });

  const pageMiss = runtime.pageMisses.get(orgId);
  if (pageMiss !== undefined)
    yield* add("background_errors", "scheduled_page", "background_error_count", {
      used: pageMiss.count,
      at: pageMiss.since,
    });

  if (accepted.has("mail_sender_checks"))
    for (const row of yield* unreadableSenderCheckMailboxes(orgId, now))
      yield* add("mail_sender_checks", row.connectionId, "mail_sender_checks_unreadable", {
        used: row.unreadable,
        total: row.total,
        mailbox: row.mailbox,
        at: row.since,
      });

  entries.sort((a, b) =>
    a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const page = entries.slice(0, KIN_WHY_PAGE_SIZE);
  const last = page.at(-1);
  return {
    entries: page,
    next:
      entries.length > KIN_WHY_PAGE_SIZE && last !== undefined
        ? { kind: last.kind, id: last.id }
        : null,
  };
});
