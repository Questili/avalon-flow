import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { instructionsOf, setOwnInstructions, writeInstructions } from "./agentInstructions.ts";
import { runInstructionsCard } from "./characterCard.ts";
import { updatePeople } from "./peopleUpdate.ts";
import { buildSeat } from "./seat.ts";

const orgId = AvalonOrgId.make("fixture-org");
const agentId = AvalonAgentId.make("lead-a");
const at = "2026-12-16T00:00:00.000Z";
const layer = Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer());
const HINDI = "Answer me in Hindi.";

/** Ada has three chats: Zoya's own, Dev's own, and a group with both and the owner. */
const setup = Effect.fn(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Fixture', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at) VALUES
    ('owner', ${orgId}, 'owner', 'Ravi', 'owner', ${at}),
    ('zoya', ${orgId}, 'zoya', 'Zoya', 'member', ${at}),
    ('dev', ${orgId}, 'dev', 'Dev', 'member', ${at})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Ada', 'lead', 'owner', ${at})`;
  const chats = [
    ["owner-dm", "direct", "owner:lead-a", ["owner"]],
    ["zoya-dm", "direct", "zoya:lead-a", ["zoya"]],
    ["dev-dm", "direct", "dev:lead-a", ["dev"]],
    ["group", "team_group", null, ["owner", "zoya", "dev"]],
  ] as const;
  for (const [chatId, kind, directKey, people] of chats) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
      VALUES (${chatId}, ${orgId}, ${kind}, 0, ${at}, ${directKey})`;
    for (const person of people)
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${`${chatId}-${person}`}, ${orgId}, ${chatId}, 'person', ${person}, 'member', ${at})`;
  }
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Ada', 'L1', 0, 'lead-a-thread', '{}', '[]', 'owner-dm')`;
});

/** A turn woken by `person`'s own message in `chatId`; one runs at a time, the rest completed. */
const wake = Effect.fn(function* (
  wakeupId: string,
  chatId: string,
  person: string,
  status: "running" | "completed" = "completed",
) {
  const sql = yield* SqlClient.SqlClient;
  const member = `${chatId}-${person}`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES (${`m-${wakeupId}`}, ${orgId}, ${chatId}, 1, 'human', ${person}, ${member}, 'member',
      'text', 'Invented', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, run_id, model, started_at, status, event_ids, audience, reply_chat_id)
    VALUES (${wakeupId}, ${orgId}, ${agentId}, ${`thread-${wakeupId}`}, ${`run-${wakeupId}`}, 'fixture', 0,
      ${status}, ${JSON.stringify([`e-${wakeupId}`])}, 'shared', ${chatId})`;
  const event = {
    _tag: "chat.message",
    chatId,
    messageId: `m-${wakeupId}`,
    provenance: { _tag: "human", personId: person, memberId: member },
  };
  yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
    VALUES (${`e-${wakeupId}`}, ${orgId}, ${agentId}, 'chat.message', 'P0',
      ${JSON.stringify({ ...event, orgId, agentId, eventId: `e-${wakeupId}`, receivedAt: at, dedupeKey: null })},
      0, 0, 'claimed', ${wakeupId})`;
  return {
    _tag: "agent" as const,
    orgId,
    agentId,
    ownerPersonId: AvalonPersonId.make("owner"),
    threadId: ThreadId.make("lead-a-thread"),
    wakeupId,
    startedAt: 0,
  };
});

const seatOf = (wakeupId: string) =>
  buildSeat({ orgId, agentId, ownerOnly: false, now: 0, wakeupId, memory: undefined }).pipe(
    Effect.map((seat) => seat.character ?? ""),
  );

