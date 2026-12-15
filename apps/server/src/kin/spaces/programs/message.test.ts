import { assert, it } from "@effect/vitest";
import type { KinChatId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { KinChatService } from "../../chat/KinChatService.ts";
import { sendPrivate } from "./message.ts";
import { at, chief, run, type Ctx } from "./workflow.testkit.ts";

const rows = (ctx: Ctx, chatId: KinChatId) =>
  ctx.sql<{ messageId: string; body: string; authorAgentId: string | null; authorKind: string }>`
    SELECT message_id AS "messageId", body, author_agent_id AS "authorAgentId",
      author_kind AS "authorKind"
    FROM kin_messages WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId} AND kind = 'text'
    ORDER BY seq`;

const send = (ctx: Ctx, token: string, text: string, who: KinPersonId = ctx.personId) =>
  sendPrivate({ orgId: ctx.orgId, personId: who, agentId: chief, token, text });

const seedMeeraChat = Effect.fnUntraced(function* (ctx: Ctx) {
  const chats = yield* KinChatService;
  yield* ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('meera', ${ctx.orgId}, 'meera', 'Meera', ${at}, 'member')`;
  const meera = { _tag: "person" as const, orgId: ctx.orgId, personId: "meera" as KinPersonId };
  return yield* chats.createDirect(meera, { orgId: ctx.orgId, agentId: chief });
});

it.effect("posts once as the Chief in the owner's private chat, without a turn", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const meeraChat = yield* seedMeeraChat(ctx);
      const first = yield* send(ctx, "run-1:step-2", "Invoice INV-7 is overdue.");
      const again = yield* send(ctx, "run-1:step-2", "Invoice INV-7 is overdue.");
      assert.strictEqual(again, first);
      const posted = yield* rows(ctx, ctx.chat);
      assert.deepStrictEqual(posted, [
        {
          messageId: first,
          body: "Invoice INV-7 is overdue.",
          authorAgentId: chief,
          authorKind: "agent",
        },
      ]);
      assert.lengthOf(yield* rows(ctx, meeraChat.chatId), 0);
      yield* ctx.sql`UPDATE kin_leads SET domain = 'finance' WHERE agent_id = ${chief}`;
      const other = yield* Effect.flip(send(ctx, "run-1:step-3", "Done."));
      assert.include(other.message, "no longer private");
      yield* ctx.sql`UPDATE kin_leads SET domain = 'chief' WHERE agent_id = ${chief}`;
      const next = yield* send(ctx, "run-1:step-3", "Done.");
      assert.notStrictEqual(next, first);
      assert.lengthOf(yield* rows(ctx, ctx.chat), 2);
      assert.lengthOf(yield* rows(ctx, meeraChat.chatId), 0);
    }),
  ),
);

it.effect(
  "reaches an owner-level person's own Chief chat, never a member's or a chat someone else reads",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const meeraChat = yield* seedMeeraChat(ctx);
        const meera = "meera" as KinPersonId;
        const member = yield* Effect.flip(send(ctx, "t", "Hello", meera));
        assert.include(member.message, "no longer private");
        assert.lengthOf(yield* rows(ctx, meeraChat.chatId), 0);
        // A co-owner's own chat with the Chief, and only hers.
        yield* ctx.sql`UPDATE kin_people SET access = 'co_owner' WHERE person_id = 'meera'`;
        yield* send(ctx, "t", "Hello", meera);
        assert.deepStrictEqual(
          (yield* rows(ctx, meeraChat.chatId)).map((row) => row.body),
          ["Hello"],
        );
        assert.lengthOf(yield* rows(ctx, ctx.chat), 0);
        // Anyone else in either chat, a member or not, closes it.
        yield* ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('zoya', ${ctx.orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
        for (const [chatId, who] of [
          [meeraChat.chatId, meera],
          [ctx.chat, ctx.personId],
        ] as const) {
          yield* ctx.sql`INSERT INTO kin_chat_members (org_id, chat_id, member_id, principal_kind,
              person_id, role, joined_at)
            VALUES (${ctx.orgId}, ${chatId}, ${"zoya-" + chatId}, 'person', 'zoya', 'member', ${at})`;
          const shared = yield* Effect.flip(send(ctx, "t2", "Again", who));
          assert.include(shared.message, "no longer private");
        }
        assert.lengthOf(yield* rows(ctx, meeraChat.chatId), 1);
        assert.lengthOf(yield* rows(ctx, ctx.chat), 0);
      }),
    ),
);

it.effect("refuses a retired Chief and a key a turn's own post holds", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const id = yield* send(ctx, "held", "Once.");
      yield* ctx.sql`UPDATE kin_messages SET posting_wakeup_id = 'a-turn'
        WHERE org_id = ${ctx.orgId} AND message_id = ${id}`;
      const taken = yield* Effect.flip(send(ctx, "held", "Once."));
      assert.include(taken.message, "retry key is already used");
      yield* ctx.sql`UPDATE kin_agents SET retired_at = ${at}
        WHERE org_id = ${ctx.orgId} AND agent_id = ${chief}`;
      const retired = yield* Effect.flip(send(ctx, "new", "Hello"));
      assert.include(retired.message, "no longer private");
      assert.lengthOf(yield* rows(ctx, ctx.chat), 1);
    }),
  ),
);
