import { expect, it } from "@effect/vitest";
import { AvalonMessageId, type AvalonAuthor, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as Chat from "../chat/AvalonChatRepository.ts";
import { directKey } from "./LeadAccess.ts";
import { setHold } from "../pulse/holds.ts";
import { addJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { addTask } from "../spaceEngine/tasks.testkit.ts";
import contextBudget from "../mcp/agentContextBudget.json" with { type: "json" };
import { AvalonLeadPrompt, type AvalonLeadPromptInput } from "./LeadPrompt.ts";
import { voiceFor } from "../reply/turnVoice.ts";
import { WEEK_FIGURES_TITLE } from "../pulse/weekly.ts";
import {
  agentId,
  makePromptFixture,
  chatId,
  decodeEvent,
  input,
  leadWithOwner,
  memberId,
  orgId,
  personId,
  stored,
  teammateId,
  teammateMember,
  timestamp,
} from "./LeadPrompt.testkit.ts";

const { layer } = makePromptFixture();

const system = { orgId, agentId, receivedAt: timestamp, provenance: { _tag: "system" } } as const;
const owner = { _tag: "human", personId, memberId } as const;
const teammate = { _tag: "human", personId: teammateId, memberId: teammateMember } as const;

const said = Effect.fn("test.said")(function* (id: string, author: AvalonAuthor) {
  const repo = yield* Chat.AvalonChatRepository;
  yield* repo.insertMessage({
    audience: "chat",
    orgId,
    chatId,
    messageId: AvalonMessageId.make(id),
    author,
    kind: "text",
    body: `Invented: can you send Meera the launch brief by Friday? (${id})`,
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
  return decodeEvent({
    ...system,
    _tag: "chat.message",
    chatId,
    messageId: id,
    eventId: `event-${id}`,
    dedupeKey: null,
    provenance: author,
  });
});

/** The owner's message in the lead's direct chat with them. */
const ownerAsks = Effect.gen(function* () {
  yield* leadWithOwner;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = ${directKey(personId, agentId)}
    WHERE chat_id = ${chatId}`;
  return yield* said("asked", owner);
});

const withTeammate = Effect.fn("test.withTeammate")(function* () {
  const repo = yield* leadWithOwner;
  yield* repo.insertPerson({
    orgId,
    personId: teammateId,
    displayName: "Meera",
    handle: "meera",
    githubLogin: null,
    createdAt: timestamp,
  });
  yield* repo.addMember({
    orgId,
    chatId,
    memberId: teammateMember,
    principal: { _tag: "person", personId: teammateId },
    role: "member",
    joinedAt: timestamp,
    leftAt: null,
    mutedUntil: null,
  });
  return yield* said("asked", teammate);
});

const checkIn = (scheduleId: string) =>
  Effect.gen(function* () {
    yield* leadWithOwner;
    return decodeEvent({
      ...system,
      _tag: "pulse",
      eventId: `pulse-${scheduleId}`,
      dedupeKey: null,
      factKeys: [],
      checkIn: { scheduleId, title: "Check-in", what: "Look.", slot: "s" },
    });
  });

const due = (
  subject: Extract<typeof AvalonEvent.Encoded, { readonly _tag: "deferral.due" }>["subject"],
) =>
  Effect.gen(function* () {
    yield* leadWithOwner;
    return decodeEvent({
      ...system,
      _tag: "deferral.due",
      eventId: "due",
      dedupeKey: null,
      subject,
      lateByMs: 0,
    });
  });

/** The eight kinds of turn a lead is woken for, as `LeadPrompt.test.ts` builds each. */
const TURN_KINDS = {
  ownerReply: { mode: "reply", event: ownerAsks },
  // The Chief of staff's set-up turn: the owner's first word to the company's first agent.
  setUp: {
    mode: "reply",
    event: Effect.gen(function* () {
      const event = yield* ownerAsks;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_leads SET domain = 'chief-of-staff' WHERE agent_id = ${agentId}`;
      return event;
    }),
  },
  checkIn: { mode: "notice", event: checkIn("checkin-morning") },
  pulse: { mode: "notice", event: checkIn("checkin-afternoon") },
  scheduled: {
    mode: "notice",
    event: due({ type: "scheduled_task", itemId: "sch-owner", runId: "run-sch-owner" }),
  },
  reminder: { mode: "notice", event: due({ type: "reminder", itemId: "rem" }) },
  groupReply: { mode: "reply", event: withTeammate() },
} as const satisfies Record<
  string,
  {
    readonly mode: "reply" | "notice";
    readonly event: Effect.Effect<AvalonEvent, unknown, unknown>;
  }
>;

// A turn may weigh less than its pin. The agent-context-budget workflow fails a PR that raises a
// pin above the base branch's until a maintainer adds the agent-context-increase label.
it.effect.each(Object.keys(TURN_KINDS) as Array<keyof typeof TURN_KINDS>)(
  "a lead's %s turn weighs no more than the budget pins",
  (kind) =>
    Effect.gen(function* () {
      const turn = TURN_KINDS[kind];
      const event = yield* turn.event;
      yield* stored(input.wakeupId, [event]);
      const prompt = yield* AvalonLeadPrompt;
      const given: AvalonLeadPromptInput = {
        ...input,
        // The voice the runner's lane carries with the switch at its default (`replyLane.ts`).
        lane: {
          chatId,
          mode: turn.mode,
          voice: voiceFor({
            tags: [event._tag],
            sendOnly: DEFAULT_SERVER_SETTINGS.avalonTriggerSendOnly,
          }),
        },
        events: [event],
      };
      const built = yield* prompt.build(given);
      expect((yield* prompt.buildSession(given)).full).toBe(built);
      expect(
        Buffer.byteLength(built, "utf8"),
        "Over its avalonLeadPromptBytes pin in agentContextBudget.json: raise the pin to the measured value and say why in the PR. Before you add text, run the evals that cover it (evals/README.md).",
      ).toBeLessThanOrEqual(contextBudget.avalonLeadPromptBytes[kind]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "brings what is set aside into a normal private reply, but not after it ends or in a room",
  () =>
    Effect.gen(function* () {
      const event = yield* ownerAsks;
      yield* stored(input.wakeupId, [event]);
      const sql = yield* SqlClient.SqlClient;
      const now = Date.parse(timestamp);
      const day = 86_400_000;
      yield* TestClock.setTime(now);
      const parked = yield* addTask(orgId, personId, { title: "Pump hire" });
      yield* setHold({
        orgId,
        at: now,
        recordKey: parked,
        forPersonId: null,
        until: now + day,
        by: { _tag: "person", personId },
        onWordOf: null,
        note: null,
        covered: () => [],
      });
      const prompt = yield* AvalonLeadPrompt;
      const given: AvalonLeadPromptInput = {
        ...input,
        lane: { chatId, mode: "reply", voice: "text" },
        events: [event],
      };
      const full = yield* prompt.build(given);
      expect(full).toContain("# Set aside now");
      expect(full).toContain("Pump hire");
      expect(full).toContain("2026-11-09");
      expect((yield* prompt.buildSession(given)).full).toBe(full);
      yield* TestClock.adjust("1 day");
      expect(yield* prompt.build(given)).not.toContain("# Set aside now");
      yield* sql`UPDATE avalon_holds SET until_at = ${now + 2 * day} WHERE org_id = ${orgId}`;
      expect(yield* prompt.build(given)).toContain("# Set aside now");
      yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = ${chatId}`;
      expect(yield* prompt.build(given)).not.toContain("# Set aside now");
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { scheduleId: "checkin-morning", quiet: true },
  { scheduleId: "checkin-morning", quiet: false },
  { scheduleId: "checkin-evening", quiet: false },
  { scheduleId: "checkin-weekly", quiet: false },
])("tells only a quiet morning to go without its page ($scheduleId, quiet $quiet)", (row) =>
  Effect.gen(function* () {
    const event = yield* checkIn(row.scheduleId);
    yield* stored(input.wakeupId, [event]);
    const built = yield* (yield* AvalonLeadPrompt).build({
      ...input,
      lane: { chatId, mode: "notice", voice: "send" },
      events: [event],
      routineFacts: new Map([[event.eventId, "{}"]]),
      ...(row.quiet ? { quietMorning: true as const } : {}),
    });
    expect(built.includes("make no page: avalon_send, level quiet")).toBe(row.quiet);
    expect(built.includes("avalon_send level now")).toBe(!row.quiet);
    expect(built.includes("one page with avalon_visual")).toBe(!row.quiet);
    if (row.quiet) expect(built).not.toContain("Its page's sections");
  }).pipe(Effect.provide(layer)),
);

it.effect("gives a brief's page Avalon Flow's own lines before the agent draws it", () =>
  Effect.gen(function* () {
    const now = Date.parse(timestamp);
    const day = 86_400_000;
    yield* TestClock.setTime(now);
    const build = Effect.fn("test.build")(function* (scheduleId: string) {
      const event = decodeEvent({
        ...system,
        _tag: "pulse",
        eventId: `pulse-${scheduleId}`,
        dedupeKey: null,
        factKeys: [],
        checkIn: { scheduleId, title: "Check-in", what: "Look.", slot: "s" },
      });
      const wakeupId = AvalonWakeupId.make(`wake-${scheduleId}`);
      yield* stored(wakeupId, [event]);
      return yield* (yield* AvalonLeadPrompt).build({
        ...input,
        wakeupId,
        lane: { chatId, mode: "notice", voice: "send" },
        events: [event],
      });
    });
    yield* leadWithOwner;
    yield* publishJobs(orgId, personId);
    const due = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now - 9 * day));
    yield* addJob(orgId, personId, { what: "Pump hire", holder: personId, due });
    const lines = "> BEGIN QUOTE: Avalon Flow's lines for the page";
    const morning = yield* build("checkin-morning");
    expect(morning).toContain(lines);
    expect(morning.slice(morning.indexOf(lines))).toContain("Pump hire");
    const weekly = yield* build("checkin-weekly");
    expect(weekly.slice(weekly.indexOf(lines))).toContain(WEEK_FIGURES_TITLE);
    // Any other check-in draws its page from what it was given.
    expect(yield* build("checkin-afternoon")).not.toContain(lines);
  }).pipe(Effect.provide(layer)),
);
