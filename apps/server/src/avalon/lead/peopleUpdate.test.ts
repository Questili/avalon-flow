import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import type { ProfilePlan } from "../widgets/cardPlans.ts";
import { markOutside, outsideToolAllowed } from "./OutsideContent.ts";
import { setAway } from "./awaySet.ts";
import { runProfileCard, updatePeople } from "./peopleUpdate.ts";

const orgId = AvalonOrgId.make("fixture-org");
const agentId = AvalonAgentId.make("lead-a");
const at = "2026-11-08T00:00:00.000Z";
const layer = Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer());

/** The asker's own message in the group wakes the lead; `none` is a routine. */
const setup = Effect.fn(function* (asker: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Fixture', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at) VALUES
    ('owner', ${orgId}, 'owner', 'Ravi', 'owner', ${at}),
    ('co', ${orgId}, 'co', 'Meera', 'co_owner', ${at}),
    ('mate', ${orgId}, 'mate', 'Arjun', 'member', ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
    VALUES ('group', ${orgId}, 'team_group', 0, ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Ada', 'lead', 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Ada', 'L1', 0, 'lead-a-thread', '{}', '[]', 'group')`;
  for (const [seq, person] of ["owner", "co", "mate", "none"].entries()) {
    if (person === asker) {
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, run_id, model, started_at, status, event_ids, audience)
        VALUES (${`wake-${person}`}, ${orgId}, ${agentId}, 'lead-a-thread', ${`run-${person}`}, 'fixture', 0,
          'running', ${JSON.stringify([`event-${person}`])}, 'shared')`;
      const event =
        person === "none"
          ? { _tag: "routine", routine: "morning_brief", provenance: { _tag: "system" } }
          : {
              _tag: "chat.message",
              chatId: "group",
              messageId: `message-${person}`,
              provenance: { _tag: "human", personId: person, memberId: `member-${person}` },
            };
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${`event-${person}`}, ${orgId}, ${agentId}, ${event._tag}, 'P0',
          ${JSON.stringify({ ...event, orgId, agentId, eventId: `event-${person}`, receivedAt: at, dedupeKey: null })},
          0, 0, 'claimed', ${`wake-${person}`})`;
    }
    if (person === "none") continue;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${`member-${person}`}, ${orgId}, 'group', 'person', ${person}, ${person === "owner" ? "owner" : "member"}, ${at})`;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
        author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES (${`message-${person}`}, ${orgId}, 'group', ${seq + 1}, 'human', ${person},
        ${`member-${person}`}, 'member', 'text', 'Invented', '[]', 'posted', ${at})`;
  }
});

const turn = (asker: string) => ({
  _tag: "agent" as const,
  orgId,
  agentId,
  ownerPersonId: AvalonPersonId.make("owner"),
  threadId: ThreadId.make("lead-a-thread"),
  wakeupId: `wake-${asker}`,
  startedAt: 0,
});

describe("people_update", () => {
  it.effect.each([
    ["mate", "me", "saved"],
    ["mate", "Ravi", "A teammate changes only their own profile."],
    ["mate", "Meera", "A teammate changes only their own profile."],
    ["co", "Arjun", "saved"],
    ["co", "owner", "saved"],
    ["owner", "Meera", "saved"],
    ["none", "me", "Avalon Flow can't tell which one person asked"],
  ] as const)("%s sets %s's time zone: %s", ([asker, person, outcome]) =>
    Effect.gen(function* () {
      yield* setup(asker);
      const sql = yield* SqlClient.SqlClient;
      const exit = yield* Effect.exit(
        updatePeople(turn(asker), { person, timeZone: "Asia/Kolkata" }),
      );
      const zones = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM avalon_people
        WHERE time_zone IS NOT NULL`;
      if (outcome === "saved") {
        assert.isTrue(Exit.isSuccess(exit));
        assert.strictEqual(zones.length, 1);
      } else {
        assert.isTrue(Exit.isFailure(exit));
        assert.include(JSON.stringify(exit), outcome);
        assert.strictEqual(zones.length, 0);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "after outside text, profile edits and away dates wait on a card instead of saving or refusing",
    () =>
      Effect.gen(function* () {
        yield* setup("owner");
        const sql = yield* SqlClient.SqlClient;
        const t = turn("owner");
        yield* markOutside(t, "mail");
        assert.isTrue(
          yield* outsideToolAllowed(t, "people_update", {
            person: "me",
            timeZone: "Asia/Kolkata",
          }),
        );
        // Without AvalonChatService provided, holding a card cannot silently write the profile.
        const profileExit = yield* Effect.exit(
          updatePeople(t, { person: "me", timeZone: "Asia/Kolkata" }),
        );
        assert.isTrue(Exit.isFailure(profileExit));
        const [ownerRow] = yield* sql<{ zone: string | null; away: string | null }>`
          SELECT time_zone AS zone, away_until AS away FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = 'owner'`;
        assert.isNull(ownerRow!.zone);
        // Direct chat turn for away_set after outside text also holds instead of writing directly.
        yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = 'owner:lead-a'
          WHERE org_id = ${orgId} AND chat_id = 'group'`;
        yield* sql`UPDATE avalon_chat_members SET left_at = ${at}
          WHERE org_id = ${orgId} AND chat_id = 'group' AND person_id <> 'owner'`;
        const awayExit = yield* Effect.exit(setAway(t, { until: "2026-12-20" }));
        assert.isTrue(Exit.isFailure(awayExit));
        const [afterAway] = yield* sql<{ away: string | null }>`
          SELECT away_until AS away FROM avalon_people WHERE org_id = ${orgId} AND person_id = 'owner'`;
        assert.isNull(afterAway!.away);
        // Tapping Apply works only for the person the profile belongs to, and saves both fields.
        const tap = (personId: string) =>
          ({
            orgId,
            personId: AvalonPersonId.make(personId),
            via: "tap" as const,
            widget: { widgetId: AvalonWidgetId.make("card-1") },
          }) as unknown as ActionTap;
        const awayPlan: ProfilePlan = {
          kind: "profile_apply",
          personId: AvalonPersonId.make("owner"),
          name: "Ravi",
          slot: "away",
          baseUpdatedAt: null,
          baseAway: null,
          baseAwayFrom: null,
          patch: { awayFrom: "2026-12-20" as never, awayUntil: "2026-12-21" as never },
          summary: "away date",
        };
        const profilePlan: ProfilePlan = {
          kind: "profile_apply",
          personId: AvalonPersonId.make("owner"),
          name: "Ravi",
          slot: "profile",
          baseUpdatedAt: null,
          patch: { timeZone: "Asia/Kolkata" },
          summary: "time zone",
        };
        const wrongPerson = yield* Effect.exit(runProfileCard(tap("mate"), profilePlan));
        assert.isTrue(Exit.isFailure(wrongPerson));
        // Applying an away card does not invalidate an open profile card (and both save cleanly).
        assert.strictEqual((yield* runProfileCard(tap("owner"), awayPlan)).title, "Applied");
        assert.strictEqual((yield* runProfileCard(tap("owner"), profilePlan)).title, "Applied");
        const [finalRow] = yield* sql<{ zone: string | null; away: string | null }>`
          SELECT time_zone AS zone, away_from AS "from", away_until AS away FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = 'owner'`;
        assert.deepStrictEqual(finalRow, {
          zone: "Asia/Kolkata",
          from: "2026-12-20",
          away: "2026-12-21",
        } as never);
        // An owner's edit to a teammate's profile applies only on that owner's tap, never the teammate's.
        const otherPlan: ProfilePlan = {
          kind: "profile_apply",
          personId: AvalonPersonId.make("mate"),
          asker: AvalonPersonId.make("owner"),
          name: "Arjun",
          slot: "profile",
          baseUpdatedAt: null,
          patch: { roleTags: ["ops"] },
          summary: "roles",
        };
        assert.isTrue(Exit.isFailure(yield* Effect.exit(runProfileCard(tap("mate"), otherPlan))));
        assert.strictEqual((yield* runProfileCard(tap("owner"), otherPlan)).title, "Applied");
        const [mateRow] = yield* sql<{ roles: string | null }>`
          SELECT role_tags_json AS roles FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = 'mate'`;
        assert.strictEqual(mateRow?.roles, '["ops"]');
      }).pipe(Effect.provide(layer)),
  );
});
