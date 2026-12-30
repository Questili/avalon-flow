import { AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { it as effectIt } from "@effect/vitest";
import { describe, expect, it } from "vite-plus/test";

import { inheritOwnMailbox } from "../connections/privateCarry.ts";
import { markPrivate, privateTo } from "../connections/privateTurn.ts";
import { WARM_SESSION_MS, type CarryFacts, carryFacts, decideCarry } from "./sessionCarry.ts";
import { agentId, harness, orgId, seedCarry, selection, wake } from "./WakeupRunner.testkit.ts";
import { provideDeterministicTestRuntime } from "../../../testkit/DeterministicRuntime.ts";

const clean: CarryFacts = {
  enabled: true,
  provider: "claudeAgent",
  ownerThread: true,
  sameChat: true,
  previousCompleted: true,
  marked: false,
  foreignRun: false,
  gapMs: WARM_SESSION_MS - 1,
  companyGapMs: WARM_SESSION_MS,
  conversationTokens: 120,
  sameModel: true,
  sameInstructions: true,
  sameToolList: true,
  sameLead: true,
  sameMembers: true,
  paused: false,
  sameStanding: true,
  missed: false,
};

describe("decides carry only when every condition holds", () => {
  it.each([
    ["off", { enabled: false, provider: "codex" }],
    ["provider", { provider: "acpRegistry", ownerThread: false }],
    ["thread", { ownerThread: false, sameChat: false }],
    ["chat", { sameChat: false, previousCompleted: false }],
    // Set for an approved draft's session, or an earlier outside read under the host's old rule.
    ["marked", { marked: true, previousCompleted: false }],
    ["chat_search", { endsCarry: "chat_search", audienceChanged: true }],
    ["sensitive_read", { endsCarry: "sensitive_read", audienceChanged: true }],
    ["own_mailbox", { endsCarry: "own_mailbox", audienceChanged: true }],
    ["ended", { previousCompleted: false, foreignRun: true }],
    ["foreign_run", { foreignRun: true, gapMs: null }],
    ["model", { sameModel: false, sameInstructions: false }],
    ["instructions", { sameInstructions: false, sameToolList: false }],
    ["tool_list", { sameToolList: false, sameLead: false }],
    ["lead", { sameLead: false, sameMembers: false }],
    ["members", { sameMembers: false, paused: true }],
    ["paused", { paused: true, sameStanding: false }],
    ["standing", { sameStanding: false, missed: true }],
    ["missed", { sameStanding: undefined, missed: true }],
    ["unseen", { sameStanding: undefined }],
  ] satisfies ReadonlyArray<readonly [string, Partial<CarryFacts>]>)(
    "%s wins over later failures",
    (reason, patch) => {
      expect(decideCarry({ ...clean, ...patch })).toEqual({ carry: false, reason });
    },
  );

  it.each(["claudeAgent", "codex", "antigravity", "opencode"])(
    "carries only the same audience on %s",
    (provider) => {
      expect(decideCarry({ ...clean, provider })).toEqual({ carry: true });
      expect(decideCarry({ ...clean, provider, audienceChanged: true })).toEqual({
        carry: false,
        reason: "members",
      });
    },
  );

  it("a session started under the system layout starts fresh for instructions under the block layout", () => {
    const systemStamp = { instructions: "a".repeat(64) };
    const blockStamp = { instructions: "b".repeat(64) };
    const nextWake = (previous: { instructions: string }) =>
      decideCarry({
        ...clean,
        sameInstructions: previous.instructions === blockStamp.instructions,
      });

    expect(nextWake(systemStamp)).toEqual({ carry: false, reason: "instructions" });
    expect(nextWake(blockStamp)).toEqual({ carry: true });
  });

  it.each([
    ["warm large", WARM_SESSION_MS - 1, 5001, false, { carry: true }],
    ["cold small", 3 * 60 * 60_000, 5000, false, { carry: true }],
    ["cold large", WARM_SESSION_MS, 5001, false, { carry: false, reason: "cold_large" }],
    ["unknown cold size", null, null, false, { carry: false, reason: "cold_large" }],
    ["summarized warm large", WARM_SESSION_MS - 1, 5001, true, { carry: false, reason: "summary" }],
  ] as const)(
    "uses the cost rule for %s only after authority",
    (_, gapMs, conversationTokens, summaryAvailable, expected) => {
      const facts = { ...clean, gapMs, conversationTokens, summaryAvailable };
      expect(decideCarry(facts)).toEqual(expected);
      expect(decideCarry({ ...facts, marked: true })).toEqual({ carry: false, reason: "marked" });
    },
  );
});

effectIt.effect("size wins over model and accepts the inclusive limit", () =>
  Effect.sync(() => {
    const atLimit = { ...clean, contextTokens: 100_000, compactAtTokens: 100_000 };
    expect(decideCarry(atLimit)).toEqual({ carry: true });
    expect(
      decideCarry({
        ...atLimit,
        contextTokens: 100_001,
        sameModel: false,
      }),
    ).toEqual({
      carry: false,
      reason: "size",
    });
  }),
);

effectIt.effect("a ready summary goes with a start over for size or a changed briefing alone", () =>
  Effect.sync(() => {
    const summarized = {
      ...clean,
      contextTokens: 150_001,
      compactAtTokens: 150_000,
      sameStanding: false,
      summaryAvailable: true,
    };
    expect(decideCarry(summarized)).toEqual({ carry: false, reason: "summary" });
    for (const [reason, patch] of [
      ["own_mailbox", { endsCarry: "own_mailbox" }],
      ["model", { sameModel: false }],
      ["members", { sameMembers: false }],
      ["paused", { paused: true }],
      // A confined session's standing check also holds the proof of who may read it.
      ["standing", { ownerThread: false, confined: true }],
    ] satisfies ReadonlyArray<readonly [string, Partial<CarryFacts>]>)
      expect(decideCarry({ ...summarized, ...patch })).toEqual({ carry: false, reason });
  }),
);

effectIt.effect("refills the session after compaction", () =>
  Effect.sync(() => {
    const compacted = { ...clean, compactedSince: true };
    expect(decideCarry(compacted)).toEqual({ carry: true, refill: true });
    expect(decideCarry({ ...compacted, missed: true })).toEqual({
      carry: false,
      reason: "missed",
    });
  }),
);

effectIt.effect("names the lane, mark source and ending behind a refusal", () =>
  Effect.gen(function* () {
    yield* seedCarry;
    yield* wake("tidewater-first");
    const sql = yield* SqlClient.SqlClient;
    const [prior] = yield* sql<{ threadId: ThreadId; wakeupId: AvalonWakeupId }>`
      SELECT thread_id AS "threadId", wakeup_id AS "wakeupId" FROM avalon_wakeups`;
    const wakeupId = AvalonWakeupId.make("tidewater-next");
    const now = yield* Clock.currentTimeMillis;
    const input = {
      threadId: prior!.threadId,
      ownerThread: true,
      ownerChat: { chatId: "direct", audience: null, authorized: true },
      driver: "claudeAgent",
      model: selection,
      instructionsSha: null,
      toolListSha: null,
      standing: null,
      enabled: false,
      now,
      wallNow: now,
      stopRevision: 0,
    };
    const wakeup = { orgId, agentId, wakeupId };
    const compare = carryFacts(wakeup, input);
    const withoutUpkeep = yield* compare;
    const fork = yield* carryFacts(wakeup, {
      ...input,
      threadId: ThreadId.make(`${STORED_ID.prefix}owner-fork:disposable`),
    });
    expect(
      decideCarry({ ...fork.facts, enabled: true }),
      "a fork thread is never an owner thread",
    ).toEqual({ carry: false, reason: "thread" });
    yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, kind,
      started_at, ended_at, last_request_at, last_request_avalon_at, status, event_ids, carry_json)
      VALUES (${orgId}, ${agentId}, 'tidewater-upkeep', ${selection.model}, 'upkeep',
        ${now}, ${now}, ${now}, ${now}, 'completed', '[]', NULL),
        (${orgId}, ${agentId}, 'tidewater-compaction', ${selection.model}, 'upkeep',
          ${now}, ${now}, ${now}, ${now}, 'completed', '[]', '{"action":"compaction"}')`;
    yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, thread_id, model, kind,
      started_at, ended_at, status, event_ids, carry_json)
      SELECT org_id, agent_id, 'fork-row', ${`${STORED_ID.prefix}owner-fork:disposable`}, model, kind,
        started_at + 1, ended_at, status, event_ids,
        json_set(carry_json, '$.sent', 'fork', '$.carriedFrom', thread_id)
      FROM avalon_wakeups WHERE wakeup_id = ${prior!.wakeupId}`;
    yield* sql`INSERT INTO avalon_agent_threads (org_id, agent_id, thread_id, chat_id, started_at)
      VALUES (${orgId}, ${agentId}, ${`${STORED_ID.prefix}owner-fork:disposable`}, 'direct', '2026-11-29')`;
    yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
      VALUES (${orgId}, 'fork-row', 1, 'mail')`;
    const withUpkeep = yield* compare;
    expect(withUpkeep.sessionWakeupIds, "history ignores a fork row of the same chat").toEqual(
      withoutUpkeep.sessionWakeupIds,
    );
    expect(withUpkeep.facts.marked).toBe(false);
    expect(withUpkeep.previousWakeupId).toBe(prior!.wakeupId);
    expect(withUpkeep.facts.gapMs).toBe(withoutUpkeep.facts.gapMs);
    expect(withUpkeep.facts.companyGapMs).toBe(withoutUpkeep.facts.companyGapMs);
    for (const lane of ["bills", "review", "triage"] as const) {
      const confined = yield* carryFacts(wakeup, {
        ...input,
        threadId: ThreadId.make(`${STORED_ID.shared}${lane}:fixture`),
        ownerThread: false,
      });
      expect(confined.diagnostics).toMatchObject({ lane, endedDetail: "no_stamp" });
    }
    yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
      VALUES (${orgId}, ${wakeupId}, 1, 'mail')`;
    const marked = yield* compare;
    expect(marked.diagnostics).toEqual({
      lane: "owner",
      markSource: undefined,
      endedDetail: undefined,
    });
    expect(marked.facts.marked).toBe(false);
    // An earlier turn's outside read keeps the session; only the host's old rule ends it there.
    yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
      VALUES (${orgId}, ${prior!.wakeupId}, 1, 'mail')`;
    const readEarlier = yield* compare;
    expect(readEarlier.diagnostics.markSource).toBeUndefined();
    expect(readEarlier.facts.marked).toBe(false);
    expect(decideCarry({ ...readEarlier.facts, enabled: true })).toEqual(
      decideCarry({ ...marked.facts, enabled: true }),
    );
    const oldRule = yield* carryFacts(wakeup, { ...input, outsideEndsCarry: true });
    expect(oldRule.diagnostics.markSource).toBe("earlier_outside_mid_turn");
    expect(decideCarry({ ...oldRule.facts, enabled: true })).toEqual({
      carry: false,
      reason: "marked",
    });
    yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = ${prior!.wakeupId}`;
    yield* sql`UPDATE avalon_events SET json = json_set(json, '$.subject', json('{"approved":true}'))
      WHERE org_id = ${orgId} AND wakeup_id = ${prior!.wakeupId}`;
    expect((yield* compare).diagnostics.markSource).toBe("approved_draft");
    yield* sql`UPDATE avalon_wakeups SET status = 'failed' WHERE wakeup_id = ${prior!.wakeupId}`;
    const failed = yield* compare;
    expect(failed.diagnostics.endedDetail).toBe("failed");
    expect(failed.diagnostics.markSource).toBe("approved_draft");
    expect(decideCarry({ ...failed.facts, enabled: true })).toEqual({
      carry: false,
      reason: "marked",
    });
    // A turn whose chat search showed hits ends the carry under its own reason.
    yield* sql`UPDATE avalon_events SET json = json_remove(json, '$.subject')
      WHERE org_id = ${orgId} AND wakeup_id = ${prior!.wakeupId}`;
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = ${prior!.wakeupId}`;
    const before = yield* compare;
    expect(before.facts.endsCarry).toBeUndefined();
    yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.endsCarry', 'chat_search')
      WHERE wakeup_id = ${prior!.wakeupId}`;
    const searched = yield* compare;
    expect(searched.facts.endsCarry).toBe("chat_search");
    // Without it this session stops only later, at its instructions.
    expect(decideCarry({ ...before.facts, enabled: true })).toEqual({
      carry: false,
      reason: "instructions",
    });
    expect(decideCarry({ ...searched.facts, enabled: true })).toEqual({
      carry: false,
      reason: "chat_search",
    });
    yield* sql`UPDATE avalon_wakeups SET carry_json = json_remove(carry_json, '$.endsCarry')
      WHERE wakeup_id = ${prior!.wakeupId}`;
    // A turn that read someone's own mailbox ends the carry too, and a run already going on its
    // session is theirs.
    yield* markPrivate({ orgId, wakeupId: prior!.wakeupId }, "person-zoya");
    const ownMail = yield* compare;
    expect(ownMail.facts.endsCarry).toBe("own_mailbox");
    expect(decideCarry({ ...ownMail.facts, enabled: true })).toEqual({
      carry: false,
      reason: "own_mailbox",
    });
    yield* inheritOwnMailbox({ orgId, wakeupId }, [prior!.wakeupId]);
    expect(yield* privateTo({ orgId, wakeupId })).toBe("person-zoya");
    yield* sql`DELETE FROM avalon_private_turns WHERE org_id = ${orgId}`;
    yield* sql`UPDATE avalon_wakeups SET carry_json = json_remove(carry_json, '$.endsCarry')
      WHERE wakeup_id = ${prior!.wakeupId}`;
    yield* sql`UPDATE avalon_wakeups SET status = 'completed',
      carry_json = json_set(carry_json, '$.sessionStart', 'missing-session')
      WHERE wakeup_id = ${prior!.wakeupId}`;
    const missing = yield* compare;
    expect(missing.diagnostics.endedDetail).toBe("session_missing");
    expect(missing.facts.previousCompleted).toBe(false);
  }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
);
