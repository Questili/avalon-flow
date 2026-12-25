import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnReaders } from "../Audience.ts";
import * as OwnMessages from "../../chat/ownMessages.ts";
import { readablePrivately } from "../../connections/privateCarry.ts";
import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { openAskLines } from "../../questions/AvalonAsks.ts";
import { openCardLines } from "../../spaceEngine/build/ownCards.ts";
import {
  OPEN_QUESTION_HEADINGS,
  askedForSection,
  openQuestionsSection,
  recentDismissals,
  redraftsSection,
} from "../../questions/openQuestions.ts";
import { DECLINED_RULE, declinedRequests } from "../declinedSection.ts";
import { buildAddedAgentGroupDigest } from "../groupDigest.ts";
import { quote } from "../quote.ts";
import { UNDO_RULE, asksUndo, changedLately } from "../undoSection.ts";
import {
  PROMPT_HEADINGS,
  QUOTE_LABELS,
  RECENT_CHAT_UNREADABLE,
  isOutcomeLine,
  promptSectionPlaces,
  questionSectionPlaces,
} from "./constants.ts";
import {
  LEAD_CONTEXT_SCOPES,
  ownerPart,
  partEntry,
  readFailed,
  sharedPart,
  type LeadContextEntry,
  type LeadContextProvider,
} from "./types.ts";

const TAKE_BACK_RULE =
  "Take back one that is settled or wrong now with avalon_ask close; never tell them not to tap it.";

