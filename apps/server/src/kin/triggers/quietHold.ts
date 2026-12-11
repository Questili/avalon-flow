import {
  type KinAgentId,
  type KinChatId,
  KinMessageRelay,
  type KinOrgId,
  type KinPersonId,
  KinPersonQuietHours,
  formatKinWhen,
  KIN_TEXT_LOCALE,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as KinBlocks from "../blocks/KinBlocks.ts";
import type { KinChatService } from "../chat/KinChatServiceKey.ts";
import type { WriteAudience } from "../chat/KinChatRepository.ts";
import { turnChat } from "../lead/Audience.ts";
import { evaluateNotificationPolicy, validZone } from "../runtime/NotificationPolicy.ts";
import { ownerZone } from "../work/recordRows.ts";
import { KIN_DEFAULT_QUIET_HOURS, stillAway, storedWorkHours, workingAt } from "./quietHours.ts";
import { MINUTE_MS } from "../durations.ts";

export { validZone };

/** A message they sent this recently is one a line to them answers, whatever the hour. */
export const ANSWERS_WITHIN_MS = 10 * MINUTE_MS;
const decodeJsonQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(KinPersonQuietHours));
const encodeRelay = Schema.encodeEffect(Schema.fromJsonString(KinMessageRelay));

/**
 * `personId`'s quiet hours, working hours, and away status on their own clock.
 * Quiet hours, outside working hours, and away silence alerts only; messages always post immediately.
 */
const personQuietConfig = Effect.fn("KinQuiet.config")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{
    zone: string | null;
    owner: number;
    quiet: string | null;
    workHours: string | null;
    away: string | null;
  }>`
    SELECT time_zone AS zone, quiet_hours_json AS quiet, work_hours_json AS "workHours",
      away_until AS away, EXISTS (SELECT 1 FROM kin_agents a
        WHERE a.org_id = p.org_id AND a.owner_person_id = p.person_id) AS owner
    FROM kin_people p WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`;
  const [settings] = yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours
    FROM kin_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
  const owner = person?.owner === 1;
  const company = yield* ownerZone(orgId);
  const own = validZone(person?.zone) ?? company;
  const zone = owner ? company : own;
  const quiet = Option.getOrElse(
    Option.orElse(decodeJsonQuiet(person?.quiet ?? undefined), () =>
      decodeJsonQuiet(settings?.hours),
    ),
    () => KIN_DEFAULT_QUIET_HOURS,
  );
  return {
    zone,
    own,
    quiet,
    workHours: storedWorkHours(person?.workHours ?? null),
    away: person?.away ?? null,
  };
});

/** Quiet hours mute alerts only and no longer hold posts, so profile changes need no re-holding. */
export const reholdAfter = <A, E, R>(
  _orgId: KinOrgId,
  _personId: KinPersonId,
  change: Effect.Effect<A, E, R>,
) => change;

/** Quiet hours mute alerts only and no longer hold posts, so company changes need no re-holding. */
export const reholdEveryoneAfter = <A, E, R>(_orgId: KinOrgId, change: Effect.Effect<A, E, R>) =>
  change;

/** Messages are never withheld for quiet hours; always reports free now. */
export const personQuiet = Effect.fn("KinQuiet.person")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  now: number,
) {
  const { zone } = yield* personQuietConfig(orgId, personId);
  return {
    quiet: false as boolean,
    why: undefined as "quiet" | "off" | "away" | undefined,
    endsAt: now,
    zone,
  };
});

