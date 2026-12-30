import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { setUpAsked } from "../../shell/setUp.ts";
import { fromOutside } from "../../spaceEngine/build/outside.ts";
import { EVERYTHING, readSpaceWaits } from "../../spaceEngine/waits/query.ts";
import { timeIn } from "../../work/money.ts";
import { OFFERINGS_NONE, offeringsArchived, offeringsPromptIndex } from "../../work/offerings.ts";
import { playbookIndex, playbooksNotListed } from "../../work/playbooks.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { sensitiveShown } from "../../work/sensitiveReads.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../../work/teamView.ts";
import { turnPeople } from "../Audience.ts";
import { markLabelledDocsShown, standingTitle } from "../OutsideContent.ts";
import { CHIEF_OF_STAFF_SET_UP, seatOf } from "../characterDefaults.ts";
import { quote } from "../quote.ts";
import { STARTED_RULE, buildStartedSection, relaysFor } from "../startedSection.ts";
import {
  PROMPT_HEADINGS,
  QUOTE_LABELS,
  WORK_RULE,
  WORK_UNREADABLE,
  promptSectionPlaces,
} from "./constants.ts";
import {
  LEAD_CONTEXT_SCOPES,
  ownerPart,
  partEntry,
  readFailed,
  sharedPart,
  type LeadContextProvider,
} from "./types.ts";

const WORK_SHOWN = 15;