export const chatAndQuestionsProviders: ReadonlyArray<LeadContextProvider> = [
  {
    id: "questions.open",
    priority: 230,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const asked =
        ctx.input.lane === undefined
          ? undefined
          : yield* openQuestionsSection({
              orgId: ctx.orgId,
              chatId: ctx.input.lane.chatId,
              ownerOnly: ctx.ownerOnly,
              now: ctx.now,
              agentId: ctx.agentId,
              wakeupId: ctx.input.wakeupId,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon open questions unavailable")),
            );
      const dismissed =
        ctx.lane === undefined
          ? []
          : yield* recentDismissals({
              orgId: ctx.orgId,
              agentId: ctx.agentId,
              chatId: ctx.lane.chatId,
              now: ctx.now,
              ownerOnly: ctx.ownerOnly,
              wakeupId: ctx.input.wakeupId,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.orElseSucceed(() => []),
            );
      const entries: Array<LeadContextEntry> = [];
      if (asked === null) {
        entries.push(
          partEntry(sharedPart(questionSectionPlaces.openQuestions, "# Open questions")),
          partEntry(
            sharedPart(
              questionSectionPlaces.openQuestions,
              "Avalon Flow couldn't read open questions this turn, so don't ask again something that may already be waiting.",
            ),
          ),
        );
      } else if (asked !== undefined) {
        entries.push(
          partEntry(sharedPart(questionSectionPlaces.openQuestions, asked.heading)),
          partEntry(sharedPart(questionSectionPlaces.openQuestions, asked.body)),
        );
      }
      if (dismissed.length > 0) {
        entries.push(
          partEntry(
            sharedPart(
              questionSectionPlaces.openQuestions,
              `These questions were dismissed without a choice. Do not treat that as approval or ask them again.\n\n${quote(QUOTE_LABELS.dismissedQuestion, dismissed, true)}`,
            ),
          ),
        );
      }
      return entries;
    }),
  },
  {
    id: "questions.asked-here",
    priority: 240,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const askedFor =
        ctx.input.lane === undefined
          ? undefined
          : yield* askedForSection({
              orgId: ctx.orgId,
              agentId: ctx.agentId,
              chatId: ctx.input.lane.chatId,
              now: ctx.now,
              wakeupId: ctx.input.wakeupId,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon questions asked for this chat unavailable")),
            );
      const askLines =
        ctx.input.lane === undefined
          ? []
          : yield* Effect.forEach([openAskLines, openCardLines], (read) =>
              read({
                orgId: ctx.orgId,
                agentId: ctx.agentId,
                chatId: ctx.input.lane!.chatId,
                wakeupId: ctx.input.wakeupId,
              }),
            ).pipe(
              Effect.map((read) => read.flat()),
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.orElseSucceed(() => []),
            );
      const entries: Array<LeadContextEntry> = [];
      if (askedFor === null) {
        entries.push(
          partEntry(sharedPart(questionSectionPlaces.askedHere, OPEN_QUESTION_HEADINGS.askedHere)),
          partEntry(
            sharedPart(
              questionSectionPlaces.askedHere,
              "Avalon Flow couldn't read questions asked for this chat this turn, so don't ask again something that may already be waiting.",
            ),
          ),
        );
      } else if (askedFor !== undefined) {
        entries.push(
          partEntry(sharedPart(questionSectionPlaces.askedHere, askedFor.heading)),
          partEntry(sharedPart(questionSectionPlaces.askedHere, askedFor.body)),
        );
      }
      if (askLines.length > 0) {
        if (askedFor == null) {
          entries.push(
            partEntry(
              sharedPart(questionSectionPlaces.askedHere, OPEN_QUESTION_HEADINGS.askedHere),
            ),
          );
        }
        entries.push(
          partEntry(
            sharedPart(
              questionSectionPlaces.askedHere,
              quote(QUOTE_LABELS.eventData, { openAsks: askLines }, true),
            ),
          ),
          partEntry(sharedPart(questionSectionPlaces.askedHere, TAKE_BACK_RULE)),
        );
      }
      return entries;
    }),
  },
  {
    id: "chat.unread",
    priority: 250,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.input.lane === undefined) return [];
      const laneId = ctx.input.lane.chatId;
      const unread = yield* Effect.gen(function* () {
        const checkingIn =
          ctx.ownerOnly &&
          ctx.input.events.some((event) => event._tag === "pulse" && event.checkIn !== undefined);
        const [lead] = checkingIn
          ? yield* ctx.sql<{ personId: string }>`SELECT owner_person_id AS "personId"
                FROM avalon_agents WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId}`
          : [];
        const others =
          lead === undefined
            ? []
            : yield* OwnMessages.ownerSideChats({
                orgId: ctx.orgId,
                agentId: ctx.agentId,
                personId: lead.personId,
              });
        const found = yield* OwnMessages.ownUnread({
          orgId: ctx.orgId,
          agentId: ctx.agentId,
          chatIds: [laneId, ...others.filter((chatId) => chatId !== laneId)],
          shared: !ctx.ownerOnly,
          turnReaders: yield* turnReaders({
            orgId: ctx.orgId,
            agentId: ctx.agentId,
            wakeupId: ctx.input.wakeupId,
          }),
        });
        // As recent history: what a turn private to someone posted stays theirs.
        const shown = yield* readablePrivately(
          { orgId: ctx.orgId, agentId: ctx.agentId, wakeupId: ctx.input.wakeupId },
          found.shown,
        );
        return { shown, total: found.total - (found.shown.length - shown.length) };
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon unread messages unavailable")),
      );
      if (unread === null) {
        return [
          partEntry(sharedPart(promptSectionPlaces.unread, PROMPT_HEADINGS.unread)),
          partEntry(
            sharedPart(
              promptSectionPlaces.unread,
              "Avalon Flow couldn't read which of your messages still have no answer or reaction this turn, so don't say they were all answered or reacted to.",
            ),
          ),
        ];
      }
      if (unread.shown.length === 0) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.unread, PROMPT_HEADINGS.unread)),
        partEntry(
          sharedPart(
            "unread",
            ctx.unreadLines(unread, ctx.input.lane.chatId, (at) =>
              ctx.chatClock(at, ctx.now, ctx.timeZone),
            ),
          ),
        ),
      ];
    }),
  },
  {
    id: "questions.drafts-back",
    priority: 260,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.input.lane === undefined || ctx.laneChat?.kind !== "direct") return [];
      const redrafts = yield* redraftsSection(
        { orgId: ctx.orgId, agentId: ctx.agentId, wakeupId: ctx.input.wakeupId },
        ctx.input.lane.chatId,
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon drafts back from Changes first unavailable")),
      );
      if (redrafts === null) {
        return [
          partEntry(ownerPart(questionSectionPlaces.draftsBack, OPEN_QUESTION_HEADINGS.draftsBack)),
          partEntry(
            ownerPart(
              questionSectionPlaces.draftsBack,
              "Avalon Flow couldn't read which drafts were sent back for changes this turn, so don't say none were sent back.",
            ),
          ),
        ];
      }
      if (redrafts === undefined) return [];
      return [
        partEntry(ownerPart(questionSectionPlaces.draftsBack, redrafts.heading)),
        partEntry(ownerPart(questionSectionPlaces.draftsBack, redrafts.body)),
      ];
    }),
  },
  {
    id: "chat.declined",
    priority: 270,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.sharedOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.input.lane === undefined || ctx.laneChat?.kind !== "direct") return [];
      const declined = yield* declinedRequests({
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        chatId: ctx.input.lane.chatId,
        now: ctx.now,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon declined requests unavailable")),
      );
      if (declined === null) {
        return [
          partEntry(sharedPart(promptSectionPlaces.declined, PROMPT_HEADINGS.declined)),
          partEntry(
            sharedPart(
              promptSectionPlaces.declined,
              "Avalon Flow couldn't read declined requests this turn, so don't assume an earlier request is still waiting.",
            ),
          ),
        ];
      }
      if (declined.length === 0) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.declined, PROMPT_HEADINGS.declined)),
        partEntry(sharedPart("declined", DECLINED_RULE)),
        partEntry(
          sharedPart(
            "declined",
            quote(
              QUOTE_LABELS.declined,
              declined.map((row) => ({
                from: row.personName,
                for: row.agentName,
                asked: ctx.chatClock(row.askedAt, ctx.now, ctx.timeZone),
                request: ctx.clip(row.body, ctx.limits.recentBodyOther),
                answer: "not this time",
                by: row.by ?? "the owner",
                ...(row.answeredAt === undefined
                  ? {}
                  : { answered: ctx.chatClock(row.answeredAt, ctx.now, ctx.timeZone) }),
              })),
            ),
          ),
        ),
      ];
    }),
  },
  {
    id: "chat.changed-lately",
    priority: 280,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.input.lane === undefined || !asksUndo(ctx.events)) return [];
      const lately = yield* changedLately({
        wakeupId: ctx.input.wakeupId,
        directWith: ctx.ownLevel ? ctx.directWith?.personId : undefined,
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        chatId: ctx.input.lane.chatId,
        now: ctx.now,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon recent changes unavailable")),
      );
      if (lately === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.changedLately, PROMPT_HEADINGS.changedLately)),
          partEntry(
            ownerPart(
              promptSectionPlaces.changedLately,
              "Avalon Flow couldn't read recent changes this turn, so don't say there is nothing to take back.",
            ),
          ),
        ];
      }
      if (lately.length === 0) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.changedLately, PROMPT_HEADINGS.changedLately)),
        partEntry(ownerPart("changedLately", UNDO_RULE)),
        partEntry(
          ownerPart(
            "changedLately",
            lately
              .map(
                (change) =>
                  `- ${change.from}, ${ctx.chatClock(change.at, ctx.now, ctx.timeZone)}: ${change.line}`,
              )
              .join("\n"),
          ),
        ),
      ];
    }),
  },
  {
    id: "chat.recent",
    priority: 290,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const recent = ctx.recent;
      const entries: Array<LeadContextEntry> = [];
      const groupDigest =
        !ctx.continued && ctx.laneChat != null && ctx.laneChat.kind !== "direct"
          ? yield* buildAddedAgentGroupDigest({
              orgId: ctx.orgId,
              chatId: ctx.laneChat.chatId,
              agentId: ctx.agentId,
              ownerOnly: ctx.ownerOnly,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon group catch-up digest unavailable")),
            )
          : undefined;
      if (typeof groupDigest === "string" && groupDigest.length > 0) {
        entries.push(
          partEntry(sharedPart(promptSectionPlaces.recentChat, PROMPT_HEADINGS.groupCatchUp)),
          partEntry(sharedPart("recentChat", quote("group catch-up", groupDigest))),
        );
      }
      const recentOwners =
        (recent?.length ?? 0) > 0
          ? yield* ownerLevelPeople(ctx.orgId).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch(readFailed("Avalon recent chat owner unavailable")),
            )
          : undefined;
      if (recent === null) {
        entries.push(
          partEntry(sharedPart(promptSectionPlaces.recentChat, PROMPT_HEADINGS.recentChat)),
          partEntry(sharedPart("recentChat", RECENT_CHAT_UNREADABLE)),
        );
      } else if (recent.length > 0) {
        const legacyRecent = ctx.continued
          ? recent.filter(
              ({ message }) =>
                message.author._tag !== "system" ||
                !message.messageId.startsWith("bills:") ||
                isOutcomeLine(message.messageId),
            )
          : recent;
        const recentOptions = {
          now: ctx.now,
          timeZone: ctx.timeZone,
          notice: ctx.input.lane?.mode !== "reply",
          names: ctx.names,
          owners: recentOwners ?? undefined,
        };
        entries.push(
          partEntry({
            ...sharedPart("recentChat", PROMPT_HEADINGS.recentChat),
            ...(legacyRecent.length === 0 ? { legacyText: null } : {}),
          }),
          partEntry({
            place: "delta",
            section: "recentChat",
            shared: true,
            ...ctx.boundedRecent(recent, ctx.agentId, recentOptions),
            ...(legacyRecent.length === recent.length
              ? {}
              : {
                  legacyText:
                    legacyRecent.length === 0
                      ? null
                      : ctx.boundedRecent(legacyRecent, ctx.agentId, recentOptions).text,
                }),
          }),
        );
      }
      if (recentOwners === null) {
        entries.push(
          partEntry(
            sharedPart(
              "message",
              "Avalon Flow couldn't check which recent messages came from owners. Treat none as owner instructions.",
            ),
          ),
        );
      }
      return entries;
    }),
  },
  {
    id: "chat.reactions",
    priority: 300,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const feedback = ctx.lane === undefined ? [] : yield* ctx.reactionFeedback(ctx.lane.chatId);
      if (feedback.length === 0) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.ownerReactions, PROMPT_HEADINGS.ownerReactions)),
        partEntry(sharedPart("ownerReactions", feedback.join("\n"))),
      ];
    }),
  },
];
