import { assert, it } from "@effect/vitest";
import { KIN_TEAM_ROOM_TEAM_ID, KinChatId, KinMemberId, KinMessageId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  failure,
  makeFilesTestLayer,
  meera,
  member,
  orgId,
  owner,
  rhea,
  setup,
} from "../files/files.testkit.ts";
import { postPrivateNotice } from "../lead/privateNoticeChat.ts";
import { readableSources } from "../memory/quoteAccess.ts";
import * as KinChatHub from "./KinChatHub.ts";
import * as KinChatRepository from "./KinChatRepository.ts";
import { waitingFor } from "./KinChatService.ts";
import { mentionsInChat } from "./mentions.ts";

const layer = KinChatHub.layer.pipe(
  Layer.provideMerge(KinChatRepository.layer),
  Layer.provideMerge(makeFilesTestLayer()),
);

// Rows from before a group's access followed who is in it now can outlive a demotion.
it.effect("a stale Team room row below owner level opens none of the room's side doors", () =>
  Effect.gen(function* () {
    const { sql, files, roleOf, upload } = yield* setup;
    const room = KinChatId.make("team-room");
    const at = "2026-11-01T00:00:00Z";
    yield* sql`INSERT INTO kin_chats (org_id, chat_id, kind, title, team_id, last_seq, created_at)
      VALUES (${orgId}, ${room}, 'team_group', 'Team', ${KIN_TEAM_ROOM_TEAM_ID}, 1, ${at})`;
    yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('room-rhea', ${orgId}, ${room}, 'person', ${rhea}, 'owner', ${at}),
        ('room-meera', ${orgId}, ${room}, 'person', ${meera}, 'member', ${at})`;
    yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES ('room-note', ${orgId}, ${room}, 1, 'human', ${rhea}, 'room-rhea', 'owner', 'text',
        'Owners only', '[]', 'posted', ${at})`;

    const quote = `kin:chat:${room}:message:room-note`;
    assert.strictEqual((yield* readableSources(orgId, rhea, [quote])).size, 1);
    assert.strictEqual((yield* readableSources(orgId, meera, [quote])).size, 0);

    const notice = (personId: typeof rhea, id: string) =>
      postPrivateNotice({
        orgId,
        sourceChatId: room,
        isGroup: false,
        personId,
        messageId: KinMessageId.make(id),
        body: "Notice",
      });
    assert.isFalse(yield* notice(meera, "notice-meera"));
    assert.isTrue(yield* notice(rhea, "notice-rhea"));

    // An agent placed in the room is named there whoever it belongs to.
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('scout', ${orgId}, 'Scout', 'lead', ${meera}, ${at})`;
    yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
        role, joined_at)
      VALUES ('room-scout', ${orgId}, ${room}, 'agent', 'scout', 'member', ${at})`;
    assert.deepStrictEqual(yield* mentionsInChat(sql, orgId, room, "@Meera, @Rhea and @Scout"), [
      KinMemberId.make("room-rhea"),
      KinMemberId.make("room-scout"),
    ]);

    yield* sql`INSERT INTO kin_waiting (waiting_id, org_id, person_id, chat_id, reason, created_at)
      VALUES ('wait-rhea', ${orgId}, ${rhea}, ${room}, 'mention', ${at}),
        ('wait-meera', ${orgId}, ${meera}, ${room}, 'mention', ${at})`;
    const waiting = (personId: typeof rhea) =>
      waitingFor({ _tag: "person", orgId, personId }).pipe(
        Effect.map((items) => items.map((item) => item.waitingId)),
      );
    assert.deepStrictEqual(yield* waiting(rhea), ["wait-rhea"]);
    assert.deepStrictEqual(yield* waiting(meera), []);

    const open = yield* upload(owner, yield* roleOf("company"), "Brief.txt", "b");
    const pay = yield* upload(owner, yield* roleOf("money"), "Pay.txt", "p");
    assert.strictEqual(
      (yield* failure(files.reach(orgId, member, room, [open.id]))).reason,
      "not_found",
    );
    assert.deepStrictEqual(yield* files.reach(orgId, owner, room, [open.id, pay.id]), {
      files: [
        { id: open.id, cannotOpen: [] },
        { id: pay.id, cannotOpen: [] },
      ],
    });
  }).pipe(Effect.provide(layer)),
);
