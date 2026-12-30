import { expect, it } from "@effect/vitest";
import { AvalonMessageId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { directKey } from "./LeadAccess.ts";
import { AvalonLeadPrompt, AvalonLeadPromptError, PROMPT_HEADINGS } from "./LeadPrompt.ts";
import {
  agentId,
  chatId,
  decodeEvent,
  input,
  leadWithOwner,
  makePromptFixture,
  memberId,
  orgId,
  personId,
  stored,
  timestamp,
} from "./LeadPrompt.testkit.ts";
import {
  LEAD_CONTEXT_PROVIDERS,
  makeLeadContextRegistry,
  scopesForLeadTurn,
} from "./context/registry.ts";
import {
  LEAD_CONTEXT_SCOPES,
  type LeadContext,
  type LeadContextProvider,
} from "./context/types.ts";
import { seatAndHeaderProviders } from "./context/seatAndHeader.ts";

const { layer } = makePromptFixture();

const ownerTurnEvent = Effect.gen(function* () {
  const repo = yield* leadWithOwner;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = ${directKey(personId, agentId)}
    WHERE chat_id = ${chatId}`;
  const author = { _tag: "human", personId, memberId } as const;
  yield* repo.insertMessage({
    audience: "chat",
    orgId,
    chatId,
    messageId: AvalonMessageId.make("ctx-reg-msg"),
    author,
    kind: "text",
    body: "Can you check our open tasks?",
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt: timestamp,
    editedAt: null,
    clientMessageId: null,
  });
  const event = decodeEvent({
    orgId,
    agentId,
    receivedAt: timestamp,
    _tag: "chat.message",
    chatId,
    messageId: "ctx-reg-msg",
    eventId: "event-ctx-reg-msg",
    dedupeKey: null,
    provenance: author,
  });
  yield* stored(input.wakeupId, [event]);
  return event;
});

it.effect(
  "LeadPrompt registers declarative context providers in deterministic priority order across registration shuffles",
  () =>
    Effect.gen(function* () {
      const allScopes = Object.values(LEAD_CONTEXT_SCOPES);
      const stub = LEAD_CONTEXT_PROVIDERS.map((provider) => ({
        ...provider,
        entries: () => Effect.succeed([]),
      }));
      const regA = yield* makeLeadContextRegistry(stub);
      const regB = yield* makeLeadContextRegistry([...stub].toReversed());
      const dummyContext = {} as Parameters<typeof regA.assemble>[0]["context"];

      const listA = (yield* regA.assemble({
        context: dummyContext,
        allowedScopes: allScopes,
        maxStaticChars: 100_000,
        maxDynamicChars: 100_000,
      })).admittedProviderIds;
      const listB = (yield* regB.assemble({
        context: dummyContext,
        allowedScopes: allScopes,
        maxStaticChars: 100_000,
        maxDynamicChars: 100_000,
      })).admittedProviderIds;
      expect(listA).toEqual(listB);
      expect(listA.length).toBe(LEAD_CONTEXT_PROVIDERS.length);
      expect(listA.indexOf("seat.character")).toBeLessThan(listA.indexOf("memory.standing-rules"));
      expect(listA.indexOf("memory.index")).toBeLessThan(listA.indexOf("turn.divider"));
      expect(listA.indexOf("turn.divider")).toBeLessThan(listA.indexOf("turn.header"));
      expect(listA.indexOf("turn.header")).toBeLessThan(listA.indexOf("turn.events"));
      expect(listA.indexOf("turn.events")).toBeLessThan(listA.indexOf("turn.reply-shape"));

      const event = yield* ownerTurnEvent;
      const given = {
        ...input,
        lane: { chatId, mode: "reply" as const, voice: "text" as const },
        events: [event],
      };

      const forwardPrompt = yield* AvalonLeadPrompt.pipe(
        Effect.flatMap((prompt) => prompt.buildSession(given)),
        Effect.provide(AvalonLeadPrompt.layerWithProviders(LEAD_CONTEXT_PROVIDERS)),
      );
      const reversedPrompt = yield* AvalonLeadPrompt.pipe(
        Effect.flatMap((prompt) => prompt.buildSession(given)),
        Effect.provide(
          AvalonLeadPrompt.layerWithProviders([...LEAD_CONTEXT_PROVIDERS].toReversed()),
        ),
      );

      expect(reversedPrompt.full).toBe(forwardPrompt.full);
      expect(reversedPrompt.standing).toBe(forwardPrompt.standing);
      expect(reversedPrompt.delta).toBe(forwardPrompt.delta);
      expect(reversedPrompt.message).toBe(forwardPrompt.message);
      expect(reversedPrompt.standingKey).toBe(forwardPrompt.standingKey);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "scopesForLeadTurn enforces strict owner-only, shared-only, confined, and live-turn gating via ContextRegistry.assemble",
  () =>
    Effect.gen(function* () {
      expect(LEAD_CONTEXT_PROVIDERS.every((provider) => provider.required === true)).toBe(true);

      const stubRegistry = yield* makeLeadContextRegistry(
        LEAD_CONTEXT_PROVIDERS.map((provider) => ({
          ...provider,
          entries: () => Effect.succeed([]),
        })),
      );
      const dummyContext = {} as Parameters<typeof stubRegistry.assemble>[0]["context"];
      const admittedFor = (turn: Parameters<typeof scopesForLeadTurn>[0]) =>
        stubRegistry
          .assemble({
            context: dummyContext,
            allowedScopes: scopesForLeadTurn(turn),
            maxStaticChars: 100_000,
            maxDynamicChars: 100_000,
          })
          .pipe(Effect.map((res) => res.admittedProviderIds));

      const ownerAdmitted = yield* admittedFor({
        confined: false,
        ownerOnly: true,
        inspectingStanding: false,
      });
      const sharedAdmitted = yield* admittedFor({
        confined: false,
        ownerOnly: false,
        inspectingStanding: false,
      });
      const confinedAdmitted = yield* admittedFor({
        confined: true,
        ownerOnly: false,
        inspectingStanding: false,
      });
      const inspectAdmitted = yield* admittedFor({
        confined: false,
        ownerOnly: true,
        inspectingStanding: true,
      });

      // Owner turns admit owner-only providers and omit shared-only & confined providers.
      expect(ownerAdmitted).toContain("memory.standing-rules");
      expect(ownerAdmitted).toContain("memory.index");
      expect(ownerAdmitted).toContain("work.open");
      expect(ownerAdmitted).not.toContain("memory.team-can-know");
      expect(ownerAdmitted).not.toContain("confined.events");

      // Shared turns strictly omit every owner-only provider.
      expect(sharedAdmitted).toContain("memory.team-can-know");
      expect(sharedAdmitted).not.toContain("memory.standing-rules");
      expect(sharedAdmitted).not.toContain("memory.index");
      expect(sharedAdmitted).not.toContain("work.open");
      expect(sharedAdmitted).not.toContain("pulse.set-aside");

      // Confined turns admit ONLY confined providers.
      expect(confinedAdmitted).toEqual(["confined.agent-name", "confined.events"]);

      // Standing inspection omits live-turn-only providers.
      expect(inspectAdmitted).not.toContain("work.open");
      expect(inspectAdmitted).not.toContain("pulse.set-aside");
      expect(inspectAdmitted).toContain("memory.index");
    }),
);

it.effect(
  "ContextRegistry isolates failing optional LeadPrompt providers while propagating required provider failures",
  () =>
    Effect.gen(function* () {
      const event = yield* ownerTurnEvent;
      const given = {
        ...input,
        lane: { chatId, mode: "reply" as const, voice: "text" as const },
        events: [event],
      };

      const failingOptional: LeadContextProvider = {
        id: "test.failing-optional",
        priority: 255,
        requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
        entries: (ctx) =>
          Effect.fail(
            new AvalonLeadPromptError({
              orgId: ctx.orgId,
              reason: "Optional provider transient fault",
            }),
          ),
      };

      const builtWithOptionalFault = yield* AvalonLeadPrompt.pipe(
        Effect.flatMap((prompt) => prompt.build(given)),
        Effect.provide(
          AvalonLeadPrompt.layerWithProviders([...LEAD_CONTEXT_PROVIDERS, failingOptional]),
        ),
      );
      expect(builtWithOptionalFault).toContain(PROMPT_HEADINGS.memoryIndex);
      expect(builtWithOptionalFault).toContain(PROMPT_HEADINGS.events);

      const failingRequired: LeadContextProvider = {
        id: "test.failing-required",
        priority: 256,
        requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
        required: true,
        entries: (ctx) =>
          Effect.fail(
            new AvalonLeadPromptError({
              orgId: ctx.orgId,
              reason: "Required provider fatal fault",
            }),
          ),
      };

      const err = yield* Effect.flip(
        AvalonLeadPrompt.pipe(
          Effect.flatMap((prompt) => prompt.build(given)),
          Effect.provide(
            AvalonLeadPrompt.layerWithProviders([...LEAD_CONTEXT_PROVIDERS, failingRequired]),
          ),
        ),
      );
      expect(err).toBeInstanceOf(AvalonLeadPromptError);
      expect(err.reason).toBe("Required provider fatal fault");
    }).pipe(Effect.provide(layer)),
);

it.effect("seat.now still emits the memory capacity warning when loading the seat fails", () =>
  Effect.gen(function* () {
    const seatNow = seatAndHeaderProviders.find((provider) => provider.id === "seat.now");
    if (seatNow?.entries === undefined) throw new Error("expected seat.now provider");
    const nearlyFullIndex = Array.from({ length: 170 }, (_, i) => `- [claim] Item ${i}`).join("\n");
    const makeContext = (ownerOnly: boolean) =>
      ({
        ownerOnly,
        getSeat: () => Effect.undefined,
        getSnapshot: () =>
          Effect.succeed({
            rules: "",
            index: nearlyFullIndex,
            items: [],
            bodies: new Map(),
          }),
        limits: { budgetLowPercent: 20, indexMaxLines: 200, recentBodyOther: 1_000 },
      }) as unknown as LeadContext;

    const ownerEntries = yield* seatNow.entries(makeContext(true));
    expect(ownerEntries.map((entry) => entry.text)).toEqual([
      PROMPT_HEADINGS.seatNow,
      "Memory index size: 170/200 lines",
    ]);

    const sharedEntries = yield* seatNow.entries(makeContext(false));
    expect(sharedEntries).toEqual([]);
  }),
);
