import { assert, it } from "@effect/vitest";
import { KIN_WHY_HEALTH_LATER_KINDS, KinOrgId, KinWhyId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { senderCheck } from "../connections/MailText.ts";
import { kinMigrations } from "../persistence/KinMigrations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as KinWhy from "./KinWhy.ts";
import { whyHealthState } from "./healthState.ts";

const database = makeMigratedSqliteLayer();
const orgId = KinOrgId.make("company");
const now = Date.parse("2026-11-20T09:00:00.000Z");

it.effect(
  "reports current host failures and the next rolling release without reading raw details",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Test company', '2026-11-07T00:00:00.000Z'),
      ('other', 'Other company', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
      VALUES ('pat', ${orgId}, 'pat', 'Pat', '2026-11-07T00:00:00.000Z', 'member', 'Asia/Kolkata'),
      ('cam', ${orgId}, 'cam', 'Cam', '2026-11-07T00:00:00.000Z', 'owner', 'UTC')`;
      yield* sql`INSERT INTO kin_scheduled_admissions (org_id, fire_id, person_id, day)
      VALUES (${orgId}, 'admitted', 'pat', '2026-11-20'),
      (${orgId}, 'previous-day', 'pat', '2026-11-19'),
      ('other', 'other-company', 'pat', '2026-11-20')`;
      yield* sql`INSERT INTO kin_troubles (trouble_id, org_id, cause, opened_at, detail)
      VALUES ('space-one', ${orgId}, 'space', ${now - 1000}, 'Private invented trouble details'),
      ('elsewhere', 'other', 'space', ${now}, 'Not our trouble')`;
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, kind, url_host, auth,
        reach, state, created_at, updated_at, person_id)
      VALUES (${orgId}, 'mail', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed', 'active', 1, 1, NULL)`;
      yield* sql`INSERT INTO kin_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
      VALUES (${orgId}, 'finance', 'Finance', 'lead', 'cam', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chats (org_id, chat_id, kind, direct_key, last_seq, created_at)
      VALUES (${orgId}, 'cam-finance', 'direct', 'cam:finance', 0, '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_mail_rules (org_id, rule_id, connection_id, match_json, what, agent_id,
        chat_id, said_by, source_event, content_sha256, state, monthly_cap, month, fired, created_at, updated_at)
      VALUES (${orgId}, 'rule_active', 'mail', '{"from":[],"subjectHas":[],"withFile":null,"classes":["client"]}',
        'File it.', 'finance', 'cam-finance', 'cam', 'tap-1', 'hash-1', 'on', 30, '2026-11', 2, 1, 1),
      (${orgId}, 'rule_retired', 'mail', '{"from":[],"subjectHas":[],"withFile":null,"classes":["known_biller"]}',
        'File bills.', 'finance', 'cam-finance', 'cam', 'tap-2', 'hash-2', 'on', 30, '2026-11', 0, 1, 1)`;
      const probe = whyHealthState(sql);
      probe.memory = new Set([orgId]);
      probe.guard = "unavailable";
      probe.handlerErrors.set(orgId, 3);
      const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
      const { entries } = yield* diagnostics.health({ orgId });
      const scheduled = entries.filter((one) => one.kind === "scheduled_runs");
      assert.lengthOf(scheduled, 2);
      const [owner, member] = scheduled;
      assert.include(owner, { id: KinWhyId.make("cam"), used: 0, limit: 60 });
      assert.include(member, { id: KinWhyId.make("pat"), used: 1, limit: 20 });
      assert.strictEqual(
        member?.resetsAt ? DateTime.formatIso(member.resetsAt) : null,
        "2026-11-20T18:30:00.000Z",
      );
      assert.include(
        entries.find((one) => one.kind === "host_trouble"),
        { code: "space", id: KinWhyId.make("space-one") },
      );
      assert.deepStrictEqual(
        entries.filter((one) => one.kind === "mail_rule_allowance").map((one) => one.id),
        [KinWhyId.make("rule_active")],
      );
      assert.include(
        entries.find((one) => one.kind === "migration"),
        { used: Math.max(...kinMigrations.map(([id]) => id)), code: "migration_applied" },
      );
      assert.include(
        entries.find((one) => one.kind === "github_guard"),
        { code: "guard_unavailable" },
      );
      assert.include(
        entries.find((one) => one.kind === "memory_repository"),
        { code: "memory_configured" },
      );
      assert.include(
        entries.find((one) => one.kind === "background_errors"),
        { used: 3 },
      );
      assert.notInclude(JSON.stringify(entries), "Private invented trouble details");
      assert.isFalse(entries.some((one) => one.id === "elsewhere"));
      // While the host switches limits off, each allowance shows its count and no limit.
      const off = yield* diagnostics.health({ orgId }).pipe(withWorkLimitsForTest(false));
      for (const one of off.entries.filter((entry) => entry.kind === "scheduled_runs"))
        assert.include(one, { code: "allowance", limit: null });
      assert.include(
        off.entries.find((one) => one.kind === "scheduled_runs" && one.id === "pat"),
        { used: 1 },
      );
    }).pipe(withWorkLimitsForTest(true), Effect.provide(database)),
);