/** The day `personId` is back on, on their calendar, while they are away now; else undefined. */
export const awayBackOn = Effect.fn("KinQuiet.awayBackOn")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ away: string | null }>`SELECT away_until AS away FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  if (person?.away == null) return undefined;
  const { own } = yield* personQuietConfig(orgId, personId);
  return stillAway(person.away, own, yield* Clock.currentTimeMillis) ? person.away : undefined;
});

/**
 * Whether `personId` is currently away, in their quiet hours, or outside their working hours
 * (on their own clock). Used to silence alerts and inform askers; messages always post at once.
 */
export const personHoldNow = Effect.fn("KinQuiet.holdNow")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  at?: number,
) {
  const { zone, own, quiet, workHours, away } = yield* personQuietConfig(orgId, personId);
  const now = at ?? (yield* Clock.currentTimeMillis);
  if (away !== null && stillAway(away, own, now)) return "away" as const;
  const decision = evaluateNotificationPolicy({
    recipientId: personId,
    recipientZone: zone,
    itemKey: "person_hold",
    nowMs: now,
    quietHours: quiet,
    priority: "normal",
    orgPaused: false,
    recentDeliveryKeys: [],
  });
  if (decision.action === "defer") return "quiet" as const;
  if (workHours !== undefined && !workingAt(workHours, own, now)) return "off" as const;
  return undefined;
});

/** Messages post immediately during quiet hours; never withholds. */
export const holdIfQuiet = Effect.fn("KinQuiet.hold")(
  (_input: {
    readonly orgId: KinOrgId;
    readonly chatId: KinChatId;
    readonly personId: KinPersonId;
    readonly kind: string;
    readonly body: string;
    readonly audience: WriteAudience;
    readonly wakeupId?: string | undefined;
  }) => Effect.succeed(false),
);

/**
 * When a held line reaches them, in their own zone: "07:00 their time (Tue 17 Nov)", in `locale`
 * (the company's `textLocale` for people, `KIN_TEXT_LOCALE` for an agent).
 */
export const theirTime = (at: number, zone: string, locale: string) => {
  const part = (style: "time" | "day") =>
    formatKinWhen(at, style, { zone, locale }).replace(/,/g, "");
  return `${part("time")} their time (${part("day")})`;
};

/** What the sending agent is told of a held line: "Zoya Sheikh is off until 10:00 their time (Tue 17 Nov)". */
export const heldUntil = (
  name: string,
  held: { readonly at: number; readonly zone: string; readonly why: "quiet" | "off" | "away" },
) =>
  `${name} is ${held.why === "off" ? "off" : held.why === "away" ? "away" : "in quiet hours"} until ${theirTime(held.at, held.zone, KIN_TEXT_LOCALE)}`;

/** Messages post immediately during quiet hours; never withholds. */
export const holdFor = Effect.fn("KinQuiet.holdFor")(
  (_input: {
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
    readonly chatId: KinChatId | undefined;
    readonly unasked?: boolean;
  }) =>
    Effect.succeed(
      undefined as
        | { readonly at: number; readonly zone: string; readonly why: "quiet" | "off" | "away" }
        | undefined,
    ),
);

/**
 * Stores one line for `personId` to post at `at` (`deliverHeld`), as `agentId` when given, else
 * as Kin's own row; `waits` makes it wait on their answer. `key` names it, so a retried call
 * holds nothing more. Returns when it posts.
 */
export const holdLine = Effect.fn("KinQuiet.holdLine")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly personId: KinPersonId;
  readonly key: string;
  readonly body: string;
  readonly audience: WriteAudience;
  readonly at: number;
  readonly quiet?: "quiet" | "off" | "away" | undefined;
  readonly deferred?: "scheduled" | "check_in" | undefined;
  readonly told?: "relay_delivery" | "relay_waiting" | "recipient_not_signed_in" | undefined;
  readonly wakeupId?: string | undefined;
  readonly agentId?: KinAgentId | undefined;
  readonly waits?: boolean;
  /** Another person's words the agent passes on, drawn as sent by them when it posts. */
  readonly relay?: KinMessageRelay | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [held] = yield* sql<{ at: number }>`SELECT deliver_at AS at FROM kin_held_posts
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND kind = ${input.key}
    ORDER BY rowid LIMIT 1`;
  if (held !== undefined) return held.at;
  const why =
    input.quiet === "quiet"
      ? "quiet_hours"
      : input.quiet === "off"
        ? "off_hours"
        : input.quiet === "away"
          ? "away"
          : input.waits
            ? "next_check_in"
            : null;
  yield* sql`INSERT INTO kin_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
      audience, held_at, deliver_at, agent_id, waits, why_code, why_wakeup_id, relay_json)
    VALUES (${SecureRandom.uuidV4Unsafe()}, ${input.orgId}, ${input.chatId}, ${input.personId},
      ${input.key}, ${input.body}, ${input.audience}, ${yield* Clock.currentTimeMillis},
      ${input.at}, ${input.agentId ?? null}, ${input.waits === true ? 1 : 0}, ${why}, ${input.wakeupId ?? null},
      ${input.relay === undefined ? null : yield* encodeRelay(input.relay).pipe(Effect.orDie)})`;
  const reason = input.deferred ?? input.quiet;
  if (reason !== undefined)
    yield* KinBlocks.record({
      rule: `hold.${reason}`,
      attempted: input.relay === undefined ? "notice" : "relay",
      place: input.audience,
      orgId: input.orgId,
      chatId: input.chatId,
      personId: input.personId,
      agentId: input.agentId,
      wakeupId: input.wakeupId,
      releaseAt: input.at,
      detail: reason === "check_in" ? "check_in_notice" : (input.told ?? "silent"),
    });
  return input.at;
});

/** The turn a relay's key names (`relayPrefix`), or undefined for any other key. */
export const relayWakeup = (key: string) => /^kin-relay:([^:]+):/.exec(key)?.[1];

/** Whether the relays of turns `a` and `b` were raised from the same chat (`turnChat`). */
export const sameAsk = Effect.fn("KinQuiet.sameAsk")(function* (
  orgId: KinOrgId,
  agentId: KinAgentId,
  a: string,
  b: string,
) {
  if (a === b) return true;
  const [one, two] = [
    yield* turnChat({ orgId, agentId, wakeupId: a }),
    yield* turnChat({ orgId, agentId, wakeupId: b }),
  ];
  return one !== undefined && one.chatId === two?.chatId;
});

export const cancelHeld = Effect.fn("KinQuiet.cancelHeld")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
  chat: Pick<KinChatService["Service"], "dismissArrival">,
) {
  if (ids.length === 0) return 0;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const dropped = yield* sql<{ kind: string }>`DELETE FROM kin_held_posts
      WHERE org_id = ${orgId} AND hold_id IN ${sql.in(ids)} AND delivered_at IS NULL
      RETURNING kind`;
      for (const { kind } of dropped)
        if (relayWakeup(kind) !== undefined) yield* chat.dismissArrival({ orgId, key: kind });
      return dropped.length;
    }),
  );
});

/**
 * The escape from someone's quiet hours: the agent's stated reason, logged, and it rings them.
 * It replaces the relays `agentId` holds for them in `chatId` raised from the chat this turn
 * answers: those are withdrawn, and their count returned.
 */
export const urgentNow = Effect.fn("KinQuiet.urgent")(function* (
  input: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
    readonly personId: KinPersonId;
    readonly chatId: KinChatId;
    readonly wakeupId: string | undefined;
    readonly reason: string;
  },
  chat: Pick<KinChatService["Service"], "dismissArrival">,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.logInfo("Kin urgent message", input);
  if (input.wakeupId === undefined) return 0;
  const held = yield* sql<{ holdId: string; kind: string }>`SELECT hold_id AS "holdId", kind
    FROM kin_held_posts WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
      AND person_id = ${input.personId} AND agent_id = ${input.agentId}
      AND delivered_at IS NULL AND substr(kind, 1, 10) = 'kin-relay:'
    ORDER BY held_at, rowid`;
  const replaced: Array<string> = [];
  for (const row of held) {
    const wakeupId = relayWakeup(row.kind);
    if (
      wakeupId !== undefined &&
      (yield* sameAsk(input.orgId, input.agentId, wakeupId, input.wakeupId))
    )
      replaced.push(row.holdId);
  }
  return yield* cancelHeld(input.orgId, replaced, chat);
});

/** Quiet hours mute alerts only; unprompted turns are never delayed. */
export const agentQuietUntil = Effect.fn("KinQuiet.agent")(
  (_orgId: KinOrgId, _agentId: KinAgentId, _at: number) =>
    Effect.succeed(undefined as number | undefined),
);

/** Quiet hours mute alerts only; posts and deliveries are never delayed. */
export const personQuietUntil = Effect.fn("KinQuiet.personUntil")(
  (_orgId: KinOrgId, _personId: KinPersonId, _at: number) =>
    Effect.succeed(undefined as number | undefined),
);