describe("a person's own instructions for an agent", () => {
  it.effect("appending a preference preserves existing instructions, including on retry", () =>
    Effect.gen(function* () {
      yield* setup();
      const person = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      yield* setOwnInstructions([person], { orgId, agentId, body: HINDI });
      for (let i = 0; i < 2; i++) {
        const saved = yield* setOwnInstructions([person], {
          orgId,
          agentId,
          line: "Keep it short.",
        });
        assert.strictEqual(saved.body, HINDI + "\nKeep it short.");
      }
      assert.isUndefined(yield* instructionsOf(orgId, agentId, "dev"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("are carried only in turns that are that person's alone, and clear", () =>
    Effect.gen(function* () {
      yield* setup();
      const zoya = yield* wake("w-zoya", "zoya-dm", "zoya", "running");
      yield* wake("w-dev", "dev-dm", "dev");
      yield* wake("w-group", "group", "zoya");

      const saved = yield* updatePeople(zoya, { instructions: HINDI });
      assert.include(saved.saved, "Saved their own instructions");
      assert.strictEqual((yield* instructionsOf(orgId, agentId, "zoya"))?.body, HINDI);

      const own = yield* seatOf("w-zoya");
      assert.include(own, HINDI);
      assert.include(own, "Zoya's own instructions for you");
      assert.include(own, "where they differ from the above, the above wins");
      assert.notInclude(yield* seatOf("w-dev"), HINDI);
      assert.notInclude(yield* seatOf("w-group"), HINDI);

      yield* updatePeople(zoya, { instructions: "" });
      assert.isUndefined(yield* instructionsOf(orgId, agentId, "zoya"));
      assert.notInclude(yield* seatOf("w-zoya"), HINDI);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("are saved only by their person, in their own chat, within the cap", () =>
    Effect.gen(function* () {
      yield* setup();
      const inGroup = yield* wake("w-group", "group", "zoya");
      const zoya = yield* wake("w-zoya", "zoya-dm", "zoya", "running");
      const refusals = [
        yield* Effect.exit(updatePeople(inGroup, { instructions: HINDI })),
        yield* Effect.exit(updatePeople(zoya, { person: "Dev", instructions: HINDI })),
        yield* Effect.exit(updatePeople(zoya, { instructions: "x".repeat(2001) })),
      ];
      for (const exit of refusals) assert.isTrue(Exit.isFailure(exit));
      assert.include(JSON.stringify(refusals[0]), "only in their own chat with you");
      assert.include(JSON.stringify(refusals[2]), "up to 2000 characters");
      const sql = yield* SqlClient.SqlClient;
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_agent_instructions`, 0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("after outside text, are not written by the turn", () =>
    Effect.gen(function* () {
      yield* setup();
      const zoya = yield* wake("w-zoya", "zoya-dm", "zoya");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, source, read_at)
        VALUES (${orgId}, 'w-zoya', 'mail', 0)`;
      // No chat service here, so the card can't be posted either: the call fails whole.
      const exit = yield* Effect.exit(updatePeople(zoya, { instructions: HINDI }));
      assert.isTrue(Exit.isFailure(exit));
      assert.isUndefined(yield* instructionsOf(orgId, agentId, "zoya"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("on a held card, apply only for their person and only if unchanged since", () =>
    Effect.gen(function* () {
      yield* setup();
      const plan = {
        kind: "character_apply" as const,
        recordId: agentId,
        key: "",
        name: "Ada",
        baseVersion: 0,
        body: HINDI,
        forPerson: "zoya",
      };
      const tap = (personId: string) =>
        ({
          orgId,
          personId: AvalonPersonId.make(personId),
          widget: { widgetId: AvalonWidgetId.make("card-1") },
        }) as unknown as ActionTap;
      const other = yield* Effect.exit(runInstructionsCard(tap("owner"), plan, "zoya"));
      assert.isTrue(Exit.isFailure(other));
      assert.isUndefined(yield* instructionsOf(orgId, agentId, "zoya"));

      const applied = yield* runInstructionsCard(tap("zoya"), plan, "zoya");
      assert.strictEqual(applied.title, "Applied");
      assert.strictEqual((yield* instructionsOf(orgId, agentId, "zoya"))?.body, HINDI);

      yield* TestClock.adjust("1 second");
      yield* writeInstructions(orgId, agentId, "zoya", "Keep it short.");
      const stale = yield* runInstructionsCard(
        tap("zoya"),
        { ...plan, body: "Stale words." },
        "zoya",
      );
      assert.strictEqual(stale.title, "Nothing changed");
      assert.strictEqual((yield* instructionsOf(orgId, agentId, "zoya"))?.body, "Keep it short.");
    }).pipe(Effect.provide(layer)),
  );
});