it.effect(
  "reports failing pulse ticks with count and first-failure time, and clears when healthy",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Test company', '2026-11-07T00:00:00.000Z'),
        ('other', 'Other company', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
        VALUES ('cam', ${orgId}, 'cam', 'Cam', '2026-11-07T00:00:00.000Z', 'owner', 'UTC')`;

      const probe = whyHealthState(sql);
      const since = now - 60_000;
      probe.pulseErrors.set(orgId, { count: 2, since });
      probe.pulseErrors.set(KinOrgId.make("other"), { count: 9, since: now });

      const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
      const failing = (yield* diagnostics.health({ orgId })).entries.find(
        (one) => one.kind === "background_errors" && one.id === "pulse",
      );
      assert.include(failing, {
        kind: "background_errors",
        id: KinWhyId.make("pulse"),
        code: "background_error_count",
        used: 2,
      });
      assert.strictEqual(
        failing?.at ? DateTime.formatIso(failing.at) : null,
        "2026-11-20T08:59:00.000Z",
      );

      probe.pulseErrors.delete(orgId);
      const cleared = (yield* diagnostics.health({ orgId })).entries.find(
        (one) => one.kind === "background_errors" && one.id === "pulse",
      );
      assert.isUndefined(cleared);
    }).pipe(Effect.provide(database)),
);

it.effect(
  "reports a mailbox whose sender-check stamps are unreadable, omits it for older clients, and clears once readable stamps return",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Test company', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
        VALUES ('cam', ${orgId}, 'cam', 'Cam', '2026-11-07T00:00:00.000Z', 'owner', 'UTC')`;
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
        reach, state, created_at, updated_at, person_id)
        VALUES (${orgId}, 'outlook-1', 'microsoft', 'Outlook', 'accounts@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL),
        (${orgId}, 'personal-1', 'microsoft', 'Personal', 'cam@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, 'cam')`;

      const addArrival = (
        connectionId: string,
        id: string,
        noticedAt: number,
        verdict: "passed" | "failed" | "not checked",
        reason: string | null,
      ) =>
        sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, ${id}, ${connectionId}, ${`m-${id}`}, ${noticedAt}, 'other', 'settled', ${verdict}, ${reason})`;

      // An unrecognised Microsoft stamp prefix (the 17-day fault shape) parses as unknown_stamp.
      const drifted = senderCheck(
        {
          receiver: "microsoft",
          results: [
            "mx.microsoft.com 2; spf=pass smtp.mailfrom=bank.example; dmarc=pass header.from=bank.example; compauth=pass reason=100",
          ],
        },
        "bank.example",
      );
      assert.deepStrictEqual(drifted, { verdict: "not checked", reason: "unknown_stamp" });

      // 9 unreadable mails stay below the 10-mail threshold; personal mailbox never appears in developer health.
      for (let i = 0; i < 9; i++)
        yield* addArrival(
          "outlook-1",
          `u-${i}`,
          now - (25 - i) * 60_000,
          drifted.verdict,
          drifted.reason,
        );
      for (let i = 0; i < 12; i++)
        yield* addArrival(
          "personal-1",
          `p-${i}`,
          now - (25 - i) * 60_000,
          drifted.verdict,
          drifted.reason,
        );

      const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
      const acceptKinds = KIN_WHY_HEALTH_LATER_KINDS;
      assert.isUndefined(
        (yield* diagnostics.health({ orgId, acceptKinds })).entries.find(
          (one) => one.kind === "mail_sender_checks",
        ),
      );

      // The 10th unreadable mail raises one health entry for new clients, and stays hidden from older phones.
      yield* addArrival("outlook-1", "u-9", now - 15 * 60_000, drifted.verdict, drifted.reason);
      assert.isUndefined(
        (yield* diagnostics.health({ orgId })).entries.find(
          (one) => one.kind === "mail_sender_checks",
        ),
      );
      const active = (yield* diagnostics.health({ orgId, acceptKinds })).entries.find(
        (one) => one.kind === "mail_sender_checks" && one.id === "outlook-1",
      );
      assert.include(active, {
        kind: "mail_sender_checks",
        id: KinWhyId.make("outlook-1"),
        code: "mail_sender_checks_unreadable",
        mailbox: "accounts@ambermill.example (Outlook)",
        used: 10,
        limit: null,
        total: 10,
      });

      // Three readable mails clear the entry, and a following failed spam mail keeps it clear.
      for (let i = 0; i < 3; i++)
        yield* addArrival("outlook-1", `ok-${i}`, now - (10 - i) * 60_000, "passed", null);
      assert.isUndefined(
        (yield* diagnostics.health({ orgId, acceptKinds })).entries.find(
          (one) => one.kind === "mail_sender_checks",
        ),
      );
      yield* addArrival("outlook-1", "spam-1", now - 5 * 60_000, "failed", null);
      yield* addArrival(
        "outlook-1",
        "nodmarc-1",
        now - 4 * 60_000,
        "not checked",
        "no_dmarc_for_domain",
      );
      assert.isUndefined(
        (yield* diagnostics.health({ orgId, acceptKinds })).entries.find(
          (one) => one.kind === "mail_sender_checks",
        ),
      );
    }).pipe(Effect.provide(database)),
);

it.effect(
  "ignores pre-migration NULL reasons and readable no_dmarc_for_domain or no_compauth mails in sender-check health",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Test company', '2026-11-07T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access, time_zone)
        VALUES ('cam', ${orgId}, 'cam', 'Cam', '2026-11-07T00:00:00.000Z', 'owner', 'UTC')`;
      yield* sql`INSERT INTO kin_connections (org_id, connection_id, preset, label, account_label, kind, url_host, auth,
        reach, state, created_at, updated_at, person_id)
        VALUES (${orgId}, 'mb-legacy', 'microsoft', 'Outlook', 'legacy@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL),
        (${orgId}, 'mb-nodmarc', 'google', 'Gmail', 'small@ambermill.example', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed', 'active', 1, 1, NULL),
        (${orgId}, 'mb-internal', 'microsoft', 'Outlook', 'internal@ambermill.example', 'builtin', 'graph.microsoft.com', 'oauth', 'closed', 'active', 1, 1, NULL)`;

      for (let i = 0; i < 15; i++) {
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, ${`legacy-${i}`}, 'mb-legacy', ${`ml-${i}`}, ${now - (20 - i) * 60_000}, 'other', 'settled', 'not checked', NULL)`;
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, ${`nodmarc-${i}`}, 'mb-nodmarc', ${`mn-${i}`}, ${now - (20 - i) * 60_000}, 'other', 'settled', 'not checked', 'no_dmarc_for_domain')`;
        yield* sql`INSERT INTO kin_arrivals (org_id, arrival_id, connection_id, message_id, noticed_at, class, state, sender_check, sender_check_reason)
          VALUES (${orgId}, ${`comp-${i}`}, 'mb-internal', ${`mc-${i}`}, ${now - (20 - i) * 60_000}, 'other', 'settled', 'not checked', 'no_compauth')`;
      }

      const diagnostics = yield* KinWhy.KinWhy.pipe(Effect.provide(KinWhy.layer));
      const found = (yield* diagnostics.health({
        orgId,
        acceptKinds: KIN_WHY_HEALTH_LATER_KINDS,
      })).entries.filter((one) => one.kind === "mail_sender_checks");
      assert.isEmpty(found);
    }).pipe(Effect.provide(database)),
);
