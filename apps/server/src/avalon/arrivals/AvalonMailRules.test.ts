// oxlint-disable effecttsgo/node-builtin-import -- the source-level boundary guard scans this checkout.
import { withWorkLimitsForTest, workLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMailRuleCardState } from "@t3tools/contracts/avalonMailRules";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EventQueue from "../lead/AvalonEventQueue.ts";
import { mailLine } from "../pulse/outside.ts";
import { wakePlaybookMail } from "./rulePlaybook.ts";
import {
  effectiveAudience,
  SHARED_THREAD_PREFIX,
  turnAskerIsOwnerLevel,
  turnAudience,
  turnChat,
  turnHeldAskers,
  turnHolds,
} from "../lead/Audience.ts";
import { markOutside } from "../lead/OutsideContent.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { DAY_MS, MINUTE_MS } from "../durations.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import type { MailAuthResults } from "../connections/MailProvider.ts";
import * as ChatHub from "../chat/AvalonChatHub.ts";
import * as ChatRepository from "../chat/AvalonChatRepository.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import { subscribeRefreshes } from "../chat/refreshes.ts";
import { avalonMigrations, runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import RemovedRuleCards from "../persistence/migrations/K240_RemovedRuleCards.ts";
import RemovedRuleLimits from "../persistence/migrations/K242_RemovedRuleLimits.ts";
import * as MailRules from "./AvalonMailRules.ts";
import { sealPlans } from "../widgets/cardPlans.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import * as ArrivalStore from "./ArrivalStore.ts";
import { askAboutFailedSenders, runRuleHeld } from "./ruleHeldCard.ts";
import { mailRuleTap } from "./mailRuleTap.ts";
import { proposeMailRule } from "./proposeMailRule.ts";
import { prepareMailRule } from "./ruleDraft.ts";
import { holdRuleWake, refundRuleWakes } from "./ruleRunStore.ts";
import { monthlyMailRuleLimit, recordMailRuleWake } from "./ruleLimit.ts";
import { pauseMailRulesFor } from "./ruleLifecycle.ts";
import {
  activeRuleIds,
  checkRuleWake,
  claimRuleMail,
  flushRuleMail,
  mailRuleLimitNotice,
  matchingRules,
} from "./ruleWake.ts";
import { mailRuleContentHash } from "./ruleContent.ts";
import { matchMailRule } from "./ruleMatch.ts";

const orgId = AvalonOrgId.make("org");
const agentId = AvalonAgentId.make("finance");
const chatId = AvalonChatId.make("meera-finance");
const meera = AvalonPersonId.make("meera");
const zoya = AvalonPersonId.make("zoya");
const rhea = AvalonPersonId.make("rhea");
const owners = [{ _tag: "person", orgId, personId: meera }] satisfies ReadonlyArray<PersonIdentity>;
const teammates = [
  { _tag: "person", orgId, personId: zoya },
] satisfies ReadonlyArray<PersonIdentity>;
const connectionId = "mail";
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const decodeCard = Schema.decodeUnknownEffect(AvalonMailRuleCardState);
const match = {
  from: [{ domain: "juniper.example" }],
  subjectHas: [],
  withFile: null,
  classes: null,
};
const tap = {
  orgId,
  connectionId,
  match,
  what: "File the bill.",
  agentId,
  chatId,
  tapId: "settings-tap",
};
const dmarcPass = "dmarc=pass header.from=juniper.example; compauth=pass";
const livePass = { receiver: "microsoft", results: [dmarcPass] } as const;
const liveFail = {
  receiver: "microsoft",
  results: ["dmarc=fail header.from=juniper.example; compauth=fail"],
} as const;
const readRuleMail = (messageId: string, authResults: MailAuthResults = livePass) => ({
  _tag: "read" as const,
  messageId,
  arrival: {
    messageId,
    threadId: "thread",
    receivedAt: 0,
    from: "bill@juniper.example",
    fromAddress: "bill@juniper.example",
    to: [],
    cc: [],
    deliveredTo: [],
    subject: "Juniper invoice",
    date: null,
    internetId: null,
    authResults,
    listUnsubscribe: false,
    precedence: null,
    autoSubmitted: null,
    bulk: false,
    hasFile: true,
  },
});
const verifiedHeaders = Layer.mock(AvalonConnections)({
  arrivals: (_org, _connection, ids) => Effect.succeed(ids.map((id) => readRuleMail(id))),
});

const sqlLayer = makeMigratedSqliteLayer();
const chats = ChatHub.layer.pipe(Layer.provideMerge(ChatRepository.layer));
const rulesWithQueue = MailRules.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(verifiedHeaders, EventQueue.layer, chats)),
  Layer.provideMerge(workLimitsForTest(true)),
);
const fixture = rulesWithQueue.pipe(Layer.provideMerge(sqlLayer));

const seed = Effect.fn("AvalonMailRulesTest.seed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* runAvalonMigrations();
  yield* sql`INSERT INTO avalon_orgs VALUES ('org', 'Tidewater Freight', '2026-11-27')`;
  yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
    VALUES ('org', 'meera', 'meera', 'Meera', '2026-11-27', 'co_owner'),
      ('org', 'rhea', 'rhea', 'Rhea', '2026-11-27', 'owner'),
      ('org', 'zoya', 'zoya', 'Zoya', '2026-11-27', 'member')`;
  yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
    VALUES ('org', 'finance', 'Finance', 'lead', 'rhea', '2026-11-27')`;
  yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
    VALUES ('org', 'meera-finance', 'direct', 'meera:finance', 0, '2026-11-27')`;
  yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
    role, joined_at) VALUES ('org', 'meera-finance', 'person', 'meera', 'meera-m',
      'member', '2026-11-27')`;
  yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
    role, joined_at) VALUES ('org', 'meera-finance', 'agent', 'finance', 'finance-m',
      'member', '2026-11-27')`;
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level, level_since, thread_id,
    models_json, worker_projects_json, owner_chat_id, domain, charter)
    VALUES ('org', 'finance', 'Finance', 'L0', 0, 'lead-thread', '{}', '[]', 'meera-finance',
      'finance', 'File the bill.')`;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
    reach, state, created_at, updated_at, person_id)
    VALUES ('org', 'mail', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed', 'active', 1, 1, NULL),
      ('org', 'own', 'google', 'Own', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed', 'active', 1, 1, 'meera')`;
  return sql;
});

it.effect.each([false, true])("per-poll playbook mail limits enabled = %s", (limited) =>
  Effect.gen(function* () {
    yield* seed();
    const at = 1_000;
    const matches = ["unknown_person", "automated_notice"].flatMap((mailClass) =>
      Array.from({ length: 4 }, (_, index) => {
        const threadId = `${mailClass}-${index}`;
        return {
          mailClass,
          arrivalId: threadId,
          domain: "finance" as const,
          line: {
            ...mailLine("Mail", null, {
              receivedBy: null,
              threadId,
              date: iso(at),
              from: `sender-${index}@mail.example`,
              subject: "A fixture update",
            }),
            matched: "fixture",
          },
        };
      }),
    );
    const woke = yield* wakePlaybookMail(orgId, at, matches);
    const expected = limited ? 3 : 4;
    for (const mailClass of ["unknown_person", "automated_notice"])
      assert.lengthOf(
        woke.filter((entry) => entry.lineId.startsWith(mailClass)),
        expected,
      );
    assert.deepStrictEqual(yield* wakePlaybookMail(orgId, at, matches), []);
  }).pipe(withWorkLimitsForTest(limited), Effect.provide(fixture)),
);

