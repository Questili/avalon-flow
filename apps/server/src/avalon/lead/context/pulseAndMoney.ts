import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { mailboxPerson } from "../../connections/turnMailbox.ts";
import { setAsideOverdue } from "../../pulse/invoiceAsides.ts";
import { leftGiven } from "../../pulse/leftForCheckIn.ts";
import {
  CHECK_IN_PULSE_RULE,
  EVENING_RULE,
  LEFT_RULE,
  MORNING_RULE,
  PULSE_RULE,
  buildPulseSection,
  checkInIndex,
} from "../../pulse/prompt.ts";
import { morningMoneyFor } from "../../pulse/morningMoney.ts";
import { toldBy } from "../../pulse/told.ts";
import {
  WEEKLY_RULE,
  buildWeeklySection,
  isEveningCheckIn,
  isMorningCheckIn,
  wantsWeekly,
  weeklyFigures,
} from "../../pulse/weekly.ts";
import * as AvalonShell from "../../shell/AvalonShell.ts";
import { budgetFlags } from "../../work/budgets.ts";
import { moneySection, moneySummaryForAgent } from "../../work/moneyViews.ts";
import { sensitiveShown } from "../../work/sensitiveReads.ts";
import { AVALON_OWNER_LEVEL } from "../../work/teamView.ts";
import { MONEY_RULE } from "../../work/workPrompt.ts";
import { quote } from "../quote.ts";
import { PROMPT_HEADINGS, QUOTE_LABELS, promptSectionPlaces } from "./constants.ts";
import {
  LEAD_CONTEXT_SCOPES,
  ownerPart,
  partEntry,
  readFailed,
  type LeadContext,
  type LeadContextProvider,
} from "./types.ts";

// The owner level can see the company's figures, but only a private turn may read a snooze.
const overdueForTurn = Effect.fn("AvalonLeadPrompt.overdueForTurn")(function* (
  ctx: LeadContext,
  clientsOn: boolean,
) {
  return yield* setAsideOverdue({
    orgId: ctx.orgId,
    now: ctx.now,
    viewer: AVALON_OWNER_LEVEL,
    personId: yield* mailboxPerson(ctx.input),
    clientsOn,
  });
});

