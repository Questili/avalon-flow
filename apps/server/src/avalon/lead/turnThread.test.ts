// oxlint-disable-next-line effecttsgo/node-builtin-import -- one guard reads Avalon source on disk.
import * as NodeFS from "node:fs";
import { assert, it } from "@effect/vitest";
import { AvalonChatId, AvalonWakeupId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import {
  agentId,
  askTurn,
  layer,
  orgId,
  rhea,
  seed,
  threadId,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { AvalonTurnOverlap } from "./AvalonEventQueue.ts";

const mateThread = ThreadId.make("finance-zoya");

// Two turns of one agent run side by side: the owner's in her direct chat, a teammate's in his.
// Whichever launched last, every card, notice and post speaks as its own turn, in its own chat,
// to its own person.
it.effect.each(["owner first", "teammate first"] as const)(
  "with two turns running (%s), each card and post is its own turn's",
  (order) =>
    Effect.gen(function* () {
      const { sql, chat, asks, direct } = yield* seed();
      const identity = yield* AvalonIdentity;
      // The later release drops the old one-turn-per-agent index (K034).
      yield* sql`DROP INDEX IF EXISTS idx_avalon_wakeups_running_lead`;
      const mateChat = (yield* chat.createDirect(zoya, { orgId, agentId })).chatId;
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, chat_id)
        VALUES (${mateThread}, ${orgId}, ${agentId}, '2026-11-27T12:00:00.000Z', ${mateChat})`;
      const turns = {
        owner: { id: "owner-turn", chat: direct.chatId, who: rhea, thread: threadId },
        mate: { id: "mate-turn", chat: mateChat, who: zoya, thread: mateThread },
      };
      const launch =
        order === "owner first" ? [turns.owner, turns.mate] : [turns.mate, turns.owner];
      for (const turn of launch) {
        yield* askTurn(turn.id, turn.chat, turn.who);
        yield* sql`UPDATE avalon_wakeups SET thread_id = ${turn.thread} WHERE wakeup_id = ${turn.id}`;
        // The runner points the lead at the thread it launched last.
        yield* sql`UPDATE avalon_leads SET thread_id = ${turn.thread} WHERE agent_id = ${agentId}`;
      }
      assert.deepStrictEqual(
        yield* sql`SELECT wakeup_id, reply_chat_id, audience FROM avalon_wakeups
          WHERE status = 'running' ORDER BY wakeup_id`,
        [
          { wakeup_id: "mate-turn", reply_chat_id: mateChat, audience: "shared" },
          { wakeup_id: "owner-turn", reply_chat_id: direct.chatId, audience: "owner_only" },
        ],
      );

      const card = (askId: string) =>
        sql<{ chatId: string; thread: string; waiting: string }>`SELECT m.chat_id AS "chatId",
            m.author_thread_id AS thread, k.person_id AS waiting
          FROM avalon_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
          JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
          JOIN avalon_waiting k ON k.org_id = w.org_id AND k.widget_id = w.widget_id
          WHERE a.org_id = ${orgId} AND a.ask_id = ${askId}`;
      const ask = (turn: typeof turns.owner, clientId: string) =>
        asks.open({
          source: "agent",
          wakeupId: AvalonWakeupId.make(turn.id),
          orgId,
          agentId,
          askerChatId: AvalonChatId.make(turn.chat),
          to: turn.who.personId,
          clientId,
          question: `Invented question for ${turn.who.personId}?`,
          options: [{ label: "Yes" }, { label: "No" }],
          about: [],
        });
      const host = (turn: typeof turns.owner) =>
        asks.open({
          source: "host",
          orgId,
          agentId,
          to: turn.who.personId,
          about: [`HOST-${turn.who.personId}`],
          clientId: `host-${turn.who.personId}`,
          render: () => ({
            question: "Invented host question?",
            options: [{ label: "Yes" }, { label: "No" }],
          }),
        });

      for (const turn of [turns.owner, turns.mate]) {
        // A card the turn raises in its own chat, to its own person.
        const raised = yield* ask(turn, `ask-${turn.id}`);
        assert.deepStrictEqual(yield* card(raised.askId), [
          { chatId: turn.chat, thread: turn.thread, waiting: turn.who.personId },
        ]);
        // The host's card for that person speaks as the turn answering their chat, so the
        // teammate's is never refused as the owner's private write.
        const hosted = yield* host(turn);
        assert.deepStrictEqual(yield* card(hosted.askId), [
          { chatId: turn.chat, thread: turn.thread, waiting: turn.who.personId },
        ]);
        // The turn's own post, as its tools and its reply make it.
        const self = Option.getOrThrow(
          yield* identity.agentForWakeup({ orgId, wakeupId: AvalonWakeupId.make(turn.id) }),
        );
        assert.strictEqual(self.threadId, turn.thread);
        const posted = yield* chat.send(self, {
          chatId: AvalonChatId.make(turn.chat),
          body: `Invented answer for ${turn.who.personId}.`,
          clientMessageId: `post-${turn.id}`,
          intent: "answer",
        });
        assert.strictEqual(posted.author._tag === "agent" && posted.author.threadId, turn.thread);
      }

      // The owner's private turn may not write into the teammate's chat: it keeps its own audience.
      const owner = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId, wakeupId: AvalonWakeupId.make("owner-turn") }),
      );
      const crossed = yield* Effect.exit(
        chat.send(owner, {
          chatId: AvalonChatId.make(mateChat),
          body: "Invented private words.",
          clientMessageId: "crossed",
          intent: "answer",
        }),
      );
      assert.isTrue(Exit.isFailure(crossed));
    }).pipe(Effect.provide(layer), Effect.provideService(AvalonTurnOverlap, 2)),
);

it("no card or notice reads the lead's single last thread", () => {
  const root = new URL("../", import.meta.url);
  const own = new Set(["lead/WakeupRunner.ts", "lead/AvalonEventQueue.ts"]);
  const found = (NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" }) as string[])
    .filter((file) => file.endsWith(".ts") && !file.includes(".test") && !own.has(file))
    .filter((file) =>
      /l\.thread_id AS "threadId"/.test(NodeFS.readFileSync(new URL(file, root), "utf8")),
    );
  assert.deepStrictEqual(found, []);
});