it.effect(
  "checks owner level inside every call and refuses to act on changed words or filters",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const rule = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: rule.ruleId };
      const resume = { ...ref, agentId, chatId, tapId: "resume-tap" };
      const [stored] = yield* sql<{ what: string; match_json: string; content_sha256: string }>`
      SELECT what, match_json, content_sha256 FROM avalon_mail_rules`;
      assert.strictEqual(
        stored?.content_sha256,
        NodeCrypto.createHash("sha256")
          .update(stored!.match_json + stored!.what)
          .digest("hex"),
      );
      assert.strictEqual((yield* rules.createFromTap(owners, tap)).ruleId, rule.ruleId);
      assert.strictEqual(
        (yield* rules.createFromTap(owners, { ...tap, what: "Send it." }).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      assert.strictEqual(
        (yield* rules
          .createFromTap(owners, { ...tap, connectionId: "own", tapId: "own-tap" })
          .pipe(Effect.flip)).reason,
        "invalid_state",
      );
      for (const [domain, shown] of [
        ["co.uk", "co.uk"],
        [" COM. ", "com"],
        ["github.io", "github.io"],
      ] as const) {
        const refused = yield* rules
          .createFromTap(owners, { ...tap, match: { ...match, from: [{ domain }] }, tapId: domain })
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "invalid_state");
        assert.strictEqual(
          refused.message,
          `${shown} is a domain ending that many companies share, so a rule can't match all mail under it. Name the sender's own domain instead.`,
        );
      }
      assert.strictEqual((yield* rules.list(owners, { orgId })).rules.length, 1);
      const forbidden: ReadonlyArray<Effect.Effect<unknown, AvalonChatError>> = [
        rules.createFromTap(teammates, tap),
        rules.history(teammates, ref),
        rules.preview(teammates, ref),
        rules.runNow(teammates, ref),
        rules.pause(teammates, ref),
        rules.resume(teammates, resume),
        rules.remove(teammates, ref),
      ];
      for (const refused of forbidden)
        assert.strictEqual((yield* refused.pipe(Effect.asVoid, Effect.flip)).reason, "not_allowed");
      // A teammate's list is only their own rules: none here.
      assert.isEmpty((yield* rules.list(teammates, { orgId })).rules);
      assert.strictEqual((yield* rules.pause(owners, ref)).pausedWhy, "person");
      assert.strictEqual((yield* rules.resume(owners, resume)).state, "on");
      yield* rules.pause(owners, ref);
      assert.strictEqual(
        (yield* rules.resume(owners, resume).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      assert.strictEqual(
        (yield* rules.resume(owners, { ...resume, tapId: "new-resume" })).state,
        "on",
      );
      yield* sql`UPDATE avalon_mail_rules SET what = 'Send the bill.'`;
      assert.strictEqual(
        (yield* rules.runNow(owners, ref).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      const other = yield* rules.createFromTap(owners, { ...tap, tapId: "second-tap" });
      const listed = (yield* rules.list(owners, { orgId })).rules;
      assert.deepStrictEqual(
        new Map(
          listed.map(({ ruleId, match, wordingChanged }) => [ruleId, [match, wordingChanged]]),
        ),
        new Map([
          [rule.ruleId, [null, true]],
          [other.ruleId, [match, false]],
        ]),
      );
      assert.strictEqual((yield* rules.pause(owners, ref)).pausedWhy, "person");
      assert.strictEqual(
        (yield* rules.resume(owners, { ...resume, tapId: "changed-resume" }).pipe(Effect.flip))
          .reason,
        "invalid_state",
      );
      yield* rules.remove(owners, { orgId, ruleId: other.ruleId });
      yield* sql`UPDATE avalon_mail_rules SET state = 'on' WHERE rule_id = ${rule.ruleId}`;
      yield* sql`UPDATE avalon_mail_rules SET state = 'paused', what = 'File the bill.', match_json = '{}'`;
      assert.strictEqual(
        (yield* rules.resume(owners, resume).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      yield* sql`UPDATE avalon_people SET removed_at = 42 WHERE person_id = 'meera'`;
      assert.strictEqual(
        (yield* rules.list(owners, { orgId }).pipe(Effect.flip)).reason,
        "not_allowed",
      );
    }).pipe(Effect.provide(fixture)),
);

it.effect("lists only recently removed rules and reads history after mailbox removal", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const old = yield* rules.createFromTap(owners, tap);
    yield* rules.remove(owners, { orgId, ruleId: old.ruleId });
    yield* TestClock.adjust(28 * DAY_MS);
    const recent = yield* rules.createFromTap(owners, { ...tap, tapId: "recent-tap" });
    const ref = { orgId, ruleId: recent.ruleId };
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
      from_address, noticed_at, class, state, sender_check)
      VALUES ('org', 'juniper-invoice', 'mail', 'juniper-invoice', 'bill@juniper.example',
        ${28 * DAY_MS}, 'known_biller', 'settled', 'passed')`;
    const run = yield* rules.runNow(owners, ref);
    assert.strictEqual(run.status, "queued");
    yield* rules.remove(owners, ref);
    yield* TestClock.adjust(3 * DAY_MS);
    const active = yield* rules.createFromTap(owners, { ...tap, tapId: "active-tap" });
    yield* sql`UPDATE avalon_connections SET removed_at = ${31 * DAY_MS} WHERE connection_id = 'mail'`;
    const removed = { orgId, removed: true } as const;
    assert.deepStrictEqual(
      (yield* rules.list(owners, removed)).rules.map(({ ruleId }) => ruleId),
      [recent.ruleId],
    );
    assert.isEmpty((yield* rules.list(owners, { ...removed, connectionId: "own" })).rules);
    assert.isEmpty((yield* rules.list(teammates, removed)).rules);
    assert.deepStrictEqual(
      (yield* rules.list(owners, { orgId })).rules.map(({ ruleId }) => ruleId),
      [active.ruleId],
    );
    const { entries } = yield* rules.history(owners, ref);
    assert.lengthOf(entries, 1);
    assert.include(entries[0], { arrivalId: "juniper-invoice", kind: "mail" });
  }).pipe(Effect.provide(fixture)),
);

it.effect(
  "marks a rule's mailbox unavailable while paused, disconnected or removed, and clears it on resume",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const made = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: made.ruleId };
      const read = () =>
        rules.list(owners, { orgId }).pipe(Effect.map(({ rules: list }) => list[0]));

      // Active company mailbox: available.
      assert.isUndefined((yield* read())?.mailboxUnavailable);

      // Paused mailbox while rule is on: Run now and Preview fail while limits, Pause and history work.
      yield* sql`UPDATE avalon_connections SET paused_at = 100 WHERE connection_id = 'mail'`;
      assert.isTrue((yield* read())?.mailboxUnavailable);
      assert.strictEqual(
        (yield* rules.runNow(owners, ref).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      assert.strictEqual(
        (yield* rules.preview(owners, ref).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      assert.strictEqual(
        (yield* rules.setLimit(owners, { ...ref, monthlyCap: 40 })).monthlyCap,
        40,
      );
      assert.isArray((yield* rules.history(owners, ref)).entries);

      // Paused rule on a paused mailbox: Resume also fails.
      yield* rules.pause(owners, ref);
      assert.isTrue((yield* read())?.mailboxUnavailable);
      assert.strictEqual(
        (yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "r-1" }).pipe(Effect.flip))
          .reason,
        "invalid_state",
      );

      // Resumed mailbox: available again.
      yield* sql`UPDATE avalon_connections SET paused_at = NULL WHERE connection_id = 'mail'`;
      assert.isUndefined((yield* read())?.mailboxUnavailable);

      // Disconnected (not active) and removed mailboxes: unavailable.
      yield* sql`UPDATE avalon_connections SET state = 'error' WHERE connection_id = 'mail'`;
      assert.isTrue((yield* read())?.mailboxUnavailable);
      yield* sql`UPDATE avalon_connections SET state = 'active', removed_at = 200 WHERE connection_id = 'mail'`;
      assert.isTrue((yield* read())?.mailboxUnavailable);
    }).pipe(Effect.provide(fixture)),
);

it.effect.each([true, false])("mail rule cap enabled = %s", (limited) =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const queue = yield* EventQueue.AvalonEventQueue;
    yield* TestClock.setTime(Date.parse("2026-11-27T12:00:00Z"));
    yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0 WHERE person_id = ${meera}`;
    const rule = yield* rules.createFromTap(owners, { ...tap, monthlyCap: 10 });
    const ref = { orgId, ruleId: rule.ruleId };
    const feed = Effect.fn("AvalonMailRulesTest.feed")(function* (arrivalId: string) {
      yield* TestClock.adjust(10 * MINUTE_MS);
      const now = yield* Clock.currentTimeMillis;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
            from_address, received_at, noticed_at, class, state, sender_check)
            VALUES ('org', ${arrivalId}, 'mail', ${arrivalId}, 'bill@juniper.example',
              ${now}, ${now}, 'known_biller', 'settled', 'passed')`;
          const matches = yield* matchingRules(orgId, connectionId);
          yield* claimRuleMail(matches[0]!.rule, arrivalId, null, "match", null);
          yield* flushRuleMail(matches, now);
        }),
      );
    });
    const claim = Effect.fn("AvalonMailRulesTest.claim")(function* (wakeupId: AvalonWakeupId) {
      yield* TestClock.adjust(MINUTE_MS);
      const [ready] = yield* queue.readyLeads(orgId);
      assert.isAtMost(ready?.readyAt ?? Infinity, yield* Clock.currentTimeMillis);
      const [event] = yield* Effect.scoped(
        queue.claim({ orgId, agentId, wakeupId, model: "fixture" }),
      );
      yield* queue.finish({ orgId, wakeupId, status: "completed" });
      return event;
    });
    const before =
      yield* sql`SELECT content_sha256, said_by, source_event, activation FROM avalon_mail_rules`;
    yield* feed("first");
    const lower = yield* rules.setLimit(owners, { ...ref, monthlyCap: 1 });
    assert.include(lower, {
      ...ref,
      monthlyCap: 1,
      fired: 1,
      atLimit: limited,
      setterName: "Meera",
    });
    yield* claim(AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD4"));
    const firstRanAt = iso(yield* Clock.currentTimeMillis);
    const listed = yield* rules.list(owners, { orgId });
    assert.strictEqual(listed.rules[0]?.lastRanAt, firstRanAt);
    assert.strictEqual(listed.limitsOn, limited);
    yield* feed("held");
    if (!limited) {
      const event = yield* claim(AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD5"));
      assert.strictEqual(event?._tag, "pulse");
      assert.include((yield* rules.list(owners, { orgId })).rules[0], { fired: 2, atLimit: false });
      return;
    }
    assert.deepStrictEqual(
      yield* sql`SELECT rule, attempted, agent_id FROM avalon_gate_hits
      WHERE org_id = ${orgId} ORDER BY rowid`,
      [{ rule: "cap.mail_rule", attempted: "mail_rule", agent_id: agentId }],
    );
    assert.deepInclude((yield* rules.history(owners, ref)).entries, {
      kind: "mail",
      arrivalId: "held",
      fromAddress: "bill@juniper.example",
      receivedAt: yield* Clock.currentTimeMillis,
      noticedAt: yield* Clock.currentTimeMillis,
      state: "held_cap",
      outcome: null,
      holdReason: "monthly_limit",
      runOutcome: "held",
      eventId: null,
      wakeupId: null,
      settledAt: yield* Clock.currentTimeMillis,
      refs: null,
    });
    const manual = yield* rules.runNow(owners, ref);
    assert.include(manual, { status: "queued", arrivalId: "held" });
    if (manual.status !== "queued") return assert.fail("Expected Run now to queue the held mail.");
    assert.strictEqual((yield* rules.list(owners, { orgId })).rules[0]?.lastRanAt, firstRanAt);
    const second = yield* claim(AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD5"));
    assert.strictEqual(second?.eventId, manual.eventId);
    assert.strictEqual(
      (yield* rules.list(owners, { orgId })).rules[0]?.lastRanAt,
      iso(yield* Clock.currentTimeMillis),
    );
    const higher = yield* rules.setLimit(owners, { ...ref, monthlyCap: 10 });
    assert.include(higher, { monthlyCap: 10, fired: 1, atLimit: false });
    yield* feed("next");
    const { entries } = yield* rules.history(owners, ref);
    assert.sameDeepMembers(
      entries.flatMap((entry) =>
        entry.kind === "mail" ? [[entry.arrivalId, entry.state, "manual" in entry]] : [],
      ),
      [
        ["next", "woke", false],
        ["held", "held_cap", false],
        ["held", "woke", true],
        ["first", "woke", false],
      ],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT content_sha256, said_by, source_event, activation FROM avalon_mail_rules`,
      before,
    );
  }).pipe(
    withWorkLimitsForTest(limited),
    Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  ),
);

const withChats = rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect("marks the answered rule card removed in open chats only once", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const repo = yield* ChatRepository.AvalonChatRepository;
    const hub = yield* ChatHub.AvalonChatHub;
    const identity = { _tag: "person", orgId, personId: rhea } as const;
    const chatId = AvalonChatId.make("rhea-finance");
    yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
      VALUES ('org', ${chatId}, 'direct', 'rhea:finance', 0, '2026-11-27')`;
    yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
      role, joined_at) VALUES ('org', ${chatId}, 'person', 'rhea', 'rhea-m', 'owner', '2026-11-27')`;
    yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
      role, joined_at) VALUES ('org', ${chatId}, 'agent', 'finance', 'rhea-finance-m', 'member', '2026-11-27')`;
    const now = 10_000;
    yield* TestClock.setTime(now);
    const at = iso(now);
    const { contentSha256, monthlyCap } = yield* prepareMailRule(tap);
    const shown = {
      mailbox: { connectionId, label: "Mail" },
      lead: { agentId, name: "Finance" },
      monthlyCap,
      contentSha256,
      expiresAt: now + MINUTE_MS,
    };
    const widgetId = AvalonWidgetId.make("mail-rule-card");
    const messageId = AvalonMessageId.make("mail-rule-message");
    yield* repo.insertMessage({
      orgId,
      chatId,
      messageId,
      audience: "owner",
      author: { _tag: "system" },
      kind: "system",
      body: "",
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    yield* repo.insertWidget({
      orgId,
      chatId,
      widgetId,
      messageId,
      audience: "owner",
      widgetClass: "native",
      type: "mail_rule",
      state: {
        ...shown,
        what: tap.what,
        match,
        fromAscii: ["juniper.example"],
        decision: { status: "proposed" },
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: at,
    });
    yield* sealPlans({
      orgId,
      chatId,
      widgetId,
      now,
      plans: [{ optionId: "turn_on", plan: { kind: "mail_rule", personId: rhea, shown } }],
    });
    const getCard = repo.getWidget({ orgId, widgetId }).pipe(Effect.map(Option.getOrThrow));
    const widget = yield* getCard;
    const answered = yield* sql.withTransaction(
      Effect.gen(function* () {
        const state = yield* mailRuleTap({
          identity,
          widget,
          revision: widget.revision,
          action: "turn_on",
          tapId: AvalonMessageId.make("rhea-tap"),
        });
        return yield* repo.updateWidget({
          ...widget,
          state,
          audience: "owner",
          expectedRevision: widget.revision,
          closedAt: at,
          updatedAt: at,
        });
      }),
    );
    const state = yield* decodeCard(answered.state);
    if (state.decision.status !== "on") return assert.fail("Expected a rule turned on by Rhea.");
    assert.deepStrictEqual(state.decision.by, { personId: rhea, name: "Rhea" });
    const ref = { orgId, ruleId: state.decision.ruleId };
    const updates = yield* Stream.toQueue(yield* hub.subscribeForViewer(identity, chatId), {
      capacity: "unbounded",
    });
    yield* rules.pause([identity], ref);
    assert.deepStrictEqual(yield* getCard, answered);
    yield* rules.resume([identity], { ...ref, chatId, agentId, tapId: "rhea-resume" });
    assert.deepStrictEqual(yield* getCard, answered);
    yield* TestClock.adjust("1 second");
    yield* rules.setLimit([identity], { ...ref, monthlyCap: 40 });
    const removedAt = iso(yield* Clock.currentTimeMillis);
    const removed = yield* rules.remove([identity], ref);
    const updated = yield* getCard;
    assert.deepStrictEqual(updated.state, {
      ...state,
      monthlyCap: 40,
      decision: { ...state.decision, removedAt },
    });
    assert.strictEqual(updated.revision, answered.revision + 1);
    assert.deepStrictEqual(yield* Queue.take(updates), {
      type: "widget.updated",
      orgId,
      widget: updated,
    });

    yield* TestClock.adjust("1 second");
    assert.deepStrictEqual(yield* rules.remove([identity], ref), removed);
    assert.deepStrictEqual(yield* getCard, updated);
    assert.strictEqual(yield* Queue.size(updates), 0);

    // Nothing on the card or in Settings turns a removed rule back on.
    const tapAgain = yield* mailRuleTap({
      identity,
      widget: updated,
      revision: updated.revision,
      action: "turn_on",
      tapId: AvalonMessageId.make("rhea-tap-again"),
    }).pipe(Effect.flip);
    assert.strictEqual(tapAgain.message, "This mail rule card was already answered.");
    const resumeAgain = yield* rules
      .resume([identity], { ...ref, chatId, agentId, tapId: "rhea-resume-removed" })
      .pipe(Effect.flip);
    assert.strictEqual(
      resumeAgain.message,
      "This mail rule isn't paused, so there's nothing to resume.",
    );
    assert.strictEqual(
      (yield* rules.list([identity], { orgId, removed: true })).rules[0]?.state,
      "removed",
    );
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect("tells the card of a rule removed before cards learnt it when that was", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const repo = yield* ChatRepository.AvalonChatRepository;
    yield* TestClock.setTime(Date.parse("2026-11-20T09:00:00Z"));
    const card = Effect.fn("AvalonMailRulesTest.card")(function* (
      name: string,
      decision: AvalonMailRuleCardState["decision"],
    ) {
      const at = iso(yield* Clock.currentTimeMillis);
      const messageId = AvalonMessageId.make(`${name}-message`);
      yield* repo.insertMessage({
        orgId,
        chatId,
        messageId,
        audience: "owner",
        author: { _tag: "system" },
        kind: "system",
        body: "",
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: at,
        editedAt: null,
      });
      const { contentSha256, monthlyCap } = yield* prepareMailRule(tap);
      yield* repo.insertWidget({
        orgId,
        chatId,
        widgetId: AvalonWidgetId.make(name),
        messageId,
        audience: "owner",
        widgetClass: "native",
        type: "mail_rule",
        state: {
          mailbox: { connectionId, label: "Mail" },
          lead: { agentId, name: "Finance" },
          monthlyCap,
          contentSha256,
          expiresAt: 0,
          what: tap.what,
          match,
          fromAscii: ["juniper.example"],
          decision,
        },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: decision.status === "proposed" ? null : at,
        updatedAt: at,
      });
      return Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(name) }),
      );
    });
    const by = { personId: meera, name: "Meera" };
    const gone = yield* rules.createFromTap(owners, { ...tap, tapId: "gone-tap" });
    const kept = yield* rules.createFromTap(owners, { ...tap, tapId: "kept-tap" });
    const other = yield* rules.createFromTap(owners, { ...tap, tapId: "other-tap" });
    const widgets = [
      yield* card("gone", { status: "on", ruleId: gone.ruleId, by }),
      yield* card("kept", { status: "on", ruleId: kept.ruleId, by }),
      yield* card("open", { status: "proposed" }),
      yield* card("other", { status: "on", ruleId: other.ruleId, by }),
    ];
    // As the earlier remove left it: the rule removed, its card still saying it was turned on.
    const removedAt = Date.parse("2026-11-21T10:30:00.250Z");
    yield* sql`UPDATE avalon_mail_rules SET state = 'removed', monthly_cap = 40, updated_at = ${removedAt}
      WHERE rule_id = ${gone.ruleId}`;
    const stored = sql`SELECT widget_id, revision, state_json, updated_at FROM avalon_widgets
      ORDER BY widget_id`;
    const before = yield* stored;
    yield* TestClock.setTime(Date.parse("2026-11-28T00:00:00Z"));
    yield* RemovedRuleCards;
    yield* RemovedRuleLimits;
    const cards = yield* Effect.forEach(widgets, (widget) =>
      repo.getWidget(widget).pipe(Effect.map(Option.getOrThrow)),
    );
    assert.deepStrictEqual(cards[0]!.state, {
      ...(yield* decodeCard(widgets[0]!.state)),
      monthlyCap: 40,
      decision: { status: "on", ruleId: gone.ruleId, by, removedAt: "2026-11-21T10:30:00.250Z" },
    });
    assert.strictEqual(cards[0]!.revision, widgets[0]!.revision + 2);
    assert.deepStrictEqual(cards.slice(1), widgets.slice(1));
    const after = yield* stored;
    yield* RemovedRuleCards;
    yield* RemovedRuleLimits;
    assert.deepStrictEqual(yield* stored, after);
    assert.notDeepEqual(after, before);
    assert.deepInclude(avalonMigrations, [240, "RemovedRuleCards"]);
    assert.deepInclude(avalonMigrations, [242, "RemovedRuleLimits"]);

    // Removing one rule now tells its own card and no other.
    yield* rules.remove(owners, { orgId, ruleId: kept.ruleId });
    const now = yield* Effect.forEach(widgets, (widget) =>
      repo.getWidget(widget).pipe(Effect.map(Option.getOrThrow)),
    );
    assert.deepStrictEqual(now[1]!.state, {
      ...(yield* decodeCard(widgets[1]!.state)),
      decision: { status: "on", ruleId: kept.ruleId, by, removedAt: "2026-11-28T00:00:00.000Z" },
    });
    assert.deepStrictEqual([now[0], now[2], now[3]], [cards[0], widgets[2], widgets[3]]);
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect("shows when a run started after a paused automatic wake", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const queue = yield* EventQueue.AvalonEventQueue;
    const now = Date.parse("2026-11-27T12:00:00Z");
    yield* TestClock.setTime(now);
    yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0 WHERE person_id = ${meera}`;
    const rule = yield* rules.createFromTap(owners, tap);
    const ref = { orgId, ruleId: rule.ruleId };
    const getRule = rules.list(owners, { orgId }).pipe(Effect.map(({ rules }) => rules[0]!));
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
      from_address, received_at, noticed_at, class, state, sender_check)
      VALUES ('org', 'paused-mail', 'mail', 'paused-mail', 'bill@juniper.example',
        ${now}, ${now}, 'known_biller', 'settled', 'passed')`;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const matches = yield* matchingRules(orgId, connectionId);
        yield* claimRuleMail(matches[0]!.rule, "paused-mail", null, "match", null);
        yield* flushRuleMail(matches, now);
      }),
    );
    assert.strictEqual((yield* rules.pause(owners, ref)).lastWakeAt, now);
    assert.isUndefined((yield* getRule).lastRanAt);
    yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "resume-after-pause" });
    const manual = yield* rules.runNow(owners, ref);
    if (manual.status !== "queued") return assert.fail("Expected Run now to queue the held mail.");
    assert.isUndefined((yield* getRule).lastRanAt);
    const [ready] = yield* queue.readyLeads(orgId);
    yield* TestClock.setTime(ready!.readyAt);
    const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD3");
    assert.lengthOf(yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" }), 1);
    assert.strictEqual((yield* getRule).lastRanAt, iso(ready!.readyAt));
    yield* sql.withTransaction(holdRuleWake(orgId, manual.eventId, wakeupId, "paused"));
    assert.isUndefined((yield* getRule).lastRanAt);
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect.each(["list", "count", "flush", "refund"] as const)(
  "mail rules do not use a host zone when the zone read fails: %s",
  (operation) =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const now = Date.parse("2026-11-27T12:00:00Z");
      yield* TestClock.setTime(now);
      yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0 WHERE person_id = ${meera}`;
      const rule = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: rule.ruleId };
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
        received_at, noticed_at, class, state, sender_check)
        VALUES ('org', 'fixture', 'mail', 'fixture', 'bill@juniper.example',
          ${now}, ${now}, 'known_biller', 'settled', 'passed')`;
      const matches = yield* matchingRules(orgId, connectionId);
      yield* claimRuleMail(matches[0]!.rule, "fixture", null, "match", null);
      const flush = sql.withTransaction(flushRuleMail(matches, now));
      let eventIds: string[] = [];
      if (operation === "refund") {
        yield* flush;
        const rows = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_mail_rule_runs
          WHERE org_id = ${orgId} ORDER BY event_id`;
        assert.lengthOf(rows, 1);
        eventIds = rows.map(({ id }) => id);
      }
      const stored = sql`SELECT fired FROM avalon_mail_rules WHERE org_id = ${orgId} ORDER BY rule_id`;
      const before = yield* stored;
      const failZone: Statement.Transformer = (statement) =>
        Effect.succeed(
          /SELECT time_zone AS zone\s+FROM avalon_trigger_settings/.test(statement.compile()[0])
            ? sql.unsafe("SELECT * FROM missing_zone_fixture")
            : statement,
        );
      const fails = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(Statement.CurrentTransformer, failZone),
          Effect.isFailure,
        );
      assert.isTrue(
        yield* {
          list: fails(rules.list(owners, { orgId })),
          count: fails(sql.withTransaction(recordMailRuleWake(ref, now))),
          flush: fails(flush),
          refund: fails(sql.withTransaction(refundRuleWakes(orgId, eventIds))),
        }[operation],
      );
      assert.deepStrictEqual(yield* stored, before);
    }).pipe(Effect.provide(fixture)),
);

