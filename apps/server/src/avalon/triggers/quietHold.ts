import {
  type AvalonAgentId,
  type AvalonChatId,
  AvalonMessageRelay,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonPersonQuietHours,
  formatAvalonWhen,
  AVALON_TEXT_LOCALE,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { WriteAudience } from "../chat/AvalonChatRepository.ts";
import { turnChat } from "../lead/Audience.ts";
import { isInQuietHours, validZone } from "../runtime/NotificationPolicy.ts";
import { ownerZone } from "../work/recordRows.ts";
import { stillAway, storedWorkHours, workingAt } from "./quietHours.ts";
import { MINUTE_MS } from "../durations.ts";

export { validZone };

/** A message they sent this recently is one a line to them answers, whatever the hour. */
export const ANSWERS_WITHIN_MS = 10 * MINUTE_MS;
const decodeJsonQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonPersonQuietHours));
const encodeRelay = Schema.encodeEffect(Schema.fromJsonString(AvalonMessageRelay));

/**
 * `personId`'s quiet hours, working hours, and away status on their own clock.
 * Quiet hours, outside working hours, and away silence alerts only; messages always post immediately.
 */
const personQuietSettings = Effect.fn("AvalonQuiet.config")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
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
      away_until AS away, EXISTS (SELECT 1 FROM avalon_agents a
        WHERE a.org_id = p.org_id AND a.owner_person_id = p.person_id) AS owner
    FROM avalon_people p WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`;
  const [settings] = yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours
    FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
  const owner = person?.owner === 1;
  const company = yield* ownerZone(orgId);
  const own = validZone(person?.zone) ?? company;
  const zone = owner ? company : own;
  // Quiet hours hold only once the person or the company sets them.
  const quiet = Option.getOrUndefined(
    Option.orElse(decodeJsonQuiet(person?.quiet ?? undefined), () =>
      decodeJsonQuiet(settings?.hours),
    ),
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
  _orgId: AvalonOrgId,
  _personId: AvalonPersonId,
  change: Effect.Effect<A, E, R>,
) => change;

/** Quiet hours mute alerts only and no longer hold posts, so company changes need no re-holding. */
export const reholdEveryoneAfter = <A, E, R>(_orgId: AvalonOrgId, change: Effect.Effect<A, E, R>) =>
  change;

/** Messages are never withheld for quiet hours; always reports free now. */
export const personQuiet = Effect.fn("AvalonQuiet.person")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  now: number,
) {
  const { zone } = yield* personQuietSettings(orgId, personId);
  return {
    quiet: false as boolean,
    why: undefined as "quiet" | "off" | "away" | undefined,
    endsAt: now,
    zone,
  };
});

/** The day `personId` is back on, on their calendar, while they are away now; else undefined. */
export const awayBackOn = Effect.fn("AvalonQuiet.awayBackOn")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ away: string | null }>`SELECT away_until AS away FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  if (person?.away == null) return undefined;
  const { own } = yield* personQuietSettings(orgId, personId);
  return stillAway(person.away, own, yield* Clock.currentTimeMillis) ? person.away : undefined;
});

/**
 * Whether `personId` is currently away, in their quiet hours, or outside their working hours
 * (on their own clock). Used to silence alerts and inform askers; messages always post at once.
 */
export const personHoldNow = Effect.fn("AvalonQuiet.holdNow")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  at?: number,
) {
  const { zone, own, quiet, workHours, away } = yield* personQuietSettings(orgId, personId);
  const now = at ?? (yield* Clock.currentTimeMillis);
  // Away and off hours still let people and requested replies ring; quiet hours do not.
  if (quiet !== undefined && isInQuietHours(now, zone, quiet)) return "quiet" as const;
  if (away !== null && stillAway(away, own, now)) return "away" as const;
  if (workHours !== undefined && !workingAt(workHours, own, now)) return "off" as const;
  return undefined;
});

/** Messages post immediately during quiet hours; never withholds. */
export const holdIfQuiet = Effect.fn("AvalonQuiet.hold")(
  (_input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly personId: AvalonPersonId;
    readonly kind: string;
    readonly body: string;
    readonly audience: WriteAudience;
    readonly wakeupId?: string | undefined;
  }) => Effect.succeed(false),
);

/**
 * When a held line reaches them, in their own zone: "07:00 their time (Tue 17 Nov)", in `locale`
 * (the company's `textLocale` for people, `AVALON_TEXT_LOCALE` for an agent).
 */
