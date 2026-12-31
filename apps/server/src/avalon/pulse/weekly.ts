import type { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEvent, MemoryItemHead } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { buildWeeklySpaceBrief, formatFigureLine } from "../spaceEngine/brief/index.ts";
import { plural } from "../text.ts";
import { quietPromises } from "./quietPromises.ts";
import { pastSevenDays, weekMeasure } from "./weekMeasure.ts";

export const WEEKLY_RULE =
  "This is the weekly brief, the owner's one post this morning. The week's figures are Avalon Flow's lines from your Spaces: each Space's brief figures, what is waiting and overdue, what comes due next week, and how Avalon Flow kept its promises. Put every figure on the page exactly as given, never retyped, rounded or added to. In a few short lines: what matters most this week and why, and each decision as what you did or will do and how to stop it.";

/** The seeded weekly check-in's schedule (`checkin-<slug>`), which arrives as a pulse event. */
const WEEKLY_CHECK_IN = "checkin-weekly";
/** A page the week's figures go on: the weekly brief, or the morning one on its day. */
export const wantsWeekly = (events: ReadonlyArray<AvalonEvent>) =>
  events.some(
    (event) =>
      (event._tag === "routine" && event.weekly === true) ||
      (event._tag === "pulse" &&
        (event.checkIn?.scheduleId === WEEKLY_CHECK_IN || event.checkIn?.figures === true)),
  );
/** The seeded morning check-in, which carries what the retired morning brief did. */
const MORNING_CHECK_IN = "checkin-morning";
export const isMorningCheckIn = (event: AvalonEvent) =>
  event._tag === "pulse" && event.checkIn?.scheduleId === MORNING_CHECK_IN;
/** The seeded evening check-in, which carries what the retired evening summary did. */
const EVENING_CHECK_IN = "checkin-evening";
export const isEveningCheckIn = (event: AvalonEvent) =>
  event._tag === "pulse" && event.checkIn?.scheduleId === EVENING_CHECK_IN;

/** The week for the agent to judge, built from live Spaces. Undefined when quiet. */
export const buildWeeklySection = Effect.fn("AvalonLeadPrompt.weekly")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly chatId?: AvalonChatId | undefined;
}) {
  const brief = yield* buildWeeklySpaceBrief(input);
  if (brief.empty) return undefined;
  return {
    week: brief.week,
    ...(brief.overdue.length === 0 ? {} : { overdue: brief.overdue }),
    ...(brief.comingUp.length === 0 ? {} : { comingUp: brief.comingUp }),
    ...(brief.byPerson.length === 0 ? {} : { byPerson: brief.byPerson }),
  };
});

const ownersOnly = Effect.fn("AvalonWeekly.ownersOnly")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [audience] = yield* sql<{ people: number; others: number }>`SELECT COUNT(*) AS people,
      COUNT(*) FILTER (WHERE NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))}) AS others
    FROM avalon_chat_members m WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId}
      AND m.principal_kind = 'person' AND m.left_at IS NULL`;
  return audience !== undefined && audience.people > 0 && audience.others === 0;
});

const measureLines = Effect.fn("AvalonWeekly.measureLines")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const counts = yield* weekMeasure({ orgId, ...(yield* pastSevenDays(orgId, now)) });
  return [
    ...(counts.unasked === 0
      ? []
      : [
          `Unasked: ${plural(counts.unasked, "turn", "turns")} with a message, ${counts.withCard} with something ready to act on.`,
        ]),
    ...(counts.withCard === 0
      ? []
      : [
          `Of those: ${counts.acted} acted on as shown, ${counts.changed} changed first, ${counts.dismissed} dismissed, ${counts.left} unanswered.`,
        ]),
    ...(counts.asked === 0
      ? []
      : [
          `Asked: ${plural(counts.asked, "turn", "turns")}, ${counts.askedCorrected} followed by a same-day message after a card was dismissed or changed.`,
        ]),
    ...(counts.due === 0
      ? []
      : [
          `Things Avalon Flow said it would do: ${counts.due} came due, ${counts.kept} on time, ${counts.late} late, ${counts.missed} missed.`,
        ]),
  ];
});

export const WEEK_FIGURES_TITLE = "The week, from Avalon Flow's Spaces";

/**
 * The week's figures added to the weekly check-in's message from live Spaces: every Space's brief
 * figures (for owners only), waiting/overdue items, coming up next week, promises no reminder
 * covers, and how Avalon Flow did.
 * Quiet (`""`) when there is nothing to say.
 */
export const weeklyFigures = Effect.fn("AvalonWeekly.figures")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly chatId?: AvalonChatId | undefined;
  /** What `openPromises` read, for the ones no reminder will bring up. */
  readonly promises?: ReadonlyArray<MemoryItemHead> | undefined;
}) {
  const brief = yield* buildWeeklySpaceBrief(input);
  const owners = input.chatId !== undefined && (yield* ownersOnly(input.orgId, input.chatId));
  const orNone = (what: string) =>
    Effect.catch(() => Effect.logWarning(what).pipe(Effect.as<ReadonlyArray<string>>([])));
  const measure = owners
    ? yield* measureLines(input.orgId, input.now).pipe(orNone("Avalon weekly measure unavailable"))
    : [];
  const promises = owners
    ? yield* quietPromises(input.orgId, input.now, input.promises ?? []).pipe(
        orNone("Avalon weekly promises unavailable"),
      )
    : [];
  const block = (title: string, lines: ReadonlyArray<string>) =>
    lines.length === 0 ? [] : [`${title}:`, ...lines.map((line) => `- ${line}`)];

  const blocks = [
    ...brief.figureGroups.map((group) =>
      block(group.spaceName, group.figures.map(formatFigureLine)),
    ),
    block("New amounts", brief.amounts),
    block("Waiting and overdue", brief.overdue),
    block("Coming up", brief.comingUp),
    block("Who holds what", brief.byPerson),
    block("Promises nobody is being reminded of", promises),
    block("How Avalon Flow did", measure),
  ].filter((lines) => lines.length > 0);

  if (blocks.length === 0) return "";
  return [`${WEEK_FIGURES_TITLE}, ${brief.week}`, ...blocks.map((lines) => lines.join("\n"))].join(
    "\n\n",
  );
});