export const companyAndWorkProviders: ReadonlyArray<LeadContextProvider> = [
  {
    id: "company.playbooks",
    priority: 168,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const playbooks = yield* playbookIndex(ctx.orgId).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon playbook index unavailable")),
      );
      if (playbooks === null) {
        return [
          partEntry(
            ownerPart(
              "message",
              "Avalon Flow couldn't read the playbook list this turn, so don't say there are no playbooks.",
            ),
          ),
        ];
      }
      if (playbooks.shown.length === 0) return [];
      const keys = playbooks.shown.flatMap((line) => {
        const key = line.split(" ")[0];
        return key ? [key] : [];
      });
      const afterOutside = yield* markLabelledDocsShown(
        { orgId: ctx.orgId, agentId: ctx.agentId },
        { keys },
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon couldn't record labelled items a prompt shows", cause).pipe(
            Effect.as(undefined),
          ),
        ),
      );
      const titleShown = (key: string, title: string) =>
        standingTitle(title, afterOutside === undefined || afterOutside.has(key));
      return [
        partEntry(ownerPart(promptSectionPlaces.playbooks, PROMPT_HEADINGS.playbooks)),
        partEntry(
          ownerPart(
            "standing",
            quote(
              QUOTE_LABELS.playbooks,
              playbooks.shown.map((line) => {
                const key = line.split(" ", 1)[0] ?? "";
                return `${key} ${titleShown(key, line.slice(key.length + 1))}`;
              }),
            ),
          ),
        ),
        ...(playbooks.more > 0
          ? [partEntry(ownerPart("standing", playbooksNotListed(playbooks.more)))]
          : []),
      ];
    }),
  },
  {
    id: "company.offerings",
    priority: 172,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const offerings = yield* Effect.gen(function* () {
        if (ctx.ownerOnly) return yield* offeringsPromptIndex(ctx.orgId, AVALON_OWNER_LEVEL);
        const behind = yield* turnPeople(ctx.input);
        if (behind === undefined) return { _tag: "hidden" } as const;
        return yield* offeringsPromptIndex(
          ctx.orgId,
          behind.people.length === 0 ? AVALON_OWNER_LEVEL : viewerOfPeople(behind.people),
        );
      }).pipe(
        Effect.tap((found) =>
          found._tag === "index" && found.sensitive
            ? sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId })
            : Effect.void,
        ),
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon What we sell index unavailable", cause).pipe(
            Effect.as({ _tag: "hidden" } as const),
          ),
        ),
      );
      if (offerings._tag === "hidden") return [];
      const afterOutside =
        offerings._tag === "index"
          ? yield* markLabelledDocsShown(
              { orgId: ctx.orgId, agentId: ctx.agentId },
              { keys: [offerings.index.key] },
            ).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.catch((cause) =>
                Effect.logWarning(
                  "Avalon couldn't record labelled items a prompt shows",
                  cause,
                ).pipe(Effect.as(undefined)),
              ),
            )
          : undefined;
      return [
        partEntry(sharedPart(promptSectionPlaces.whatWeSell, PROMPT_HEADINGS.whatWeSell)),
        partEntry(
          sharedPart(
            "standing",
            offerings._tag === "none"
              ? OFFERINGS_NONE
              : offerings._tag === "archived"
                ? offeringsArchived(offerings.key)
                : quote(QUOTE_LABELS.whatWeSell, {
                    ...offerings.index,
                    sections: offerings.index.sections.map((title) =>
                      standingTitle(
                        title,
                        afterOutside === undefined || afterOutside.has(offerings.index.key),
                      ),
                    ),
                  }),
          ),
        ),
      ];
    }),
  },
  {
    id: "company.setup",
    priority: 340,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (
        ctx.input.lane === undefined ||
        ctx.directWith == null ||
        (ctx.directWith.access !== "owner" && ctx.directWith.access !== "co_owner") ||
        ctx.stored === undefined ||
        seatOf(ctx.stored.domain) !== "chief-of-staff"
      ) {
        return [];
      }
      const setUp = yield* setUpAsked({
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        chatId: ctx.input.lane.chatId,
        personId: ctx.directWith.personId,
        owner: ctx.directWith.access === "owner",
        messageIds: ctx.input.events.flatMap((event) =>
          event._tag === "chat.message" && event.chatId === ctx.input.lane?.chatId
            ? [event.messageId]
            : [],
        ),
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon set-up turn unknown")),
      );
      if (setUp === null) {
        return [
          partEntry(
            ownerPart(
              "message",
              "Avalon Flow couldn't read whether set-up was requested this turn, so don't start setting up the company based on this check.",
            ),
          ),
        ];
      }
      if (!setUp) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.setUp, PROMPT_HEADINGS.setUp)),
        partEntry(ownerPart("message", CHIEF_OF_STAFF_SET_UP)),
      ];
    }),
  },
  {
    id: "work.open",
    priority: 360,
    requiredScopes: [
      LEAD_CONTEXT_SCOPES.standard,
      LEAD_CONTEXT_SCOPES.ownerOnly,
      LEAD_CONTEXT_SCOPES.liveTurn,
    ],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.input.lane === undefined) return [];
      const waiting = yield* Effect.gen(function* () {
        const zone = yield* ownerZone(ctx.orgId);
        return yield* readSpaceWaits({
          orgId: ctx.orgId,
          who: EVERYTHING,
          moment: timeIn(ctx.now, zone).slice(0, 16),
          on: ctx.agentId,
        });
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon Space work unavailable")),
      );
      if (waiting === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.work, PROMPT_HEADINGS.work)),
          partEntry(ownerPart("work", WORK_UNREADABLE)),
        ];
      }
      if (waiting.length === 0) return [];
      const shown = waiting.slice(0, WORK_SHOWN);
      const afterOutside = yield* fromOutside(
        ctx.orgId,
        shown.map((item) => item.id),
      ).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon Space work marks unavailable")),
      );
      yield* sensitiveShown({ orgId: ctx.orgId, wakeupId: ctx.input.wakeupId }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon couldn't record the work a prompt shows", cause),
        ),
      );
      return [
        partEntry(ownerPart(promptSectionPlaces.work, PROMPT_HEADINGS.work)),
        partEntry(ownerPart("work", WORK_RULE)),
        partEntry(
          ownerPart(
            "work",
            quote(
              QUOTE_LABELS.work,
              {
                waitingOnYou: shown.map((item) => ({
                  id: item.id,
                  title: ctx.clip(
                    standingTitle(item.title, afterOutside === null || afterOutside.has(item.id)),
                    200,
                  ),
                  kind: item.kindLabel,
                  space: item.spaceName,
                  ...(item.by === null ? {} : { due: item.by }),
                  ...(item.state === "late" ? { late: true } : {}),
                })),
                ...(waiting.length > shown.length
                  ? { notShown: waiting.length - shown.length }
                  : {}),
              },
              true,
            ),
          ),
        ),
      ];
    }),
  },
  {
    id: "work.started",
    priority: 370,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const started = yield* buildStartedSection({
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        now: ctx.now,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.catch(readFailed("Avalon started section unavailable")),
      );
      if (started === null) {
        return [
          partEntry(ownerPart(promptSectionPlaces.started, PROMPT_HEADINGS.started)),
          partEntry(
            ownerPart(
              promptSectionPlaces.started,
              "Avalon Flow couldn't read what you started this turn, so don't say nothing is underway.",
            ),
          ),
        ];
      }
      if (started === undefined) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.started, PROMPT_HEADINGS.started)),
        partEntry(ownerPart("message", STARTED_RULE)),
        partEntry(ownerPart("message", quote(QUOTE_LABELS.started, started, true))),
      ];
    }),
  },
  {
    id: "work.person-relays",
    priority: 380,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.sharedOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      if (ctx.lane === undefined) return [];
      const laneId = ctx.lane.chatId;
      const personRelays = yield* Effect.gen(function* () {
        const people = yield* ctx.sql<{
          personId: AvalonPersonId;
        }>`SELECT m.person_id AS "personId"
            FROM avalon_chats c
            JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
            WHERE c.org_id = ${ctx.orgId} AND c.chat_id = ${laneId} AND c.kind = 'direct'
              AND m.principal_kind = 'person' AND m.left_at IS NULL
            LIMIT 2`;
        if (people.length !== 1) return { relays: [], more: [] };
        return yield* relaysFor({
          orgId: ctx.orgId,
          agentId: ctx.agentId,
          now: ctx.now,
          personId: people[0]!.personId,
        });
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, ctx.sql),
        Effect.orElseSucceed(() => ({ relays: [], more: [] })),
      );
      if (personRelays.relays.length === 0) return [];
      return [
        partEntry(sharedPart("message", PROMPT_HEADINGS.started)),
        partEntry(
          sharedPart(
            "message",
            quote(
              QUOTE_LABELS.started,
              {
                asOf: DateTime.formatIso(DateTime.makeUnsafe(ctx.now)),
                relays: personRelays.relays,
                ...(personRelays.more.length === 0 ? {} : { more: personRelays.more }),
              },
              true,
            ),
          ),
        ),
      ];
    }),
  },
];