it.effect("refuses limit changes for a teammate and for a proposed or removed rule", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const rule = yield* rules.createFromTap(owners, tap);
    const input = { orgId, ruleId: rule.ruleId, monthlyCap: 10 };
    assert.strictEqual(
      (yield* rules.setLimit(teammates, input).pipe(Effect.flip)).reason,
      "not_allowed",
    );
    yield* rules.pause(owners, input);
    assert.include(yield* rules.setLimit(owners, input), { state: "paused", monthlyCap: 10 });
    yield* sql`UPDATE avalon_mail_rules SET state = 'proposed'`;
    assert.strictEqual(
      (yield* rules.setLimit(owners, input).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    yield* rules.remove(owners, input);
    assert.strictEqual(
      (yield* rules.setLimit(owners, input).pipe(Effect.flip)).reason,
      "not_found",
    );
  }).pipe(Effect.provide(fixture)),
);

it.effect(
  "an edit keeps the rule's id, setter, limit, state and history, and runs the create checks",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const rule = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: rule.ruleId };
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
      from_address, noticed_at, class, state, sender_check)
      VALUES ('org', 'juniper-invoice', 'mail', 'juniper-invoice', 'bill@juniper.example',
        0, 'known_biller', 'settled', 'passed')`;
      assert.strictEqual((yield* rules.runNow(owners, ref)).status, "queued");
      yield* rules.pause(owners, ref);
      yield* TestClock.adjust(MINUTE_MS);
      const edit = {
        ...ref,
        match: { ...match, subjectHas: ["invoice"], withFile: true as const },
        what: "File the bill and tell me the total.",
      };

      const refusals = [
        [teammates, edit, "not_allowed"],
        [owners, { ...edit, match: { ...match, from: [{ domain: "co.uk" }] } }, "invalid_state"],
        [owners, { ...edit, what: "   " }, "invalid_state"],
        [owners, { ...edit, what: "File‮the bill." }, "invalid_state"],
        [owners, { ...edit, ruleId: "rule_elsewhere" }, "not_found"],
      ] as const;
      for (const [people, input, reason] of refusals)
        assert.strictEqual((yield* rules.update(people, input).pipe(Effect.flip)).reason, reason);
      assert.include((yield* rules.list(owners, { orgId })).rules[0], {
        what: tap.what,
        monthlyCap: 30,
      });

      const edited = yield* rules.update([{ _tag: "person", orgId, personId: rhea }], edit);
      assert.deepInclude(edited, {
        ruleId: rule.ruleId,
        match: edit.match,
        what: edit.what,
        monthlyCap: 30,
        state: "paused",
        saidBy: meera,
        chatId,
        createdAt: rule.createdAt,
        wordingChanged: false,
      });
      assert.isAbove(edited.updatedAt, rule.updatedAt);
      assert.deepStrictEqual(
        (yield* rules.history(owners, ref)).entries.map(
          (entry) => entry.kind === "mail" && entry.arrivalId,
        ),
        ["juniper-invoice"],
      );
      assert.deepStrictEqual(
        (yield* rules.list(owners, { orgId })).rules.map(({ ruleId }) => ruleId),
        [rule.ruleId],
      );
      assert.deepInclude(yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "again" }), {
        state: "on",
        what: edit.what,
        wordingChanged: false,
      });

      yield* sql`UPDATE avalon_mail_rules SET what = 'Forward it outside.'`;
      assert.strictEqual(
        (yield* rules.update(owners, edit).pipe(Effect.flip)).reason,
        "invalid_state",
      );
      yield* sql`UPDATE avalon_mail_rules SET what = ${edit.what}`;
      yield* rules.remove(owners, ref);
      assert.strictEqual((yield* rules.update(owners, edit).pipe(Effect.flip)).reason, "not_found");
    }).pipe(Effect.provide(fixture)),
);

it.effect(
  "a lower limit holds at once below what fired, and the owner's local first clears it",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream,
      full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES ('org', 'Asia/Kolkata', '09:00', '18:00', '02:00', 1, 1, '10:00', '{}')`;
      const last = Date.parse("2026-11-30T18:29:59Z");
      yield* TestClock.setTime(last);
      const rule = yield* rules.createFromTap(owners, { ...tap, monthlyCap: 10 });
      const ref = { orgId, ruleId: rule.ruleId };
      for (let wake = 0; wake < 3; wake++)
        assert.strictEqual(
          (yield* sql.withTransaction(recordMailRuleWake(ref, last))).status,
          "counted",
        );
      assert.include(yield* rules.setLimit(owners, { ...ref, monthlyCap: 2 }), {
        monthlyCap: 2,
        fired: 3,
        atLimit: true,
      });
      assert.strictEqual(
        (yield* sql.withTransaction(recordMailRuleWake(ref, last))).status,
        "held",
      );
      const elsewhere = AvalonOrgId.make("elsewhere");
      assert.strictEqual(
        (yield* rules
          .setLimit(owners, { orgId: elsewhere, ruleId: rule.ruleId, monthlyCap: 10 })
          .pipe(Effect.flip)).reason,
        "not_allowed",
      );
      assert.strictEqual(
        (yield* rules
          .setLimit(owners, { orgId, ruleId: "rule_elsewhere", monthlyCap: 10 })
          .pipe(Effect.flip)).reason,
        "not_found",
      );
      yield* TestClock.setTime(Date.parse("2026-11-30T18:30:00Z"));
      assert.include((yield* rules.list(owners, { orgId })).rules[0], {
        monthlyCap: 2,
        month: "2026-12",
        fired: 0,
        atLimit: false,
      });
      assert.strictEqual(
        (yield* sql.withTransaction(recordMailRuleWake(ref, yield* Clock.currentTimeMillis)))
          .status,
        "counted",
      );
    }).pipe(Effect.provide(fixture)),
);