export const pulseAndMoneyProviders: ReadonlyArray<LeadContextProvider> = [
  {
    id: "pulse.check-ins",
    priority: 350,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const checkIns = yield* checkInIndex(ctx.orgId, ctx.agentId).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon check-in index unavailable", cause).pipe(
            Effect.as([
              "Avalon Flow couldn't read your check-ins this turn, so this is not a sign you have none.",
            ]),
          ),
        ),
      );
      if (checkIns.length === 0) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.checkIns, PROMPT_HEADINGS.checkIns)),
        partEntry(ownerPart("checkIns", checkIns.join("\n"))),
      ];
    }),
  },
  {
    id: "pulse.weekly",
    priority: 390,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (!wantsWeekly(ctx.input.events)) return [];
      const weekly = yield* buildWeeklySection({ orgId: ctx.orgId, now: ctx.now }).pipe(
        Effect.tap(() => sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId })),
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon weekly section unavailable")),
      );
      if (weekly === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.weekly, PROMPT_HEADINGS.weekly)),
          partEntry(
            ownerPart(
              promptSectionPlaces.weekly,
              "Avalon Flow couldn't read the weekly brief details this turn, so don't say there is nothing to report.",
            ),
          ),
        ];
      }
      if (weekly === undefined) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.weekly, PROMPT_HEADINGS.weekly)),
        partEntry(ownerPart("message", WEEKLY_RULE)),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.weekly, weekly, true))),
      ];
    }),
  },
  {
    id: "pulse.morning",
    priority: 400,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: (ctx) =>
      Effect.sync(() => {
        const morning = ctx.input.events.flatMap((event) => {
          const facts = isMorningCheckIn(event)
            ? ctx.input.routineFacts?.get(event.eventId)
            : undefined;
          return facts === undefined ? [] : [{ event: event.eventId, facts }];
        });
        if (morning.length === 0) return [];
        return [
          partEntry(ownerPart(promptSectionPlaces.morning, PROMPT_HEADINGS.morning)),
          partEntry(ownerPart("message", MORNING_RULE)),
          ...morning.map((facts) =>
            partEntry(ownerPart("message", quote(QUOTE_LABELS.morning, facts, true))),
          ),
        ];
      }),
  },
  {
    id: "pulse.evening",
    priority: 410,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: (ctx) =>
      Effect.sync(() => {
        const evening = ctx.input.events.flatMap((event) => {
          const facts = isEveningCheckIn(event)
            ? ctx.input.routineFacts?.get(event.eventId)
            : undefined;
          return facts === undefined ? [] : [{ event: event.eventId, facts }];
        });
        if (evening.length === 0) return [];
        return [
          partEntry(ownerPart(promptSectionPlaces.evening, PROMPT_HEADINGS.evening)),
          partEntry(ownerPart("message", EVENING_RULE)),
          ...evening.map((facts) =>
            partEntry(ownerPart("message", quote(QUOTE_LABELS.evening, facts, true))),
          ),
        ];
      }),
  },
  {
    id: "pulse.left",
    priority: 420,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const checkInEvents = ctx.input.events.flatMap((event) =>
        event._tag === "pulse" && event.checkIn !== undefined ? [event.eventId] : [],
      );
      if (checkInEvents.length === 0) return [];
      const left = yield* leftGiven(ctx.orgId, checkInEvents).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon left lines unavailable")),
      );
      if (left === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.left, PROMPT_HEADINGS.left)),
          partEntry(
            ownerPart(
              promptSectionPlaces.left,
              "Avalon Flow couldn't read what people left for this check-in this turn, so don't say no one left anything.",
            ),
          ),
        ];
      }
      if (left.length === 0) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.left, PROMPT_HEADINGS.left)),
        partEntry(ownerPart("message", LEFT_RULE)),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.left, left, true))),
      ];
    }),
  },
  {
    id: "pulse.attention",
    priority: 430,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const pulseWoke = ctx.input.events.flatMap((event) =>
        event._tag === "pulse" ? event.factKeys : [],
      );
      const checkInEvents = ctx.input.events.flatMap((event) =>
        event._tag === "pulse" && event.checkIn !== undefined ? [event.eventId] : [],
      );
      const checkIn =
        checkInEvents.length === 0
          ? undefined
          : yield* toldBy(ctx.orgId, checkInEvents).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon check-in facts unavailable")),
            );
      const pulse =
        checkIn !== null &&
        ctx.input.events.some(
          (event) =>
            event._tag === "pulse" ||
            (event._tag === "routine" && event.routine === "morning_brief"),
        )
          ? yield* mailboxPerson(ctx.input).pipe(
              Effect.flatMap((person) =>
                buildPulseSection({
                  personId: person ?? undefined,
                  orgId: ctx.orgId,
                  agentId: ctx.agentId,
                  now: ctx.now,
                  wokeFor: pulseWoke,
                  pulseEvents: ctx.input.events.flatMap((event) =>
                    event._tag === "pulse" ? [event.eventId] : [],
                  ),
                  checkIn,
                  checkInEvents,
                  ownAccounts: (ctx.ownRows ?? []).map((row) => ({
                    connection: row.connectionId,
                    account: row.accountLabel ?? row.label,
                  })),
                }),
              ),
              Effect.tap((section) =>
                section?.byProject.some((group) => group.facts.some((fact) => fact.sensitive))
                  ? sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId })
                  : Effect.void,
              ),
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon pulse section unavailable")),
            )
          : undefined;
      if (checkIn === null || pulse === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.pulse, PROMPT_HEADINGS.pulse)),
          partEntry(
            ownerPart(
              "message",
              "Avalon Flow couldn't read what needs attention this turn, so don't say there is nothing new; in one line, say it couldn't be read.",
            ),
          ),
        ];
      }
      if (pulse === undefined) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.pulse, PROMPT_HEADINGS.pulse)),
        partEntry(
          ownerPart(
            "message",
            checkIn !== undefined ? `${PULSE_RULE} ${CHECK_IN_PULSE_RULE}` : PULSE_RULE,
          ),
        ),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.pulse, pulse, true))),
      ];
    }),
  },
  {
    // The morning and weekly brief's own lines (`settlePage`), given before the agent draws its page.
    id: "pulse.page-lines",
    priority: 435,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const chatId = ctx.lane?.chatId;
      const briefs = ctx.input.events.flatMap((event) =>
        isMorningCheckIn(event) || wantsWeekly([event]) ? [event.eventId] : [],
      );
      if (chatId === undefined || briefs.length === 0) return [];
      const lines = yield* Effect.gen(function* () {
        if (!wantsWeekly(ctx.input.events))
          return yield* morningMoneyFor({
            orgId: ctx.orgId,
            chatId,
            now: ctx.now,
            offeredFacts: yield* toldBy(ctx.orgId, briefs),
          });
        const figures = yield* weeklyFigures({ orgId: ctx.orgId, now: ctx.now, chatId });
        return figures.split("\n").filter((line) => line !== "");
      }).pipe(
        Effect.tap((found) =>
          found.length === 0
            ? Effect.void
            : sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId }),
        ),
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon page lines unavailable")),
      );
      if (lines === null)
        return [
          partEntry(
            ownerPart(
              "message",
              "Avalon Flow couldn't read its own lines for the page this turn: say on the page that Money wasn't read, never that there is nothing to report.",
            ),
          ),
        ];
      if (lines.length === 0) return [];
      return [partEntry(ownerPart("message", quote(QUOTE_LABELS.pageLines, lines, true)))];
    }),
  },
  {
    id: "money.brief",
    priority: 440,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const moneyOn = yield* ctx.getMoneyOn();
      const money = moneyOn
        ? yield* Effect.all([
            moneySummaryForAgent(ctx.orgId, ctx.now, AVALON_OWNER_LEVEL),
            budgetFlags(ctx.orgId, ctx.now),
            AvalonShell.get(ctx.orgId).pipe(
              Effect.flatMap((shell) => {
                const clientsOn = AvalonShell.sectionOn(shell, "clients");
                const setAside = AvalonShell.sectionOn(shell, "invoices")
                  ? overdueForTurn(ctx, clientsOn)
                  : Effect.succeed([]);
                return Effect.map(setAside, (rows) => ({ clientsOn, rows }));
              }),
            ),
          ]).pipe(
            Effect.map(([summary, budgets, { clientsOn, rows }]) => {
              const section = moneySection(summary, summary.timeZone, rows, clientsOn);
              return budgets === undefined ? section : { ...section, budgetsOverOrNear: budgets };
            }),
            Effect.tap((section) =>
              section === undefined
                ? Effect.void
                : sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId }),
            ),
            Effect.provideService(SqlClient.SqlClient, ctx.sql),
            Effect.catch(readFailed("Avalon money section unavailable")),
          )
        : undefined;
      if (moneyOn === null || money === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.money, PROMPT_HEADINGS.money)),
          partEntry(
            ownerPart(
              "message",
              "Avalon Flow couldn't read Money this turn, so it is left out; don't say there is nothing to report.",
            ),
          ),
        ];
      }
      if (money === undefined) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.money, PROMPT_HEADINGS.money)),
        partEntry(ownerPart("message", MONEY_RULE)),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.money, money, true))),
      ];
    }),
  },
  {
    id: "money.set-aside",
    priority: 450,
    requiredScopes: [
      LEAD_CONTEXT_SCOPES.standard,
      LEAD_CONTEXT_SCOPES.ownerOnly,
      LEAD_CONTEXT_SCOPES.liveTurn,
    ],
    entries: Effect.fnUntraced(function* (ctx) {
      if (!ctx.ownLevel || ctx.lane?.mode !== "reply") return [];
      const moneyOn = yield* ctx.getMoneyOn();
      if (moneyOn !== false) return [];
      const setAside = yield* AvalonShell.get(ctx.orgId).pipe(
        Effect.flatMap((shell) =>
          AvalonShell.sectionOn(shell, "money") && AvalonShell.sectionOn(shell, "invoices")
            ? overdueForTurn(ctx, AvalonShell.sectionOn(shell, "clients"))
            : Effect.succeed([]),
        ),
        Effect.map((rows) =>
          rows.slice(0, 20).map(({ invoice, number, client, until, by }) => ({
            invoice,
            ...(number === undefined ? {} : { number }),
            client,
            until,
            by,
          })),
        ),
        Effect.tap((rows) =>
          rows.length === 0
            ? Effect.void
            : sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId }),
        ),
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon set-aside invoices unavailable")),
      );
      if (setAside == null || setAside.length === 0) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.setAside, PROMPT_HEADINGS.setAside)),
        partEntry(
          ownerPart(
            "message",
            "These overdue invoices were set aside. Don't raise, chase or ask about them while set aside unless the person brings them up. Leave their decisions as they are.",
          ),
        ),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.setAside, setAside, true))),
      ];
    }),
  },
];
