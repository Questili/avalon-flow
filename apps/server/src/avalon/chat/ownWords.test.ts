import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { wordOf } from "../pulse/holds.ts";
import { ownMessages } from "../questions/askPerson.ts";
import { takenPrivateClientId } from "./keySent.ts";

// Review of fix/take-private-not-typed: Avalon's "take private" copy of the owner's group words,
// posted in their direct chat as theirs, set a company hold and answered a redraft as if typed
// there.
const orgId = AvalonOrgId.make("org");
const rhea = AvalonPersonId.make("rhea");
const layer = Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer());

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Only the rows these readers join; members and wake-ups they never read are left out.
  yield* sql`PRAGMA foreign_keys = OFF`;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Org', 0)`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', 'owner', 0)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('direct', ${orgId}, 'direct', 'rhea:chief', 1, 0)`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('chief', ${orgId}, 'Chief', 'lead', ${rhea}, 0)`;
  for (const [index, [wakeup, clientId]] of [
    ["typed", "send:typed-by-rhea"],
    ["copy", `send:${takenPrivateClientId("group-msg-42")}`],
  ].entries()) {
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
        created_at, client_message_id)
      VALUES (${`m-${wakeup}`}, ${orgId}, 'direct', ${index + 2}, 'human', ${rhea}, 'rhea-in-direct',
        'owner', 'text', 'Invented: yes, go ahead', '[]', 'posted', 0, ${clientId})`;
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES (${`e-${wakeup}`}, ${orgId}, 'chief', 'chat.message', 'P0', ${JSON.stringify({
        _tag: "chat.message",
        chatId: "direct",
        messageId: `m-${wakeup}`,
        provenance: { _tag: "human", personId: rhea, memberId: "rhea-in-direct" },
        orgId,
        agentId: "chief",
        eventId: `e-${wakeup}`,
        receivedAt: 0,
        dedupeKey: null,
      })}, 0, 0, 'claimed', ${wakeup})`;
  }
});

const turn = (wakeupId: string) => ({ orgId, agentId: "chief", wakeupId });

it.effect("a take-private copy is never the owner's own word in their chat", () =>
  Effect.gen(function* () {
    yield* seed;
    // Typed: their word.
    assert.deepStrictEqual(yield* wordOf(turn("typed")), { personId: rhea, ownerLevel: true });
    assert.deepStrictEqual(yield* ownMessages(turn("typed"), "direct", rhea), [
      "Invented: yes, go ahead",
    ]);
    // Copied: nobody's word here.
    assert.isNull(yield* wordOf(turn("copy")));
    assert.deepStrictEqual(yield* ownMessages(turn("copy"), "direct", rhea), []);
  }).pipe(Effect.provide(layer)),
);
