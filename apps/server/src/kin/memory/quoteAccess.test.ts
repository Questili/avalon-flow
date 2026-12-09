import { assert, it } from "@effect/vitest";
import { KIN_TEAM_ROOM_TEAM_ID, KinChatId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { actorCanSeeChat } from "../chat/memberAccess.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Persistence from "../persistence/KinPersistence.ts";
import { changedKeys, parseFrontMatter } from "./frontMatter.ts";
import { deletedQuotes, readableFiles, readableSources } from "./quoteAccess.ts";

const orgId = KinOrgId.make("fixture-org");
const gone = "kin:chat:gone-chat:message:gone-msg";
const words = "invented words from a deleted message";
const fields = [
  ["id", '"clm-001"'],
  ["kind", "claim"],
  ["title", '"Invented title"'],
  ["status", "open"],
  ["due", "null"],
  ["recorded_at", '"2026-11-01T00:00:00.000Z"'],
  ["valid_from", '"2026-11-01T00:00:00.000Z"'],
  ["invalid_at", "null"],
  ["superseded_by", "null"],
  ["review_by", '"2026-12-01"'],
  ["source", `"${gone}"`],
  ["said_by", "owner"],
  ["trust", "owner"],
  ["links", '["issue #12"]'],
] as const;
const item = (front: string, body = "Invented body.\n") => `---\n${front}\n---\n${body}`;
const block = (indent: string, quoteKey: string) =>
  [...fields.map(([key, value]) => `${key}: ${value}`), `${quoteKey}: "${words}"`]
    .map((line) => `${indent}${line}`)
    .join("\n");

const quoted = [
  { name: "an indented mapping", text: item(block("  ", "quote")) },
  {
    name: "a flow-style mapping",
    text: item(
      `{ ${[...fields.map(([key, value]) => `${key}: ${value}`), `quote: "${words}"`].join(", ")} }`,
    ),
  },
  { name: "a quoted key", text: item(block("", '"quote"')) },
  { name: "an escaped key", text: item(block("", '"\\x71uote"')) },
];
const unquoted = item(
  fields.map(([key, value]) => `${key}: ${value}`).join("\n"),
  "Invented body that says the word quote.\n",
);

const layer = Persistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect.each(quoted)("strips a quote written as $name, leaving every other field", ({ text }) =>
  Effect.gen(function* () {
    const before = yield* parseFrontMatter(orgId, "claims/item.md", text);
    assert.strictEqual(before.frontMatter.quote, words);
    const swept = yield* deletedQuotes(orgId, new Map([["claims/item.md", text]]));
    const shown = yield* readableFiles(orgId, "owner", [{ path: "claims/item.md", text }]);
    for (const stripped of [swept.get("claims/item.md"), shown.get("claims/item.md")]) {
      assert.isDefined(stripped);
      assert.notInclude(stripped!, words);
      const after = yield* parseFrontMatter(orgId, "claims/item.md", stripped!);
      assert.deepStrictEqual(changedKeys(before.frontMatter, after.frontMatter), ["quote"]);
      assert.strictEqual(after.body, before.body);
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("leaves an item without a quote alone, whatever its body says", () =>
  Effect.gen(function* () {
    const files = new Map([["claims/item.md", unquoted]]);
    assert.strictEqual((yield* deletedQuotes(orgId, files)).size, 0);
    assert.strictEqual(
      (yield* readableFiles(orgId, "owner", [{ path: "claims/item.md", text: unquoted }])).size,
      0,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "actorCanSeeChat and readableSources deny a demoted member on the Team room, archived chats, and removed people",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-11-01T00:00:00.000Z";
      const ownerId = KinPersonId.make("owner");
      const aliceId = KinPersonId.make("alice");
      const removedId = KinPersonId.make("removed-co-owner");
      const teamChatId = KinChatId.make("team-room-chat");
      const archivedChatId = KinChatId.make("archived-chat");

      yield* sql`INSERT INTO kin_orgs (org_id, name, created_at) VALUES (${orgId}, 'Fixture Org', ${at})`;
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at, removed_at)
        VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', 'owner', ${at}, NULL),
               (${aliceId}, ${orgId}, 'alice', 'Alice', 'member', ${at}, NULL),
               (${removedId}, ${orgId}, 'removed', 'Removed', 'co_owner', ${at}, '2026-11-02T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at, archived_at)
        VALUES (${teamChatId}, ${orgId}, 'team_group', 'Team', ${KIN_TEAM_ROOM_TEAM_ID}, 1, ${at}, NULL),
               (${archivedChatId}, ${orgId}, 'team_group', 'Archived', NULL, 1, ${at}, '2026-11-02T00:00:00.000Z')`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
        VALUES ('m-owner-team', ${orgId}, ${teamChatId}, 'person', ${ownerId}, 'owner', ${at}, NULL),
               ('m-alice-team', ${orgId}, ${teamChatId}, 'person', ${aliceId}, 'member', ${at}, NULL),
               ('m-removed-team', ${orgId}, ${teamChatId}, 'person', ${removedId}, 'member', ${at}, NULL),
               ('m-owner-arch', ${orgId}, ${archivedChatId}, 'person', ${ownerId}, 'owner', ${at}, NULL)`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('msg-team', ${orgId}, ${teamChatId}, 1, 'human', ${ownerId}, 'm-owner-team', 'owner', 'text',
                'Owner only note', '[]', 'posted', ${at}),
               ('msg-arch', ${orgId}, ${archivedChatId}, 1, 'human', ${ownerId}, 'm-owner-arch', 'owner', 'text',
                'Archived note', '[]', 'posted', ${at})`;

      // Compile-time guard: partial `{ chatId, teamId: null }` without `taskRecordId` is rejected.
      const _rejectPartial = () =>
        actorCanSeeChat(
          { _tag: "person", orgId, personId: aliceId },
          // @ts-expect-error -- callers must not override teamId without authoritative taskRecordId
          { chatId: teamChatId, teamId: null },
        );
      void _rejectPartial;

      assert.isTrue(
        yield* actorCanSeeChat(
          { _tag: "person", orgId, personId: ownerId },
          { chatId: teamChatId },
        ),
      );
      assert.isFalse(
        yield* actorCanSeeChat(
          { _tag: "person", orgId, personId: aliceId },
          { chatId: teamChatId },
        ),
      );

      const teamSource = `kin:chat:${teamChatId}:message:msg-team`;
      const archivedSource = `kin:chat:${archivedChatId}:message:msg-arch`;
      assert.strictEqual((yield* readableSources(orgId, ownerId, [teamSource])).size, 1);
      assert.strictEqual((yield* readableSources(orgId, aliceId, [teamSource])).size, 0);
      assert.strictEqual((yield* readableSources(orgId, removedId, [teamSource])).size, 0);
      assert.strictEqual((yield* readableSources(orgId, ownerId, [archivedSource])).size, 0);
    }).pipe(Effect.provide(layer)),
);