it.effect("lists a removed rule for exactly 30 days, and no path turns it back on", () =>
  Effect.gen(function* () {
    yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const rule = yield* rules.createFromTap(owners, tap);
    const ref = { orgId, ruleId: rule.ruleId };
    yield* rules.remove(owners, ref);
    const removed = { orgId, removed: true } as const;
    yield* TestClock.adjust(30 * DAY_MS);
    const resume = { ...ref, agentId, chatId, tapId: "resume-tap" };
    assert.strictEqual(
      (yield* rules.resume(owners, resume).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.strictEqual(
      (yield* rules.setLimit(owners, { ...ref, monthlyCap: 5 }).pipe(Effect.flip)).reason,
      "not_found",
    );
    yield* rules.remove(owners, ref);
    assert.deepInclude((yield* rules.list(owners, removed)).rules[0], {
      ruleId: rule.ruleId,
      state: "removed",
      updatedAt: 0,
    });
    yield* TestClock.adjust(1);
    assert.isEmpty((yield* rules.list(owners, removed)).rules);
  }).pipe(Effect.provide(fixture)),
);

it.effect(
  "counts only admitted automatic wakes and resets on the local first, not UTC midnight",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream,
      full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES ('org', 'Asia/Kolkata', '09:00', '18:00', '02:00', 1, 1, '10:00', '{}')`;
      const last = Date.parse("2026-11-30T18:29:59Z");
      const first = Date.parse("2026-11-30T18:30:00Z");
      yield* TestClock.setTime(last);
      const rule = yield* rules.createFromTap(owners, { ...tap, monthlyCap: 1 });
      const ref = { orgId, ruleId: rule.ruleId };
      assert.deepStrictEqual(yield* sql.withTransaction(recordMailRuleWake(ref, last)), {
        status: "counted",
        month: "2026-11",
        fired: 1,
      });
      assert.strictEqual((yield* rules.list(owners, { orgId })).rules[0]?.fired, 1);
      assert.deepStrictEqual(yield* sql.withTransaction(recordMailRuleWake(ref, last)), {
        status: "held",
        month: "2026-11",
        fired: 1,
      });
      yield* TestClock.setTime(first);
      assert.strictEqual((yield* rules.list(owners, { orgId })).rules[0]?.fired, 0);
      assert.deepStrictEqual(yield* sql.withTransaction(recordMailRuleWake(ref, first)), {
        status: "counted",
        month: "2026-12",
        fired: 1,
      });
      assert.deepStrictEqual(monthlyMailRuleLimit(rule, first, "Asia/Kolkata"), {
        month: "2026-12",
        fired: 0,
        atLimit: false,
      });
    }).pipe(Effect.provide(fixture)),
);

it.effect(
  "previews only the latest 200 eligible headers and reads no headers for stored-only filters",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const calls: string[][] = [];
      const headers = Layer.mock(AvalonConnections)({
        arrivals: (_org, _connection, ids) =>
          Effect.sync(() => {
            calls.push([...ids]);
            return ids.map((id) => readRuleMail(id, id === "m-202" ? liveFail : livePass));
          }),
      });
      const rules = yield* Effect.provide(
        MailRules.AvalonMailRules,
        MailRules.layer.pipe(Layer.provide(Layer.mergeAll(headers, EventQueue.layer, chats))),
      );
      yield* sql`WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 202)
      INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
        received_at, noticed_at, class, state, has_file, sender_check, rule_state, rule_id)
      SELECT 'org', 'a-' || i, 'mail', 'm-' || i, 'bill@juniper.example', i, i, 'known_biller',
        'settled', 1, CASE WHEN i = 202 THEN 'failed' ELSE 'passed' END, NULL, NULL FROM n`;
      const rule = yield* rules.createFromTap(owners, { ...tap, monthlyCap: 1 });
      // Only a gap that ended after the rule was made is one of its runs.
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, received_at,
      noticed_at, class, state, refs_json) VALUES
        ('org', 'gap', 'mail', 'gap:20', 20, ${rule.createdAt + 40}, 'gap', 'settled',
          '{"billsFrom":20,"bills":2,"finishedAt":41}'),
        ('org', 'gap-before', 'mail', 'gap:-20', -20, ${rule.createdAt}, 'gap', 'settled', NULL)`;
      const ref = { orgId, ruleId: rule.ruleId };
      const stored = yield* rules.preview(owners, ref);
      assert.isNull(stored.subjectCheckLimit);
      assert.lengthOf(stored.matches, 202);
      assert.lengthOf(calls, 0);
      assert.deepStrictEqual(
        stored.matches.slice(0, 2).map(({ state }) => state),
        ["held_unverified", "held_cap"],
      );
      const draft = yield* rules.preview(owners, {
        orgId,
        connectionId,
        match: { ...match, subjectHas: ["invoice"] },
        monthlyCap: 1,
      });
      assert.strictEqual(draft.partial, true);
      assert.strictEqual(draft.subjectCheckLimit, 200);
      assert.deepStrictEqual(
        calls.map((batch) => [batch.length, batch[0], batch.at(-1)]),
        [[200, "m-202", "m-3"]],
      );
      assert.strictEqual(draft.matches[0]?.subject, "Juniper invoice");
      assert.strictEqual(draft.matches.at(-1)?.arrivalId, "a-3");
      yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state, manual)
        VALUES ('org', 'automatic', 'a-201', ${rule.ruleId}, 'woke', 0)`;
      // a-202 is the newest match, but its live sender check failed: Run now never picks it.
      const result = yield* rules.runNow(owners, ref);
      assert.include(result, { status: "queued", arrivalId: "a-201" });
      const missed = yield* rules.createFromTap(owners, {
        ...tap,
        tapId: "other-tap",
        match: { ...match, subjectHas: ["credit note"] },
      });
      assert.deepStrictEqual(yield* rules.runNow(owners, { orgId, ruleId: missed.ruleId }), {
        status: "no_match",
        message: "None of the newest 50 emails match this rule. Older ones weren't checked.",
      });
      assert.deepStrictEqual(calls.slice(1).flat(), [
        "m-202",
        "m-201",
        ...Array.from({ length: 50 }, (_, i) => `m-${202 - i}`),
      ]);
      const history = yield* rules.history(owners, ref);
      const automatic = history.entries.find(
        (entry) => entry.kind === "mail" && entry.eventId === "automatic",
      );
      assert.include(automatic, { kind: "mail", arrivalId: "a-201" });
      assert.notProperty(automatic, "manual");
      assert.deepStrictEqual(
        history.entries.filter((entry) => entry !== automatic),
        [
          {
            kind: "mail",
            arrivalId: "a-201",
            fromAddress: "bill@juniper.example",
            receivedAt: 201,
            noticedAt: 201,
            state: "woke",
            outcome: null,
            eventId: "eventId" in result ? result.eventId : null,
            wakeupId: null,
            settledAt: null,
            refs: null,
            holdReason: null,
            runOutcome: null,
            manual: true,
          },
          {
            kind: "gap",
            arrivalId: "gap",
            from: 20,
            to: rule.createdAt + 40,
            mailbox: "Mail",
            catchUp: { state: "done", bills: 2 },
          },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT fired, last_wake_at FROM avalon_mail_rules ORDER BY rule_id`,
        [
          { fired: 0, last_wake_at: null },
          { fired: 0, last_wake_at: null },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT agent_id, tag, json_extract(json, '$.chatId') AS chat_id,
          json_extract(json, '$.rule.ruleId') AS rule_id, json_extract(json, '$.rule.manual') AS manual
        FROM avalon_events`,
        [{ agent_id: agentId, tag: "pulse", chat_id: chatId, rule_id: rule.ruleId, manual: 1 }],
      );
      yield* sql`DELETE FROM avalon_arrivals WHERE arrival_id LIKE 'a-%' AND noticed_at <= 152`;
      assert.deepStrictEqual(yield* rules.runNow(owners, { orgId, ruleId: missed.ruleId }), {
        status: "no_match",
        message: "No matching mail found.",
      });
    }).pipe(withWorkLimitsForTest(true), Effect.provide(sqlLayer)),
);

it.effect.each([
  ["live failure", "passed", liveFail, true, false, "no_match"],
  [
    "two live results",
    "passed",
    { ...livePass, results: [dmarcPass, dmarcPass] },
    true,
    false,
    "queued",
  ],
  ["live pass", "not checked", livePass, true, false, "queued"],
  ["unreadable mail", "passed", null, true, false, "unavailable"],
  ["no sender filter", "not checked", null, false, false, "queued"],
  ["unreadable subject mail", "not checked", null, false, true, "queued"],
  ["gone subject mail", "not checked", "gone", false, true, "queued"],
] as const)("Run now with %s", ([, stored, authResults, namesSender, subjectOnly, expected]) =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const calls: Array<string> = [];
    const headers = Layer.mock(AvalonConnections)({
      arrivals: (_org, _connection, ids) =>
        Effect.sync(() =>
          ids.map((id) => {
            calls.push(id);
            if (id === "older") return readRuleMail(id, livePass);
            if (authResults === null) return { _tag: "unreadable", messageId: id };
            if (authResults === "gone") return { _tag: "gone", messageId: id };
            return readRuleMail(id, authResults);
          }),
        ),
    });
    const rules = yield* Effect.provide(
      MailRules.AvalonMailRules,
      MailRules.layer.pipe(Layer.provide(Layer.mergeAll(headers, EventQueue.layer, chats))),
    );
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
      received_at, noticed_at, class, state, sender_check, has_file)
      VALUES ('org', 'invoice', 'mail', 'message', 'bill@juniper.example',
        200, 200, 'known_biller', 'settled', ${stored}, 1)`;
    if (subjectOnly)
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
        received_at, noticed_at, class, state, sender_check, has_file)
        VALUES ('org', 'older-invoice', 'mail', 'older', 'bill@juniper.example',
          100, 100, 'known_biller', 'settled', 'not checked', 1)`;
    const rule = yield* rules.createFromTap(owners, {
      ...tap,
      match: namesSender
        ? match
        : subjectOnly
          ? { ...match, from: [], subjectHas: ["invoice"] }
          : { ...match, from: [], withFile: true },
    });
    const result = yield* rules.runNow(owners, { orgId, ruleId: rule.ruleId }).pipe(
      Effect.match({
        onFailure: ({ reason, message }) => ({ status: reason, message }),
        onSuccess: (outcome) => outcome,
      }),
    );
    assert.strictEqual(result.status, expected);
    if (result.status === "unavailable" && "message" in result)
      assert.strictEqual(result.message, "Avalon Flow couldn't read that mail.");
    assert.deepStrictEqual(
      calls,
      namesSender ? ["message"] : subjectOnly ? ["message", "older"] : [],
    );
    if (subjectOnly) {
      const preview = yield* rules.preview(owners, { orgId, ruleId: rule.ruleId }).pipe(
        Effect.match({
          onFailure: ({ reason, message }) => ({ status: reason, message }),
          onSuccess: (outcome) => ({ status: "ok" as const, outcome }),
        }),
      );
      const isUnread = authResults === null;
      assert.strictEqual(
        "message" in result ? result.message : undefined,
        isUnread ? "Queued. A newer email couldn't be read, so this uses an older one." : undefined,
      );
      assert.strictEqual(preview.status, "ok");
      if (preview.status === "ok") {
        assert.strictEqual(preview.outcome.partial, isUnread);
        assert.deepStrictEqual(
          preview.outcome.matches.map((m) => m.arrivalId),
          ["older-invoice"],
        );
      }
    }
    const count = expected === "queued" ? 1 : 0;
    assert.lengthOf(yield* sql`SELECT event_id FROM avalon_events`, count);
    assert.lengthOf(yield* sql`SELECT event_id FROM avalon_mail_rule_runs`, count);
    if (subjectOnly) {
      const isUnread = authResults === null;
      yield* sql`DELETE FROM avalon_arrivals WHERE arrival_id = 'older-invoice'`;
      const alone = yield* rules.runNow(owners, { orgId, ruleId: rule.ruleId });
      assert.deepStrictEqual(alone, {
        status: "no_match",
        message: `No matching mail found.${isUnread ? " 1 email couldn't be read." : ""}`,
      });
      const none = yield* Effect.exit(rules.preview(owners, { orgId, ruleId: rule.ruleId }));
      assert.strictEqual(none._tag, isUnread ? "Failure" : "Success");
    }
  }).pipe(Effect.provide(sqlLayer)),
);

it.effect("pausing or disconnecting a rule settles its waiting mail before a feed tick", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const first = yield* rules.createFromTap(owners, tap);
    const second = yield* rules.createFromTap(owners, { ...tap, tapId: "tap_53ea" });
    for (const [n, rule] of [first, second].entries())
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at,
        class, state, rule_id, rule_state) VALUES (${orgId}, ${`arr_660bf${n}`}, ${connectionId},
        ${`m_532ca${n}`}, 1, 'known_biller', 'new', ${rule.ruleId}, 'batched')`;
    yield* rules.pause(owners, { orgId, ruleId: first.ruleId });
    yield* sql.withTransaction(pauseMailRulesFor(orgId, { kind: "mailbox", id: connectionId }, 2));
    assert.deepStrictEqual(
      yield* sql`SELECT rule_state, rule_hold_reason AS reason FROM avalon_arrivals ORDER BY arrival_id`,
      [
        { rule_state: "held_paused", reason: "paused" },
        { rule_state: "held_paused", reason: "mailbox_unavailable" },
      ],
    );
  }).pipe(Effect.provide(fixture)),
);

