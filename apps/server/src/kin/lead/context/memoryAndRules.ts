import { KIN_TEAM_ROOM_TEAM_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { buildTeamIndex } from "../../memory/buildIndex.ts";
import { reaching, shareable } from "../../memory/sensitivity.ts";
import { salesRulesFor } from "../../sales/seat.ts";
import { socialRules } from "../../social/instructions.ts";
import { isSocialDomain } from "../../social/seat.ts";
import { groupRules, teamRules } from "../instructions.ts";
import { quote } from "../quote.ts";
import {
  INDEX_NEARLY_FULL,
  PROMPT_HEADINGS,
  QUOTE_LABELS,
  indexLines,
  promptSectionPlaces,
} from "./constants.ts";
import {
  LEAD_CONTEXT_SCOPES,
  memoryIndexPart,
  ownerPart,
  partEntry,
  sharedPart,
  type LeadContextProvider,
} from "./types.ts";

export const memoryAndRulesProviders: ReadonlyArray<LeadContextProvider> = [
  {
    id: "memory.standing-rules",
    priority: 110,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    required: true,
    entries: Effect.fnUntraced(function* (ctx) {
      const snapshot = yield* ctx.getSnapshot();
      if (snapshot === undefined || snapshot.rules.trim() === "") return [];
      return [
        partEntry({
          ...ownerPart(promptSectionPlaces.standingRules, PROMPT_HEADINGS.standingRules),
          excludeFromObserve: true,
        }),
        partEntry({
          ...ownerPart("standing", snapshot.rules),
          excludeFromObserve: true,
        }),
      ];
    }),
  },
  {
    id: "memory.index",
    priority: 120,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    required: true,
    entries: Effect.fnUntraced(function* (ctx) {
      const snapshot = yield* ctx.getSnapshot();
      if (snapshot === undefined) return [];
      const lines = indexLines(snapshot.index);
      const indexSize =
        lines >= INDEX_NEARLY_FULL
          ? `Memory index size: ${lines}/${ctx.limits.indexMaxLines} lines`
          : undefined;
      return [
        partEntry(ownerPart(promptSectionPlaces.memoryIndex, PROMPT_HEADINGS.memoryIndex)),
        partEntry(memoryIndexPart(snapshot.index)),
        ...(snapshot.index === "" ? [partEntry(ownerPart("standing", "index unavailable"))] : []),
        ...(indexSize === undefined
          ? []
          : [
              partEntry({
                ...ownerPart("standing", indexSize),
                key: "Memory index size: nearly full",
              }),
            ]),
      ];
    }),
  },
  {
    id: "memory.team-can-know",
    priority: 130,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.sharedOnly],
    entries: Effect.fnUntraced(
      function* (ctx) {
        const read = yield* ctx.memory.readPromptSnapshot(
          ctx.orgId,
          ctx.memoryHead,
          { lead: ctx.agentId, wakeup: ctx.input.wakeupId },
          ctx.input.rulesHead,
        );
        const outside = yield* ctx.outsideMemoryStamps();
        const items = yield* reaching(
          ctx.orgId,
          ctx.audience,
          read.items.flatMap((head) => {
            const body = read.bodies.get(head.path);
            return body === undefined ? [] : [{ head, body }];
          }),
        ).pipe(Effect.provideService(SqlClient.SqlClient, ctx.sql));
        if (items.length === 0) return [];
        const teamIndex = buildTeamIndex(
          items.map((item) => {
            const { body, ...head } = shareable(item);
            const stamp = outside.get(item.head.id);
            const afterReading =
              stamp === undefined ? undefined : ctx.renderMemoryMark(stamp, false);
            const cardDecision =
              item.head.kind === "decision" &&
              item.head.trust === "owner" &&
              item.head.links.length === 1 &&
              (item.head.links[0]?.startsWith("card:") ?? false);
            return {
              ...head,
              body,
              ...(cardDecision ? { cardDecision: true as const } : {}),
              ...(afterReading === undefined ? {} : { afterReading }),
            };
          }),
        );
        if (teamIndex.trim() === "") return [];
        return [
          partEntry(sharedPart(promptSectionPlaces.teamCanKnow, PROMPT_HEADINGS.teamCanKnow)),
          partEntry(sharedPart("standing", quote(QUOTE_LABELS.memoryIndex, teamIndex))),
        ];
      },
      Effect.catch((cause) =>
        Effect.logWarning("Kin team memory unavailable; leaving it out", cause).pipe(Effect.as([])),
      ),
    ),
  },
  {
    id: "rules.social",
    priority: 140,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: (ctx) =>
      Effect.succeed(
        ctx.charter !== undefined && isSocialDomain(ctx.charter.domain)
          ? [partEntry(ownerPart("standing", socialRules))]
          : [],
      ),
  },
  {
    id: "rules.sales",
    priority: 150,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: (ctx) =>
      Effect.succeed(
        salesRulesFor(ctx.stored?.domain).map((rule) => partEntry(sharedPart("standing", rule))),
      ),
  },
  {
    id: "rules.room",
    priority: 160,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: (ctx) =>
      Effect.succeed(
        ctx.laneChat != null && ctx.laneChat.kind !== "direct"
          ? [
              partEntry(
                sharedPart(
                  "standing",
                  ctx.laneChat.teamId === KIN_TEAM_ROOM_TEAM_ID ? teamRules : groupRules,
                ),
              ),
            ]
          : [],
      ),
  },
];