export const theirTime = (at: number, zone: string, locale: string) => {
  const part = (style: "time" | "day") =>
    formatAvalonWhen(at, style, { zone, locale }).replace(/,/g, "");
  return `${part("time")} their time (${part("day")})`;
};

/** What the sending agent is told of a held line: "Zoya Sheikh is off until 10:00 their time (Tue 17 Nov)". */
export const heldUntil = (
  name: string,
  held: { readonly at: number; readonly zone: string; readonly why: "quiet" | "off" | "away" },
) =>
  `${name} is ${held.why === "off" ? "off" : held.why === "away" ? "away" : "in quiet hours"} until ${theirTime(held.at, held.zone, AVALON_TEXT_LOCALE)}`;

/** Messages post immediately during quiet hours; never withholds. */
export const holdFor = Effect.fn("AvalonQuiet.holdFor")(
  (_input: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId | undefined;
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
 * as Avalon's own row; `waits` makes it wait on their answer. `key` names it, so a retried call
 * holds nothing more. Returns when it posts.
 */
export const holdLine = Effect.fn("AvalonQuiet.holdLine")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly personId: AvalonPersonId;
  readonly key: string;
  readonly body: string;
  readonly audience: WriteAudience;
  readonly at: number;
  readonly quiet?: "quiet" | "off" | "away" | undefined;
  readonly deferred?: "scheduled" | "check_in" | undefined;
  readonly told?: "relay_delivery" | "relay_waiting" | "recipient_not_signed_in" | undefined;
  readonly wakeupId?: string | undefined;
  readonly agentId?: AvalonAgentId | undefined;
  readonly waits?: boolean;
  /** Another person's words the agent passes on, drawn as sent by them when it posts. */
  readonly relay?: AvalonMessageRelay | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [held] = yield* sql<{ at: number }>`SELECT deliver_at AS at FROM avalon_held_posts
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
  yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
      audience, held_at, deliver_at, agent_id, waits, why_code, why_wakeup_id, relay_json)
    VALUES (${SecureRandom.uuidV4Unsafe()}, ${input.orgId}, ${input.chatId}, ${input.personId},
      ${input.key}, ${input.body}, ${input.audience}, ${yield* Clock.currentTimeMillis},
      ${input.at}, ${input.agentId ?? null}, ${input.waits === true ? 1 : 0}, ${why}, ${input.wakeupId ?? null},
      ${input.relay === undefined ? null : yield* encodeRelay(input.relay).pipe(Effect.orDie)})`;
  const reason = input.deferred ?? input.quiet;
  if (reason !== undefined)
    yield* AvalonBlocks.record({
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
export const relayWakeup = (key: string) =>
  new RegExp(String.raw`^${STORED_ID.relay}([^:]+):`).exec(key)?.[1];

/** Whether the relays of turns `a` and `b` were raised from the same chat (`turnChat`). */
export const sameAsk = Effect.fn("AvalonQuiet.sameAsk")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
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

export const cancelHeld = Effect.fn("AvalonQuiet.cancelHeld")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
  chat: Pick<AvalonChatService["Service"], "dismissArrival">,
) {
  if (ids.length === 0) return 0;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const dropped = yield* sql<{ kind: string }>`DELETE FROM avalon_held_posts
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
export const urgentNow = Effect.fn("AvalonQuiet.urgent")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly wakeupId: string | undefined;
    readonly reason: string;
  },
  chat: Pick<AvalonChatService["Service"], "dismissArrival">,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.logInfo("Avalon urgent message", input);
  if (input.wakeupId === undefined) return 0;
  const held = yield* sql<{ holdId: string; kind: string }>`SELECT hold_id AS "holdId", kind
    FROM avalon_held_posts WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
      AND person_id = ${input.personId} AND agent_id = ${input.agentId}
      AND delivered_at IS NULL AND substr(kind, 1, 10) = ${STORED_ID.relay}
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
export const agentQuietUntil = Effect.fn("AvalonQuiet.agent")(
  (_orgId: AvalonOrgId, _agentId: AvalonAgentId, _at: number) =>
    Effect.succeed(undefined as number | undefined),
);

/** Quiet hours mute alerts only; posts and deliveries are never delayed. */
export const personQuietUntil = Effect.fn("AvalonQuiet.personUntil")(
  (_orgId: AvalonOrgId, _personId: AvalonPersonId, _at: number) =>
    Effect.succeed(undefined as number | undefined),
);