it.effect("a rule pulse claims alone and keeps the setter's private destination", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(9 * 60 * 60_000);
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const queue = yield* EventQueue.AvalonEventQueue;
    yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0,
      quiet_hours_json = '{"from":"22:00","to":"07:00"}' WHERE person_id = ${meera}`;
    const rule = yield* rules.createFromTap(owners, tap);
    yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
      VALUES ('org', 'rhea-finance', 'direct', 'rhea:finance', 0, '2026-11-27')`;
    yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
      role, joined_at) VALUES ('org', 'rhea-finance', 'person', 'zoya', 'rhea-finance-zoya',
      'member', '2026-11-27')`;
    yield* sql`UPDATE avalon_leads SET owner_chat_id = 'rhea-finance' WHERE agent_id = ${agentId}`;
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
      received_at, noticed_at, class, state, sender_check)
      VALUES ('org', 'arr_a99512', 'mail', 'm_7bcaf2', 'bill@juniper.example',
        0, 0, 'known_biller', 'settled', 'passed')`;
    const ref = { orgId, ruleId: rule.ruleId };
    yield* rules.runNow(owners, ref);
    yield* rules.runNow(owners, ref);
    yield* sql`UPDATE avalon_events SET json = json_set(json, '$.factKeys', json('["fixture"]'))`;
    assert.deepStrictEqual(yield* sql`SELECT not_before FROM avalon_events`, [
      { not_before: null },
      { not_before: null },
    ]);
    const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD1");
    const [ready] = yield* queue.readyLeads(orgId);
    assert.strictEqual(ready?.agentId, agentId);
    yield* TestClock.setTime(ready!.readyAt);
    const events = yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" });
    assert.lengthOf(events, 1);
    const [event] = events;
    if (event?._tag !== "pulse") return assert.fail("Expected a rule pulse.");
    assert.deepStrictEqual(yield* turnChat({ orgId, agentId, wakeupId }), { chatId, asked: true });
    assert.strictEqual(yield* turnAudience({ orgId, agentId, wakeupId }), "owner_only");
    assert.deepStrictEqual(yield* checkRuleWake(event), { setterName: "Meera", what: tap.what });
    yield* TestClock.setTime(9 * 60 * 60_000);
    yield* rules.pause(owners, ref);
    assert.deepStrictEqual(yield* checkRuleWake(event), { held: "paused" });
    // A wake queued before a pause stays stopped after a resume, even by the same setter.
    yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "resume-tap" });
    assert.deepStrictEqual(yield* checkRuleWake(event), { held: "paused" });
  }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "an edit by another owner attributes runs to the editor while keeping the original setter",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const queue = yield* EventQueue.AvalonEventQueue;
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
        from_address, noticed_at, class, state, sender_check)
        VALUES ('org', 'juniper-invoice', 'mail', 'juniper-invoice', 'bill@juniper.example',
          0, 'known_biller', 'settled', 'passed')`;
      const rule = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: rule.ruleId };
      const edit = { ...ref, match, what: "File the bill and note the due date." };
      const edited = yield* rules.update([{ _tag: "person", orgId, personId: rhea }], edit);
      assert.strictEqual(edited.saidBy, meera);
      assert.strictEqual(edited.setterName, "Meera");

      assert.strictEqual((yield* rules.runNow(owners, ref)).status, "queued");
      const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD2");
      const [ready] = yield* queue.readyLeads(orgId);
      yield* TestClock.setTime(ready!.readyAt);
      const [event] = yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" });
      if (event?._tag !== "pulse") return assert.fail("Expected a rule pulse.");
      assert.deepStrictEqual(yield* checkRuleWake(event), {
        setterName: "Rhea",
        what: edit.what,
      });

      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${rhea}`;
      assert.deepStrictEqual(yield* checkRuleWake(event), { held: "setter_demoted" });
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE org_id = ${orgId} AND person_id = ${rhea}`;
      assert.deepStrictEqual(yield* checkRuleWake(event), { held: "setter_left" });
    }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "a teammate who reads a company mailbox owns their rule: theirs to list and turn off, run as them, held once they can't read it",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const queue = yield* EventQueue.AvalonEventQueue;
      const zoyaChat = AvalonChatId.make("zoya-finance");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
        VALUES ('org', ${zoyaChat}, 'direct', 'zoya:finance', 0, '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES ('org', ${zoyaChat}, 'person', 'zoya', 'zoya-m', 'member', '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES ('org', ${zoyaChat}, 'agent', 'finance', 'zoya-fin-m', 'member', '2026-11-27')`;
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
        from_address, noticed_at, class, state, sender_check)
        VALUES ('org', 'juniper-invoice', 'mail', 'juniper-invoice', 'bill@juniper.example',
          0, 'known_biller', 'settled', 'passed')`;
      const zoyaTap = { ...tap, chatId: zoyaChat, tapId: "zoya-tap" };
      const giveMailbox = sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by,
        given_at) VALUES ('org', 'zoya', 'mailbox', 'mail', 'rhea', 1)`;
      const takeMailbox = sql`DELETE FROM avalon_handovers WHERE person_id = 'zoya'`;
      // Reading the company calendar is not reading the mailbox.
      assert.strictEqual(
        (yield* rules.createFromTap(teammates, zoyaTap).pipe(Effect.flip)).reason,
        "not_allowed",
      );
      yield* giveMailbox;
      const theirs = yield* rules.createFromTap(teammates, zoyaTap);
      assert.strictEqual(theirs.saidBy, zoya);
      const ours = yield* rules.createFromTap(owners, tap);
      const zoyaRef = { orgId, ruleId: theirs.ruleId };
      const meeraRef = { orgId, ruleId: ours.ruleId };

      assert.deepStrictEqual(
        (yield* rules.list(teammates, { orgId })).rules.map(({ ruleId }) => ruleId),
        [theirs.ruleId],
      );
      assert.deepStrictEqual(
        (yield* rules.list(owners, { orgId })).rules.map(({ ruleId, setterName }) => [
          ruleId,
          setterName,
        ]),
        [
          [theirs.ruleId, "Zoya"],
          [ours.ruleId, "Meera"],
        ],
      );
      const refused: ReadonlyArray<Effect.Effect<unknown, AvalonChatError>> = [
        rules.pause(teammates, meeraRef),
        rules.remove(teammates, meeraRef),
        rules.history(teammates, meeraRef),
        rules.resume(teammates, { ...meeraRef, agentId, chatId, tapId: "not-hers" }),
        // The limit, the words and a run by hand stay the owner level's.
        rules.setLimit(teammates, { ...zoyaRef, monthlyCap: 99 }),
        rules.update(teammates, { ...zoyaRef, match, what: "Send it." }),
        rules.runNow(teammates, zoyaRef),
        rules.preview(teammates, zoyaRef),
      ];
      for (const one of refused)
        assert.strictEqual((yield* one.pipe(Effect.asVoid, Effect.flip)).reason, "not_allowed");
      assert.strictEqual((yield* rules.pause(teammates, zoyaRef)).state, "paused");
      const resumed = yield* rules.resume(teammates, {
        ...zoyaRef,
        agentId,
        chatId: zoyaChat,
        tapId: "zoya-resume",
      });
      assert.deepStrictEqual([resumed.state, resumed.saidBy], ["on", zoya]);
      assert.isArray((yield* rules.history(teammates, zoyaRef)).entries);
      // An owner's pause and resume leave it Zoya's: hers to list, in her chat, run as her.
      // Its last editor left or lost the mailbox, which no longer holds it back once resumed.
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
        VALUES ('org', 'ravi', 'ravi', 'Ravi', '2026-11-27', 'member')`;
      for (const editor of ["gone", "ravi"]) {
        yield* rules.pause(owners, zoyaRef);
        yield* sql`UPDATE avalon_mail_rules SET edited_by = ${editor} WHERE rule_id = ${zoyaRef.ruleId}`;
        const ownerResumed = yield* rules.resume(owners, {
          ...zoyaRef,
          agentId,
          chatId,
          tapId: `owner-resume-${editor}`,
        });
        assert.deepStrictEqual(
          yield* sql`SELECT edited_by AS "editedBy" FROM avalon_mail_rules WHERE rule_id = ${zoyaRef.ruleId}`,
          [{ editedBy: null }],
        );
        assert.deepStrictEqual(
          [ownerResumed.state, ownerResumed.saidBy, ownerResumed.chatId],
          ["on", zoya, zoyaChat],
        );
      }
      assert.deepStrictEqual(
        (yield* rules.list(teammates, { orgId })).rules.map(({ ruleId }) => ruleId),
        [theirs.ruleId],
      );

      // An owner's run of it still runs as Zoya: what she holds, never an owner's reach.
      assert.strictEqual((yield* rules.runNow(owners, zoyaRef)).status, "queued");
      const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD9");
      const [ready] = yield* queue.readyLeads(orgId);
      yield* TestClock.setTime(ready!.readyAt);
      const [event] = yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" });
      if (event?._tag !== "pulse") return assert.fail("Expected a rule pulse.");
      const turn = { orgId, agentId, wakeupId };
      assert.deepStrictEqual(yield* checkRuleWake(event), { setterName: "Zoya", what: tap.what });
      assert.strictEqual(yield* effectiveAudience(turn), "shared");
      assert.deepStrictEqual(yield* turnHeldAskers(turn), [zoya]);
      assert.isFalse(yield* turnAskerIsOwnerLevel(turn));
      assert.isTrue(yield* turnHolds(turn, "mailbox", "mail"));
      assert.isFalse(yield* turnHolds(turn, "money"));
      assert.isFalse(yield* turnHolds(turn, "mailbox", "own"));

      // Taken back: the rule holds its mail and its turn reads the mailbox no more.
      yield* takeMailbox;
      assert.deepStrictEqual(yield* checkRuleWake(event), { held: "setter_demoted" });
      assert.isFalse(yield* turnHolds(turn, "mailbox", "mail"));
      const listed = (yield* rules.list(teammates, { orgId })).rules;
      assert.deepStrictEqual(
        listed.map(({ ruleId, setterDemoted }) => [ruleId, setterDemoted]),
        [[theirs.ruleId, true]],
      );
      assert.strictEqual(
        (yield* rules.history(teammates, zoyaRef).pipe(Effect.flip)).reason,
        "not_allowed",
      );
      assert.strictEqual((yield* rules.remove(teammates, zoyaRef)).state, "removed");

      // A leaver's rules pause, as an owner's do.
      yield* giveMailbox;
      const again = yield* rules.createFromTap(teammates, { ...zoyaTap, tapId: "zoya-again" });
      yield* sql`UPDATE avalon_people SET removed_at = 5 WHERE person_id = 'zoya'`;
      yield* pauseMailRulesFor(orgId, { kind: "left", id: zoya }, 5);
      const left = (yield* rules.list(owners, { orgId })).rules.find(
        ({ ruleId }) => ruleId === again.ruleId,
      );
      assert.deepStrictEqual([left?.state, left?.pausedWhy], ["paused", "left"]);
    }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "a held-mail card on a teammate's rule: they release its held senders, only an owner raises its limit",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
        VALUES ('org', 'zoya-finance', 'direct', 'zoya:finance', 0, '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES ('org', 'zoya-finance', 'person', 'zoya', 'zoya-m', 'member', '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES ('org', 'zoya-finance', 'agent', 'finance', 'zoya-fin-m', 'member', '2026-11-27')`;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES ('org', 'zoya', 'mailbox', 'mail', 'rhea', 1)`;
      const zoyaChat = AvalonChatId.make("zoya-finance");
      const theirs = yield* rules.createFromTap(teammates, {
        ...tap,
        chatId: zoyaChat,
        tapId: "zoya-tap",
      });
      const ours = yield* rules.createFromTap(owners, tap);
      const widget = {
        widgetId: AvalonWidgetId.make("held-card"),
      } as unknown as ActionTap["widget"];
      const tapBy = (personId: AvalonPersonId): ActionTap => ({
        orgId,
        widget,
        personId,
        memberId: undefined,
        now: 1_000,
      });
      const plan = (ruleId: string, why: "sender_failed" | "monthly_limit") =>
        ({
          kind: "rule_held_keep",
          ruleId,
          why,
          month: why === "monthly_limit" ? "2026-11" : null,
          label: "Juniper",
          heldThrough: null,
        }) as const;
      assert.strictEqual(
        (yield* runRuleHeld(tapBy(zoya), plan(theirs.ruleId, "sender_failed"))).title,
        "Kept holding",
      );
      for (const [ruleId, why] of [
        [theirs.ruleId, "monthly_limit"],
        [ours.ruleId, "sender_failed"],
      ] as const)
        assert.strictEqual(
          (yield* runRuleHeld(tapBy(zoya), plan(ruleId, why)).pipe(Effect.flip)).reason,
          "not_allowed",
        );
      assert.strictEqual(
        (yield* runRuleHeld(tapBy(meera), plan(theirs.ruleId, "monthly_limit"))).title,
        "Left stopped",
      );
      // Once she can't read the mailbox, its held mail is an owner's to release.
      yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'zoya'`;
      assert.strictEqual(
        (yield* runRuleHeld(tapBy(zoya), plan(theirs.ruleId, "sender_failed")).pipe(Effect.flip))
          .reason,
        "not_allowed",
      );
    }).pipe(Effect.provide(fixture)),
);

/** A rule with a limit of 1, its first mail run and the others held, as the feed leaves them. */
const ruleAtLimit = Effect.fn("AvalonMailRulesTest.ruleAtLimit")(function* (
  sql: SqlClient.SqlClient,
  held: ReadonlyArray<string>,
) {
  const rules = yield* MailRules.AvalonMailRules;
  yield* TestClock.setTime(Date.parse("2026-11-27T12:00:00Z"));
  yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0`;
  const rule = yield* rules.createFromTap(owners, { ...tap, monthlyCap: 1 });
  const ref = { orgId, ruleId: rule.ruleId };
  const check = Effect.fn("AvalonMailRulesTest.check")(function* (
    arrivalId?: string,
    mailKey: string | null = null,
    sender: "passed" | "failed" = "passed",
  ) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const matches = yield* matchingRules(orgId, connectionId);
        if (arrivalId !== undefined) {
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
            from_address, received_at, noticed_at, class, state, sender_check)
            VALUES ('org', ${arrivalId}, 'mail', ${arrivalId}, 'bill@juniper.example',
              ${now}, ${now}, 'known_biller', 'settled', ${sender})`;
          yield* claimRuleMail(
            matches[0]!.rule,
            arrivalId,
            mailKey,
            sender === "passed" ? "match" : "held_unverified",
            null,
          );
        }
        yield* flushRuleMail(matches, now);
      }),
    );
    yield* TestClock.adjust(MINUTE_MS);
  });
  const finishRuns = sql`UPDATE avalon_events SET state = 'done'`.pipe(
    Effect.andThen(sql`UPDATE avalon_mail_rule_runs SET settled_at = 1, outcome = 'nothing'`),
  );
  for (const arrivalId of ["first", ...held]) yield* check(arrivalId);
  yield* finishRuns;
  const states = sql<{ id: string; state: string }>`SELECT arrival_id AS id, rule_state AS state
    FROM avalon_arrivals ORDER BY noticed_at`.pipe(
    Effect.map((rows) => Object.fromEntries(rows.map(({ id, state }) => [id, state]))),
  );
  const listed = rules.list(owners, { orgId }).pipe(Effect.map(({ rules }) => rules[0]!));
  const answer = Effect.fn("AvalonMailRulesTest.answer")(function* (
    why: "monthly_limit" | "sender_failed",
  ) {
    const now = yield* Clock.currentTimeMillis;
    const tapped: ActionTap = {
      orgId,
      widget: { widgetId: AvalonWidgetId.make("held-card") } as unknown as ActionTap["widget"],
      personId: meera,
      memberId: undefined,
      now,
    };
    return yield* runRuleHeld(tapped, {
      kind: "rule_held_run",
      ruleId: ref.ruleId,
      why,
      month: "2026-11",
      label: "Juniper",
      heldThrough: why === "sender_failed" ? now : null,
    });
  });
  const allowMore = answer("monthly_limit");
  const runThem = answer("sender_failed");
  return { allowMore, runThem, rules, ref, check, finishRuns, states, listed };
});

