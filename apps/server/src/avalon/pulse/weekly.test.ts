import { assert, it } from "@effect/vitest";
import type { MemoryItemHead } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { newCompanyProfileJson } from "../work/companyProfile.ts";
import { weeklyFigures } from "./weekly.ts";
import {
  coOwnerChat,
  measureLayer,
  memberChat,
  mondayMorning,
  orgId,
  ownerChat,
  promise,
  seedCompany,
  seedMeasuredWeek,
} from "./weekMeasure.testkit.ts";

it.effect("shows the measure to owners and co-owners only, and only for a nonempty week", () =>
  Effect.gen(function* () {
    yield* seedCompany;
    const figures = (chatId: typeof ownerChat) =>
      weeklyFigures({ orgId, chatId, now: mondayMorning });
    assert.notInclude(yield* figures(ownerChat), "How Avalon Flow did:");
    yield* seedMeasuredWeek;
    const expected = [
      "How Avalon Flow did:",
      "- Unasked: 5 turns with a message, 4 with something ready to act on.",
      "- Of those: 1 acted on as shown, 1 changed first, 1 dismissed, 1 unanswered.",
      "- Asked: 2 turns, 1 followed by a same-day message after a card was dismissed or changed.",
      "- Things Avalon Flow said it would do: 3 came due, 1 on time, 1 late, 1 missed.",
    ].join("\n");
    assert.include(yield* figures(ownerChat), expected);
    assert.include(yield* figures(coOwnerChat), expected);
    assert.notInclude(yield* figures(memberChat), "How Avalon Flow did:");
  }).pipe(Effect.provide(measureLayer)),
);

it.effect(
  "measures the same past seven local days the weekly heading announces (Kuwait Sunday)",
  () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const sql = yield* SqlClient.SqlClient;
      const baseProfile = yield* newCompanyProfileJson;
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'Asia/Kuwait' WHERE org_id = ${orgId}`;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at, updated_by_kind, updated_by_id)
      VALUES (${orgId}, json_set(${baseProfile}, '$.country', 'KW'), 1, 0, 'person', 'rhea')
      ON CONFLICT (org_id) DO UPDATE SET profile_json = excluded.profile_json`;
      const wedAt = Date.parse("2026-12-29T22:02:00Z"); // 2026-12-30 01:02 Asia/Kuwait
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at, status, event_ids)
      VALUES ('wk-kw', ${orgId}, 'chief', 'test', ${wedAt}, ${wedAt + 1000}, 'completed', '["ev-kw"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id, not_before, budget_deferred)
      VALUES ('ev-kw', ${orgId}, 'chief', 'chat.message', 'P0',
        ${JSON.stringify({ _tag: "chat.message", orgId, agentId: "chief", chatId: ownerChat, messageId: "m-kw", provenance: { _tag: "human", personId: "rhea" } })},
        ${wedAt}, ${wedAt}, 'done', 'wk-kw', ${wedAt}, 0)`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
        author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES ('m-kw', ${orgId}, ${ownerChat}, 50, 'human', 'rhea', 'rhea', 'owner', 'text', 'Check this', '[]',
        'posted', '2026-12-29T22:01:59.000Z')`;
      const sunKw = Date.parse("2027-01-03T06:00:00Z"); // 2027-01-03 09:00 Asia/Kuwait
      const text = yield* weeklyFigures({ orgId, chatId: ownerChat, now: sunKw });
      assert.include(text, "2026-12-27 to 2027-01-02");
      assert.include(text, "Asked: 1 turn");
    }).pipe(Effect.provide(measureLayer)),
);

it.effect("names to owners the promises no reminder will bring up, and only those", () =>
  Effect.gen(function* () {
    yield* seedCompany;
    const sql = yield* SqlClient.SqlClient;
    const many = Array.from({ length: 8 }, (_, index) => promise(`extra ${index}`, null));
    const figures = (chatId: typeof ownerChat, promises: ReadonlyArray<MemoryItemHead>) =>
      weeklyFigures({ orgId, chatId, now: mondayMorning, promises });
    const promises = [
      promise("the menu", null),
      promise("the lease", "2026-10-30"),
      promise("the chairs", "2026-10-29", "dev"),
      promise("the photos", "2026-11-20"),
    ];
    yield* sql`INSERT INTO avalon_ping_items (org_id, person, item_id, request_json, first_day,
        first_seq, stopped_at)
      VALUES (${orgId}, 'dev', 'the chairs', '{}', '2026-10-30', 0, NULL)`;
    const said = [
      "Promises nobody is being reminded of:",
      "- Send the lease (nadia), was due Fri, 30 Oct.",
      "- Send the menu (nadia), no date.",
    ].join("\n");
    assert.include(yield* figures(ownerChat, promises), said);
    assert.notInclude(yield* figures(ownerChat, promises), "chairs");
    assert.notInclude(yield* figures(ownerChat, promises), "photos");
    assert.notInclude(yield* figures(memberChat, promises), "Promises");
    // A chase that ended with the promise still open no longer brings it up.
    yield* sql`UPDATE avalon_ping_items SET stopped_at = 1`;
    assert.include(
      yield* figures(ownerChat, promises),
      "- Send the chairs (Dev), was due Thu, 29 Oct.\n- Send the lease",
    );
    assert.include(yield* figures(ownerChat, [...promises, ...many]), "- and 3 more");
    // An agent's own note is never put down to its id.
    const noted = { ...promise("the van", null, "chief"), trust: "agent" as const };
    assert.include(yield* figures(ownerChat, [noted]), "- Send the van, no date.");
  }).pipe(Effect.provide(measureLayer)),
);