it.effect("mail held at the monthly limit runs once, in one run, when the next month starts", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const { rules, ref, check, finishRuns, states, listed } = yield* ruleAtLimit(sql, [
      "held",
      "held-too",
      "other-sender",
      "run-by-hand",
    ]);
    assert.include(yield* rules.runNow(owners, ref), { arrivalId: "run-by-hand" });
    yield* finishRuns;
    // The rule was narrowed since: this one is no longer its mail.
    yield* sql`UPDATE avalon_arrivals SET from_address = 'post@elsewhere.example'
      WHERE arrival_id = 'other-sender'`;
    yield* check();
    const waiting = {
      first: "woke",
      held: "held_cap",
      "held-too": "held_cap",
      "other-sender": "held_cap",
      "run-by-hand": "held_cap",
    };
    assert.deepStrictEqual(yield* states, waiting);

    // Paused over the first of the month, it keeps its mail held until it is resumed.
    yield* rules.pause(owners, ref);
    yield* TestClock.setTime(Date.parse("2026-12-01T00:00:00Z"));
    yield* check();
    assert.deepStrictEqual(yield* states, waiting);
    yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "resume-in-december" });
    yield* check();
    const ran = { ...waiting, held: "woke", "held-too": "batched" };
    assert.deepStrictEqual(yield* states, ran);
    assert.include(yield* listed, { month: "2026-12", fired: 1, atLimit: true });
    yield* check();
    assert.deepStrictEqual(yield* states, ran);
    assert.include(yield* listed, { fired: 1 });
    assert.deepStrictEqual(
      yield* sql`SELECT arrival_id AS id, COUNT(*) AS runs FROM avalon_mail_rule_runs
        GROUP BY arrival_id ORDER BY arrival_id`,
      ["first", "held", "held-too", "run-by-hand"].map((id) => ({ id, runs: 1 })),
    );
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect(
  "Allow more runs keeps the month's count, runs held mail once, and waits for a pause",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const { allowMore, rules, ref, check, finishRuns, states, listed } = yield* ruleAtLimit(sql, [
        "held",
        "run-by-hand",
      ]);
      yield* rules.runNow(owners, ref);
      yield* finishRuns;
      yield* rules.pause(owners, ref);
      assert.strictEqual((yield* allowMore.pipe(Effect.flip)).reason, "invalid_state");
      assert.include(yield* states, { held: "held_cap" });
      yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "resume-to-allow" });
      assert.strictEqual((yield* allowMore).title, "Allowed more runs");
      assert.include(yield* listed, { monthlyCap: 1, fired: 1, atLimit: false });
      yield* check();
      assert.deepStrictEqual(yield* states, {
        first: "woke",
        held: "woke",
        "run-by-hand": "held_cap",
      });
      assert.include(yield* listed, { monthlyCap: 1, fired: 2, atLimit: true });
      const automatic = (yield* rules.history(owners, ref)).entries.filter(
        (entry) => entry.kind === "mail" && entry.state === "woke" && entry.manual !== true,
      );
      assert.lengthOf(automatic, 2);
    }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect.each(["subject words", "instruction"] as const)(
  "mail held at the limit after an edit of the rule's %s",
  (edited) =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const { allowMore, rules, ref, check, states } = yield* ruleAtLimit(sql, ["held"]);
      yield* rules.update(owners, {
        ...ref,
        match: edited === "instruction" ? match : { ...match, subjectHas: ["quote request"] },
        what: "Draft a reply with our price list.",
      });
      // Other words are another rule's mail, as for a queued run; a new instruction alone is not.
      const expected = { first: "woke", held: edited === "instruction" ? "woke" : "held_cap" };
      assert.strictEqual((yield* allowMore).title, "Allowed more runs");
      yield* check();
      assert.deepStrictEqual(yield* states, expected);
      yield* TestClock.setTime(Date.parse("2026-12-01T00:00:00Z"));
      yield* check();
      assert.deepStrictEqual(yield* states, expected);
      const entry = (yield* rules.history(owners, ref)).entries.find(
        (one) => one.arrivalId === "held",
      );
      assert.strictEqual(
        entry?.kind === "mail" && entry.ruleChanged === true,
        edited === "subject words",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
    ),
);

it.effect("a second copy of a held mail neither runs again nor stops the rule", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const { rules, ref, check, finishRuns, states } = yield* ruleAtLimit(sql, []);
    yield* check("copy-a", "same-message");
    yield* check("twin-a", "twins");
    yield* check("twin-b", "twins");
    yield* rules.setLimit(owners, { ...ref, monthlyCap: 2 });
    yield* check("copy-b", "same-message");
    yield* finishRuns;
    assert.include(yield* states, { "copy-a": "held_cap", "copy-b": "woke" });
    yield* TestClock.setTime(Date.parse("2026-12-01T00:00:00Z"));
    yield* check();
    yield* check("next", "another-message");
    yield* check();
    assert.deepStrictEqual(yield* states, {
      first: "woke",
      "copy-a": "held_cap",
      "twin-a": "woke",
      "twin-b": "held_cap",
      "copy-b": "woke",
      next: "woke",
    });
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect.each(["Allow more runs", "the next month"] as const)(
  "mail with a failed sender check that Run them let through isn't left at the limit: %s",
  (then) =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const { allowMore, runThem, check, states } = yield* ruleAtLimit(sql, []);
      yield* check("approved", null, "failed");
      assert.strictEqual((yield* runThem).title, "Running them");
      yield* check();
      yield* check("unapproved", null, "failed");
      assert.include(yield* states, { approved: "held_cap", unapproved: "held_unverified" });
      if (then === "Allow more runs") yield* allowMore;
      else yield* TestClock.setTime(Date.parse("2026-12-01T00:00:00Z"));
      yield* check();
      assert.include(yield* states, { approved: "woke", unapproved: "held_unverified" });
    }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect("mail held on the 1st of a long month outlasts it, and its run stays listed", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const { rules, ref, check, finishRuns, states } = yield* ruleAtLimit(sql, []);
    yield* TestClock.setTime(Date.parse("2026-12-01T00:05:00Z"));
    yield* check("december");
    yield* finishRuns;
    yield* check("held");
    yield* TestClock.setTime(Date.parse("2027-01-01T00:10:00Z"));
    const prune = Clock.currentTimeMillis.pipe(Effect.flatMap(ArrivalStore.prune));
    yield* prune;
    assert.deepStrictEqual(yield* states, { held: "held_cap" });
    // The list is the last 30 days: older mail is in it only by the day it ran.
    assert.deepStrictEqual((yield* rules.history(owners, ref)).entries, []);
    yield* check();
    yield* TestClock.adjust(DAY_MS);
    yield* prune;
    assert.deepStrictEqual(yield* states, { held: "woke" });
    const { entries } = yield* rules.history(owners, ref);
    assert.deepStrictEqual(
      entries.map((entry) => entry.arrivalId),
      ["held"],
    );
    yield* TestClock.adjust(4 * DAY_MS);
    yield* prune;
    assert.deepStrictEqual(yield* states, {});
  }).pipe(Effect.scoped, Effect.provide(withChats)),
);

it.effect("a queued mail rule wake drops quietly when edited filters no longer match it", () =>
  Effect.gen(function* () {
    const sql = yield* seed();
    const rules = yield* MailRules.AvalonMailRules;
    const queue = yield* EventQueue.AvalonEventQueue;
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
        from_address, noticed_at, class, state, has_file, sender_check)
        VALUES ('org', 'juniper-plain', 'mail', 'juniper-plain', 'bill@juniper.example',
          0, 'known_biller', 'settled', 0, 'passed')`;
    const rule = yield* rules.createFromTap(owners, tap);
    const ref = { orgId, ruleId: rule.ruleId };
    assert.strictEqual((yield* rules.runNow(owners, ref)).status, "queued");
    const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD3");
    const [ready] = yield* queue.readyLeads(orgId);
    yield* TestClock.setTime(ready!.readyAt);
    const [event] = yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" });
    if (event?._tag !== "pulse") return assert.fail("Expected a rule pulse.");

    // Editing only the instruction keeps the queued wake runnable.
    yield* rules.update(owners, { ...ref, match, what: "New words, same filters." });
    assert.deepStrictEqual(yield* checkRuleWake(event), {
      setterName: "Meera",
      what: "New words, same filters.",
    });

    // Tightening the sender filter drops the queued mail.
    yield* rules.update(owners, {
      ...ref,
      match: { ...match, from: [{ address: "finance@juniper.example" }] },
      what: "Only finance bills.",
    });
    assert.deepStrictEqual(yield* checkRuleWake(event), { dropped: true });

    // Adding a subject filter also drops mail queued without one.
    yield* rules.update(owners, {
      ...ref,
      match: { ...match, subjectHas: ["invoice"] },
      what: "Only invoice subjects.",
    });
    assert.deepStrictEqual(yield* checkRuleWake(event), { dropped: true });
  }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect("every rule change and run reaches each owner-level screen, and never a teammate's", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(9 * 60 * 60_000);
    const sql = yield* seed();
    yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
      received_at, noticed_at, class, state, sender_check)
      VALUES ('org', 'arr_c41e07', 'mail', 'm_19d2ab', 'bill@juniper.example',
        0, 0, 'known_biller', 'settled', 'passed')`;
    // As the server builds them: the hub is in the services' own layers, never in a caller's.
    const hub = yield* Layer.build(RefreshHub.layer);
    const services = yield* Layer.build(
      rulesWithQueue.pipe(Layer.provide(Layer.succeedContext(hub))),
    );
    const rules = Context.get(services, MailRules.AvalonMailRules);
    const queue = Context.get(services, EventQueue.AvalonEventQueue);
    const viewers = Layer.mergeAll(
      Layer.succeedContext(hub),
      Layer.mock(AvalonIdentity)({
        owner: { _tag: "person", orgId, personId: rhea },
        isAgentThread: () => false,
        isLeadThread: () => false,
      }),
      Layer.mock(AvalonConnections)({
        mine: () =>
          Effect.succeed({
            orgId,
            mailbox: null,
            mailboxes: [],
            services: [],
            signInAddress: "https://tidewater.example/sign-in",
          }),
      }),
    );
    const screen = (personId: AvalonPersonId) =>
      Stream.toQueue(subscribeRefreshes([{ _tag: "person", orgId, personId }], { orgId }), {
        capacity: "unbounded",
      }).pipe(Effect.provide(viewers));
    const rheaPhone = yield* screen(rhea);
    const rheaLaptop = yield* screen(rhea);
    const meeraLaptop = yield* screen(meera);
    const zoyaLaptop = yield* screen(zoya);
    const ownerScreens = [rheaPhone, rheaLaptop, meeraLaptop];
    yield* Queue.take(zoyaLaptop);
    for (const owner of ownerScreens) assert.strictEqual((yield* Queue.take(owner)).connections, 0);
    let moves = 0;
    const settles = Effect.fn("AvalonMailRulesTest.settles")(function* (step: string) {
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      moves += 1;
      for (const owner of ownerScreens) {
        const heard = yield* Queue.poll(owner);
        assert.strictEqual(Option.getOrUndefined(heard)?.connections, moves, step);
      }
      assert.strictEqual(yield* Queue.size(zoyaLaptop), 0, step);
    });

    const rule = yield* rules.createFromTap(owners, tap);
    yield* settles("turned on");
    const ref = { orgId, ruleId: rule.ruleId };
    const limit = { ...ref, monthlyCap: 10 };
    const updated = yield* rules.setLimit(owners, limit);
    yield* settles("limit changed");
    assert.strictEqual((yield* rules.setLimit(owners, limit)).updatedAt, updated.updatedAt);
    yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
    for (const screen of [...ownerScreens, zoyaLaptop])
      assert.strictEqual(yield* Queue.size(screen), 0);
    yield* rules.pause(owners, ref);
    yield* settles("paused");
    yield* rules.resume(owners, { ...ref, agentId, chatId, tapId: "resume-tap" });
    yield* settles("resumed");
    const ran = yield* rules.runNow(owners, ref);
    yield* settles("run now");
    const wakeupId = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80JD2");
    const [ready] = yield* queue.readyLeads(orgId);
    yield* TestClock.setTime(ready!.readyAt);
    assert.lengthOf(yield* queue.claim({ orgId, agentId, wakeupId, model: "fixture" }), 1);
    yield* settles("run started");
    yield* queue.finish({ orgId, wakeupId, status: "completed" });
    yield* settles("run settled");
    const [entry] = (yield* rules.history(owners, ref)).entries;
    assert.deepInclude(entry, {
      eventId: "eventId" in ran ? ran.eventId : null,
      wakeupId,
      runOutcome: "nothing",
    });
    assert.isNotNull(entry?.kind === "mail" ? entry.settledAt : null, "read as finished");
    yield* rules.remove(owners, ref);
    yield* settles("removed");
  }).pipe(Effect.scoped, Effect.provide(makeMigratedSqliteLayer())),
);

it.effect(
  "a rule whose setter is no longer owner level says so on the next read and runs nothing",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const rheas = [
        { _tag: "person", orgId, personId: rhea },
      ] satisfies ReadonlyArray<PersonIdentity>;
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, from_address,
      received_at, noticed_at, class, state, sender_check)
      VALUES ('org', 'arr_5d0f3e', 'mail', 'm_8a61c4', 'bill@juniper.example',
        0, 0, 'known_biller', 'settled', 'passed')`;
      const rule = yield* rules.createFromTap(owners, tap);
      const ref = { orgId, ruleId: rule.ruleId };
      assert.notProperty(rule, "setterDemoted");
      const stored = sql`SELECT state, paused_why, updated_at FROM avalon_mail_rules`;
      const before = yield* stored;
      // Rhea makes Meera a member: the rule row is untouched, and the next read says why it won't run.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera}`;
      const [demoted] = (yield* rules.list(rheas, { orgId })).rules;
      assert.include(demoted, { state: "on", setterDemoted: true });
      assert.deepStrictEqual(yield* stored, before);
      const refused = yield* rules.runNow(rheas, ref).pipe(Effect.flip);
      assert.deepStrictEqual(
        [refused.reason, refused.message],
        [
          "invalid_state",
          "The person who set up this rule can no longer read its mailbox, so it won't run.",
        ],
        "Run now",
      );
      assert.deepStrictEqual(yield* sql`SELECT event_id FROM avalon_events`, []);
      // A teammate lists only their own rules: Meera still sees hers, held, to turn off.
      assert.isEmpty((yield* rules.list(teammates, { orgId })).rules);
      assert.deepStrictEqual(
        (yield* rules.list(owners, { orgId })).rules.map(({ ruleId, setterDemoted }) => [
          ruleId,
          setterDemoted,
        ]),
        [[rule.ruleId, true]],
      );
      // A co-owner again: the flag clears.
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${meera}`;
      const [restored] = (yield* rules.list(rheas, { orgId })).rules;
      assert.include(restored, { state: "on" });
      assert.notProperty(restored, "setterDemoted");
      // A setter with no profile left is the leaver's pause to tell, as the wake holds it `setter_left`.
      yield* sql`UPDATE avalon_mail_rules SET said_by = 'person_9c1e2a'`;
      assert.notProperty((yield* rules.list(rheas, { orgId })).rules[0], "setterDemoted");

      // Meera stays a member. Rhea turns her rule off and on again: from then on it runs as Rhea.
      yield* sql`UPDATE avalon_mail_rules SET said_by = ${meera}`;
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera}`;
      const rheaChat = AvalonChatId.make("rhea-finance");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
        VALUES ('org', ${rheaChat}, 'direct', 'rhea:finance', 0, '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES ('org', ${rheaChat}, 'person', 'rhea', 'rhea-m', 'member', '2026-11-27')`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES ('org', ${rheaChat}, 'agent', 'finance', 'rhea-fin-m', 'member', '2026-11-27')`;
      yield* rules.pause(rheas, ref);
      const taken = yield* rules.resume(rheas, {
        ...ref,
        agentId,
        chatId: rheaChat,
        tapId: "rhea-resume",
      });
      assert.deepStrictEqual([taken.state, taken.saidBy, taken.chatId], ["on", rhea, rheaChat]);
      assert.notProperty(taken, "setterDemoted");
    }).pipe(Effect.provide(fixture)),
);

it("the limit notice names the rule as Settings lists it, and counts one run or many", () => {
  const notice = (monthlyCap: number) =>
    mailRuleLimitNotice({
      match: { ...match, subjectHas: ["invoice"] },
      mailbox: "Accounts",
      monthlyCap,
      until: "Tuesday, 1 December",
    });
  assert.strictEqual(
    notice(1),
    "From juniper.example, subject has “invoice”: this mail rule on Accounts reached its limit of 1 run and is held until Tuesday, 1 December. Matched mail stays in the rule’s history in Settings → Connections.",
  );
  assert.strictEqual(
    notice(30),
    "From juniper.example, subject has “invoice”: this mail rule on Accounts reached its limit of 30 runs and is held until Tuesday, 1 December. Matched mail stays in the rule’s history in Settings → Connections.",
  );
});

it.effect(
  "wakes matching mail a minute apart with no ten-minute wait while still batching mail in one poll",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      yield* TestClock.setTime(Date.parse("2026-11-27T12:00:00Z"));
      yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0 WHERE person_id = ${meera}`;
      yield* rules.createFromTap(owners, { ...tap, monthlyCap: 10 });

      const arriveAndClaim = Effect.fn("AvalonMailRulesTest.arriveAndClaim")(function* (
        ids: ReadonlyArray<string>,
      ) {
        const now = yield* Clock.currentTimeMillis;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const matches = yield* matchingRules(orgId, connectionId);
            for (const arrivalId of ids) {
              yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
                from_address, received_at, noticed_at, class, state, sender_check)
                VALUES ('org', ${arrivalId}, 'mail', ${arrivalId}, 'bill@juniper.example',
                  ${now}, ${now}, 'known_biller', 'settled', 'passed')`;
              yield* claimRuleMail(matches[0]!.rule, arrivalId, null, "match", null);
            }
            yield* flushRuleMail(matches, now);
          }),
        );
      });

      yield* arriveAndClaim(["m-1"]);
      yield* TestClock.adjust(MINUTE_MS);
      yield* arriveAndClaim(["m-2"]);

      const afterTwo = yield* sql<{ arrivalId: string; state: string; eventId: string | null }>`
        SELECT arrival_id AS "arrivalId", rule_state AS state, event_id AS "eventId"
        FROM avalon_arrivals WHERE org_id = ${orgId} ORDER BY arrival_id`;
      assert.deepStrictEqual(
        afterTwo.map(({ arrivalId, state }) => [arrivalId, state]),
        [
          ["m-1", "woke"],
          ["m-2", "woke"],
        ],
      );
      assert.isNotNull(afterTwo[0]?.eventId);
      assert.isNotNull(afterTwo[1]?.eventId);
      assert.notStrictEqual(afterTwo[0]?.eventId, afterTwo[1]?.eventId);
      assert.lengthOf(yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId}`, 2);

      // Multiple matching mails in the same poll still batch into one wake.
      yield* TestClock.adjust(MINUTE_MS);
      yield* arriveAndClaim(["m-3", "m-4"]);
      const batched = yield* sql<{ arrivalId: string; state: string; eventId: string | null }>`
        SELECT arrival_id AS "arrivalId", rule_state AS state, event_id AS "eventId"
        FROM avalon_arrivals WHERE org_id = ${orgId} AND arrival_id IN ('m-3', 'm-4')
        ORDER BY arrival_id`;
      assert.deepStrictEqual(
        batched.map(({ arrivalId, state }) => [arrivalId, state]),
        [
          ["m-3", "woke"],
          ["m-4", "batched"],
        ],
      );
      assert.isNotNull(batched[0]?.eventId);
      assert.strictEqual(batched[0]?.eventId, batched[1]?.eventId);
      assert.lengthOf(yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId}`, 3);
    }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "picks the primary wake in a same-poll batch by receipt and message order, not arrival_id",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const now = Date.parse("2026-11-27T12:00:00Z");
      yield* TestClock.setTime(now);
      yield* sql`UPDATE avalon_people SET time_zone = 'UTC', hold_outside_hours = 0 WHERE person_id = ${meera}`;
      yield* rules.createFromTap(owners, { ...tap, monthlyCap: 10 });

      // Force the bad arrival_id hash order: earlier mail (msg-1) has a larger arrival_id ('arr_z')
      // than the later mail (msg-2, 'arr_a') in the same poll (same noticed_at).
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const matches = yield* matchingRules(orgId, connectionId);
          yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
          from_address, received_at, noticed_at, class, state, sender_check)
          VALUES
            ('org', 'arr_z', 'mail', 'msg-1', 'bill@juniper.example', ${now - 10_000}, ${now}, 'known_biller', 'settled', 'passed'),
            ('org', 'arr_a', 'mail', 'msg-2', 'bill@juniper.example', ${now}, ${now}, 'known_biller', 'settled', 'passed')`;
          yield* claimRuleMail(matches[0]!.rule, "arr_z", null, "match", null);
          yield* claimRuleMail(matches[0]!.rule, "arr_a", null, "match", null);
          yield* flushRuleMail(matches, now);
        }),
      );

      const rows = yield* sql<{ messageId: string; state: string; eventId: string | null }>`
      SELECT message_id AS "messageId", rule_state AS state, event_id AS "eventId"
      FROM avalon_arrivals WHERE org_id = ${orgId} ORDER BY noticed_at, message_id`;
      assert.deepStrictEqual(
        rows.map(({ messageId, state }) => [messageId, state]),
        [
          ["msg-1", "woke"],
          ["msg-2", "batched"],
        ],
      );
      assert.isNotNull(rows[0]?.eventId);
      assert.strictEqual(rows[0]?.eventId, rows[1]?.eventId);
    }).pipe(Effect.provide(rulesWithQueue.pipe(Layer.provideMerge(makeMigratedSqliteLayer())))),
);

it.effect(
  "allows an owner's direct-chat turn that read an email to propose a rule card, and refuses other turns with the real reason",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const repo = yield* ChatRepository.AvalonChatRepository;
      const now = Date.parse("2026-11-27T12:00:00Z");
      yield* TestClock.setTime(now);
      const at = iso(now);

      const startTurn = Effect.fn("AvalonMailRulesTest.startTurn")(function* (input: {
        readonly wakeupId: AvalonWakeupId;
        readonly threadId: ThreadId;
        readonly eventId: string;
        readonly tag: "chat.message" | "routine" | "pulse";
        readonly audience: "owner_only" | "shared";
        readonly eventJson: Record<string, unknown>;
      }) {
        yield* sql`UPDATE avalon_wakeups SET status = 'completed'
          WHERE org_id = ${orgId} AND status = 'running'`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, thread_id, model, status,
          started_at, event_ids, audience) VALUES (${orgId}, ${input.wakeupId}, ${agentId},
          ${input.threadId}, 'fixture', 'running', ${now}, ${JSON.stringify([input.eventId])},
          ${input.audience})`;
        yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, dedupe_key,
          received_at, queued_at, state, wakeup_id, json) VALUES (${orgId}, ${input.eventId},
          ${agentId}, ${input.tag}, 'P0', ${input.eventId}, ${now}, ${now}, 'claimed',
          ${input.wakeupId}, ${JSON.stringify(input.eventJson)})`;
        return {
          _tag: "agent" as const,
          turnWakeupId: input.wakeupId,
          orgId,
          agentId,
          ownerPersonId: rhea,
          threadId: input.threadId,
          wakeupId: input.wakeupId,
          startedAt: now,
        };
      });

      const postTyped = Effect.fn("AvalonMailRulesTest.postTyped")(function* (
        targetChat: AvalonChatId,
        messageId: AvalonMessageId,
        personId: AvalonPersonId,
        memberId: string,
      ) {
        yield* repo.insertMessage({
          orgId,
          chatId: targetChat,
          messageId,
          audience: "chat",
          author: { _tag: "human", personId, memberId: AvalonMemberId.make(memberId) },
          kind: "text",
          body: "Make a rule for Juniper bills.",
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: at,
          editedAt: null,
        });
      });

      // 1. Co-owner in direct chat who also read an email this turn gets the Confirm card.
      const ownerMsg = AvalonMessageId.make("msg-owner-mail");
      yield* postTyped(chatId, ownerMsg, meera, "meera-m");
      const ownerWake = AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J01");
      const ownerTurn = yield* startTurn({
        wakeupId: ownerWake,
        threadId: ThreadId.make("lead-thread"),
        eventId: "ev-owner-mail",
        tag: "chat.message",
        audience: "owner_only",
        eventJson: {
          _tag: "chat.message",
          orgId,
          eventId: "ev-owner-mail",
          agentId,
          chatId,
          messageId: ownerMsg,
          receivedAt: at,
          provenance: { _tag: "human", personId: meera },
        },
      });
      yield* markOutside({ orgId, wakeupId: ownerWake }, "mail:th_juniper", [
        { k: "mail", account: "accounts@tidewater.example" },
      ]);
      const proposed = yield* proposeMailRule(ownerTurn, {
        sourceEventId: "ev-owner-mail",
        connectionId,
        match,
        what: "File the bill.",
      });
      const card = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: proposed.widgetId }));
      assert.strictEqual(card.type, "mail_rule");
      assert.strictEqual((yield* decodeCard(card.state)).decision.status, "proposed");
      // The rule is not active until an owner or co-owner taps Confirm on the card.
      assert.isEmpty(yield* sql`SELECT rule_id FROM avalon_mail_rules WHERE org_id = ${orgId}`);

      // 2. A teammate's direct chat turn is refused until they read the mailbox.
      const zoyaChat = AvalonChatId.make("zoya-finance");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
        VALUES (${orgId}, ${zoyaChat}, 'direct', 'zoya:finance', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES (${orgId}, ${zoyaChat}, 'person', 'zoya', 'zoya-m', 'member', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES (${orgId}, ${zoyaChat}, 'agent', 'finance', 'zoya-fin-m', 'member', ${at})`;
      const zoyaMsg = AvalonMessageId.make("msg-zoya");
      yield* postTyped(zoyaChat, zoyaMsg, zoya, "zoya-m");
      const zoyaTurn = yield* startTurn({
        wakeupId: AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J02"),
        threadId: ThreadId.make(`${SHARED_THREAD_PREFIX}finance:zoya`),
        eventId: "ev-zoya",
        tag: "chat.message",
        audience: "shared",
        eventJson: {
          _tag: "chat.message",
          orgId,
          eventId: "ev-zoya",
          agentId,
          chatId: zoyaChat,
          messageId: zoyaMsg,
          receivedAt: at,
          provenance: { _tag: "human", personId: zoya },
        },
      });
      const zoyaRefused = yield* proposeMailRule(zoyaTurn, {
        sourceEventId: "ev-zoya",
        connectionId,
        match,
        what: "File the bill.",
      }).pipe(Effect.flip);
      if (zoyaRefused._tag !== "AvalonChatError") return assert.fail("Expected AvalonChatError.");
      assert.strictEqual(zoyaRefused.reason, "not_allowed");
      assert.strictEqual(
        zoyaRefused.message,
        "The person asking can't read this mailbox, so nothing was proposed. A mail rule goes only on a company mailbox its asker can read.",
      );
      // Handed the mailbox, her own words in her own chat draw the same card, and her tap makes it hers.
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, 'zoya', 'mailbox', ${connectionId}, 'rhea', 1)`;
      const zoyaProposed = yield* proposeMailRule(zoyaTurn, {
        sourceEventId: "ev-zoya",
        connectionId,
        match,
        what: "File the bill.",
      });
      const zoyaCard = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: zoyaProposed.widgetId }),
      );
      assert.strictEqual(zoyaCard.chatId, zoyaChat);
      const chat = yield* ChatService.AvalonChatService;
      const rules = yield* MailRules.AvalonMailRules;
      yield* chat.attachMailRuleTap((input) =>
        mailRuleTap(input).pipe(
          Effect.provideService(MailRules.AvalonMailRules, rules),
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      );
      yield* chat.act(teammates, {
        widgetId: zoyaCard.widgetId,
        revision: zoyaCard.revision,
        actionId: "turn_on",
        clientActionId: "zoya-turn-on",
      });
      const zoyaOn = yield* decodeCard(
        Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: zoyaCard.widgetId })).state,
      );
      if (zoyaOn.decision.status !== "on") return assert.fail("Expected the rule on.");
      assert.deepStrictEqual(
        yield* sql`SELECT said_by AS "saidBy", chat_id AS "chatId" FROM avalon_mail_rules
          WHERE rule_id = ${zoyaOn.decision.ruleId}`,
        [{ saidBy: zoya, chatId: zoyaChat }],
      );
      // Her rule's held-senders card is in her own chat as she reads it, and her tap runs it,
      // even while the lead's thread runs an owner-only turn elsewhere.
      const zoyaRule = zoyaOn.decision.ruleId;
      yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at)
        VALUES (${orgId}, 'lead-thread', ${agentId}, ${at})`;
      const busyMsg = AvalonMessageId.make("msg-owner-busy");
      yield* postTyped(chatId, busyMsg, meera, "meera-m");
      yield* startTurn({
        wakeupId: AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J99"),
        threadId: ThreadId.make("lead-thread"),
        eventId: "ev-owner-busy",
        tag: "chat.message",
        audience: "owner_only",
        eventJson: {
          _tag: "chat.message",
          orgId,
          eventId: "ev-owner-busy",
          agentId,
          chatId,
          messageId: busyMsg,
          receivedAt: at,
          provenance: { _tag: "human", personId: meera },
        },
      });
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
          from_address, noticed_at, class, state, sender_check, rule_id, rule_state, rule_held_at)
        VALUES (${orgId}, 'zoya-held', ${connectionId}, 'zoya-held', 'bill@juniper.example',
          ${now}, 'known_biller', 'settled', 'failed', ${zoyaRule}, 'held_unverified', ${now})`;
      yield* askAboutFailedSenders(
        { orgId, ruleId: zoyaRule, agentId, chatId: zoyaChat },
        "Juniper",
        now,
      ).pipe(Effect.provideService(ChatService.AvalonChatService, chat));
      const page = { chatId: zoyaChat, beforeSeq: 10_000, limit: 50 };
      const heldCard = (yield* chat.history(teammates, page)).widgets.find(
        (one) => one.type === "choice",
      );
      if (heldCard === undefined) return assert.fail("Expected the held-senders card for Zoya.");
      const arjun = [
        { _tag: "person", orgId, personId: AvalonPersonId.make("arjun") },
      ] satisfies ReadonlyArray<PersonIdentity>;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
        VALUES (${orgId}, 'arjun', 'arjun', 'Arjun', ${at}, 'member')`;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, 'arjun', 'mailbox', ${connectionId}, 'rhea', 1)`;
      const heldTap = {
        widgetId: heldCard.widgetId,
        revision: heldCard.revision,
        actionId: "choose",
        value: "option-1",
      };
      assert.strictEqual(
        (yield* chat.history(arjun, page).pipe(Effect.flip))._tag,
        "AvalonChatError",
      );
      assert.strictEqual(
        (yield* chat.act(arjun, { ...heldTap, clientActionId: "arjun-run" }).pipe(Effect.flip))
          ._tag,
        "AvalonChatError",
      );
      yield* chat.attachChoiceAnswers((input) =>
        input.plan?.kind === "rule_held_run" || input.plan?.kind === "rule_held_keep"
          ? runRuleHeld(input, input.plan).pipe(Effect.provideService(SqlClient.SqlClient, sql))
          : Effect.undefined,
      );
      yield* chat.act(teammates, { ...heldTap, clientActionId: "zoya-run" });
      assert.deepStrictEqual(
        yield* sql`SELECT rule_state AS state FROM avalon_arrivals WHERE arrival_id = 'zoya-held'`,
        [{ state: "batched" }],
      );

      // 3. Owner in a group chat is refused with the direct-chat reason.
      const groupChat = AvalonChatId.make("ops-group");
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, team_id, last_seq, created_at)
        VALUES (${orgId}, ${groupChat}, 'team_group', 'team-ops', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, person_id, member_id,
        role, joined_at) VALUES (${orgId}, ${groupChat}, 'person', 'meera', 'grp-meera', 'member', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, principal_kind, agent_id, member_id,
        role, joined_at) VALUES (${orgId}, ${groupChat}, 'agent', 'finance', 'grp-fin', 'member', ${at})`;
      const groupMsg = AvalonMessageId.make("msg-group");
      yield* postTyped(groupChat, groupMsg, meera, "grp-meera");
      const groupTurn = yield* startTurn({
        wakeupId: AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J03"),
        threadId: ThreadId.make(`${SHARED_THREAD_PREFIX}finance:group`),
        eventId: "ev-group",
        tag: "chat.message",
        audience: "shared",
        eventJson: {
          _tag: "chat.message",
          orgId,
          eventId: "ev-group",
          agentId,
          chatId: groupChat,
          messageId: groupMsg,
          receivedAt: at,
          provenance: { _tag: "human", personId: meera },
        },
      });
      const groupRefused = yield* proposeMailRule(groupTurn, {
        sourceEventId: "ev-group",
        connectionId,
        match,
        what: "File the bill.",
      }).pipe(Effect.flip);
      if (groupRefused._tag !== "AvalonChatError") return assert.fail("Expected AvalonChatError.");
      assert.strictEqual(groupRefused.reason, "not_allowed");
      assert.strictEqual(
        groupRefused.message,
        "Mail rules can only be proposed in a direct chat with this lead, so nothing was proposed.",
      );

      // 4. Turns nobody typed (scheduled routine and mail-woken pulse) are refused with the typed-turn reason.
      for (const [label, tag, wakeupId, eventId] of [
        ["scheduled", "routine", AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J04"), "ev-routine"],
        ["mail-woken", "pulse", AvalonWakeupId.make("01KA4Y3GD3FC3FR2A9G7K80J05"), "ev-pulse"],
      ] as const) {
        const autoTurn = yield* startTurn({
          wakeupId,
          threadId: ThreadId.make("lead-thread"),
          eventId,
          tag,
          audience: "owner_only",
          eventJson: {
            _tag: tag,
            orgId,
            eventId,
            agentId,
            receivedAt: at,
            provenance: { _tag: "system" },
          },
        });
        const autoRefused = yield* proposeMailRule(autoTurn, {
          sourceEventId: eventId,
          connectionId,
          match,
          what: "File the bill.",
        }).pipe(Effect.flip);
        if (autoRefused._tag !== "AvalonChatError") return assert.fail("Expected AvalonChatError.");
        assert.strictEqual(autoRefused.reason, "not_allowed", label);
        assert.strictEqual(
          autoRefused.message,
          "A mail rule can only be proposed from a message typed in this turn, so nothing was proposed.",
          label,
        );
      }
    }).pipe(
      Effect.provide(
        ChatService.layer.pipe(
          Layer.provideMerge(rulesWithQueue),
          Layer.provideMerge(makeMigratedSqliteLayer()),
        ),
      ),
    ),
);

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));

// A rule is made or turned on only by the person's tap: no SQL an agent tool reaches may do either.
const makesRule = /\bINSERT\s+(?:OR\s+\w+\s+)?INTO\s+avalon_mail_rules\b/i;
const turnsRuleOn =
  /\bUPDATE\s+avalon_mail_rules\s+SET\b(?:(?!\bWHERE\b)[\s\S])*?\bstate\s*=\s*(?!\s|'paused'|'removed')/i;

it("keeps mail-rule writes out of the MCP import graph", () => {
  const seen = new Set<string>();
  const graph = (file: string, via: ReadonlyArray<string> = []): void => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.notStrictEqual(
      file,
      NodePath.resolve(here, "AvalonMailRules.ts"),
      [...via, file].join(" → "),
    );
    const source = NodeFS.readFileSync(file, "utf8");
    assert.notMatch(source, makesRule, [...via, file].join(" → "));
    assert.notMatch(source, turnsRuleOn, [...via, file].join(" → "));
    const imports =
      /^(?:import|export)\s+(?!type\b)(?:[^;"']*?\sfrom\s+)?["'](\.[^"']+\.tsx?)["']|\bimport\(\s*["'](\.[^"']+\.tsx?)["']\s*\)/gm;
    for (const [, declaration, dynamic] of source.matchAll(imports)) {
      const specifier = declaration ?? dynamic;
      if (specifier !== undefined)
        graph(NodePath.resolve(NodePath.dirname(file), specifier), [...via, file]);
    }
  };
  const source = (name: string) =>
    name.endsWith(".ts") && !/\.(?:test|testkit|integration)\./.test(name);
  for (const folder of ["../lead/mcp", "../mcp", "../../mcp"]) {
    const root = NodePath.resolve(here, folder);
    for (const name of NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (source(name)) graph(NodePath.resolve(root, name));
    }
  }
  // Every agent tool, wherever it is declared: the coding-agent key's own tools are one.
  const server = NodePath.resolve(here, "../..");
  for (const name of NodeFS.readdirSync(server, { recursive: true, encoding: "utf8" })) {
    const file = NodePath.resolve(server, name);
    if (
      source(name) &&
      /McpToolAccess\.toLayer\(|Toolkit\.make\(/.test(NodeFS.readFileSync(file, "utf8"))
    )
      graph(file);
  }
});

it.effect(
  "refuses known_biller on create/update while keeping stored rules decodable, inactive and editable",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const retiredMatch = {
        from: [],
        subjectHas: [],
        withFile: null,
        classes: ["known_biller"] as const,
      };

      const createErr = yield* rules
        .createFromTap(owners, { ...tap, match: retiredMatch })
        .pipe(Effect.flip);
      assert.strictEqual(createErr.reason, "invalid_state");
      assert.include(createErr.message, "previous bill senders");

      const active = yield* rules.createFromTap(owners, {
        ...tap,
        match: { ...match, classes: ["client"] },
      });
      const updateErr = yield* rules
        .update(owners, {
          orgId,
          ruleId: active.ruleId,
          match: { ...match, classes: ["known_biller", "client"] },
          what: active.what,
        })
        .pipe(Effect.flip);
      assert.strictEqual(updateErr.reason, "invalid_state");
      assert.include(updateErr.message, "previous bill senders");

      const storedJson = JSON.stringify(retiredMatch);
      const storedWhat = "File bills from known billers.";
      const storedHash = mailRuleContentHash(storedJson, storedWhat);
      yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
        agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap, created_at, updated_at)
        VALUES (${orgId}, 'rule_legacy_biller', ${connectionId}, ${storedJson}, ${storedWhat},
          ${agentId}, ${chatId}, ${meera}, 'legacy-tap', ${storedHash}, 'on', 30, 1, 1)`;

      const listed = yield* rules.list(owners, { orgId, connectionId });
      const legacy = listed.rules.find((one) => one.ruleId === "rule_legacy_biller");
      assert.isDefined(legacy);
      assert.isFalse(legacy!.wordingChanged);
      assert.deepStrictEqual(legacy!.match, retiredMatch);

      assert.deepStrictEqual([...(yield* activeRuleIds(orgId, connectionId))], [active.ruleId]);
      assert.deepStrictEqual(
        (yield* matchingRules(orgId, connectionId)).map(({ rule }) => rule.ruleId),
        [active.ruleId],
      );

      const runErr = yield* rules
        .runNow(owners, { orgId, ruleId: "rule_legacy_biller" })
        .pipe(Effect.flip);
      assert.strictEqual(runErr.reason, "invalid_state");
      assert.include(runErr.message, "can't run");

      const fixed = yield* rules.update(owners, {
        orgId,
        ruleId: "rule_legacy_biller",
        match: {
          from: [{ domain: "juniper.example" }],
          subjectHas: [],
          withFile: null,
          classes: null,
        },
        what: storedWhat,
      });
      assert.deepStrictEqual(fixed.match?.classes, null);
      assert.isTrue((yield* activeRuleIds(orgId, connectionId)).has("rule_legacy_biller"));
    }).pipe(Effect.provide(fixture)),
);

it.effect(
  "a rule whose only condition is retired stays held when saved with no filter, and runs only its own mail once given one",
  () =>
    Effect.gen(function* () {
      const sql = yield* seed();
      const rules = yield* MailRules.AvalonMailRules;
      const what = "File bills from known billers.";
      const legacy = (ruleId: string, stored: object) => {
        const json = JSON.stringify(stored);
        return sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
          agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap, created_at, updated_at)
          VALUES (${orgId}, ${ruleId}, ${connectionId}, ${json}, ${what}, ${agentId}, ${chatId},
            ${meera}, ${`tap-${ruleId}`}, ${mailRuleContentHash(json, what)}, 'on', 30, 1, 1)`;
      };
      const retiredOnly = {
        from: [],
        subjectHas: [],
        withFile: null,
        classes: ["known_biller"] as const,
      };
      yield* legacy("rule_retired", retiredOnly);
      yield* legacy("rule_mixed", { ...retiredOnly, from: [{ domain: "juniper.example" }] });
      const active = () => activeRuleIds(orgId, connectionId);
      const mail = (fromAddress: string, subject: string) => ({
        class: "client",
        connectionId,
        fromAddress,
        hasFile: false,
        senderCheck: "passed" as const,
        subject,
      });
      const lunch = mail("hello@elsewhere.example", "Team lunch");
      const bill = mail("bill@juniper.example", "Juniper invoice");
      const runs = (ruleId: string) =>
        Effect.map(rules.list(owners, { orgId, connectionId }), ({ rules }) => {
          const rule = rules.find((one) => one.ruleId === ruleId)!;
          return [lunch, bill].map((one) => matchMailRule({ ...rule.match!, connectionId }, one));
        });
      assert.deepStrictEqual([...(yield* active())], []);
      // Its held run reaches released phones as a reason they decode, with the precise one beside it.
      yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
        from_address, noticed_at, class, state, sender_check)
        VALUES (${orgId}, 'held-bill', ${connectionId}, 'held-bill', 'bill@juniper.example', 1,
          'automated_file', 'settled', 'passed')`;
      yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state,
        manual, outcome, hold_reason, settled_at)
        VALUES (${orgId}, 'held-wake', 'held-bill', 'rule_retired', 'woke', 0, 'held',
          'condition_retired', 1)`;
      const [heldRun] = (yield* rules.history(owners, { orgId, ruleId: "rule_retired" })).entries;
      assert.include(heldRun, { holdReason: "wording_changed", conditionRetired: true });

      // Edit → Save unchanged: the form leaves the retired condition out and names nothing else.
      const empty = { from: [], subjectHas: [], withFile: null, classes: null };
      const refused = yield* rules
        .update(owners, { orgId, ruleId: "rule_retired", match: empty, what })
        .pipe(Effect.flip);
      assert.strictEqual(refused.reason, "invalid_state");
      assert.include(refused.message, "isn't supported anymore");
      assert.deepStrictEqual([...(yield* active())], []);
      const kept = (yield* rules.list(owners, { orgId, connectionId })).rules;
      assert.deepStrictEqual(kept.find((one) => one.ruleId === "rule_retired")?.match, retiredOnly);

      const juniper = { ...empty, from: [{ domain: "juniper.example" }] };
      yield* rules.update(owners, { orgId, ruleId: "rule_retired", match: juniper, what });
      assert.deepStrictEqual(yield* runs("rule_retired"), ["no_match", "match"]);
      // With a condition still valid beside the retired one, saving keeps that one as today.
      yield* rules.update(owners, { orgId, ruleId: "rule_mixed", match: juniper, what });
      assert.deepStrictEqual(yield* runs("rule_mixed"), ["no_match", "match"]);
      assert.sameMembers([...(yield* active())], ["rule_retired", "rule_mixed"]);

      // Any mail stays a rule someone can choose: its card reads "Any mail to this mailbox".
      const anyMail = yield* rules.createFromTap(owners, { ...tap, match: empty });
      assert.deepStrictEqual(yield* runs(anyMail.ruleId), ["match", "match"]);
    }).pipe(Effect.provide(fixture)),
);
