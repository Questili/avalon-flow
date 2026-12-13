import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  KinAgentId,
  type KinChatId,
  type KinPersonId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerActivation } from "../../../serverActivation.ts";
import { pairSession } from "../../auth/ProofKeySessions.testkit.ts";
import { KinChatService } from "../../chat/KinChatService.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { environment } from "../../chat/TaskCard.testkit.ts";
import { authorityLayer } from "../../chat/WakeupAuthority.testkit.ts";
import * as Kin from "../../layer.ts";
import { kinSecretsTest } from "../../lead/layer.testkit.ts";
import { sendPrivate } from "./message.ts";

const at = "1970-01-01T00:00:00.000Z";
const chief = KinAgentId.make("chief");
const models = JSON.stringify({ instanceId: ProviderInstanceId.make("codex"), model: "m" });

/** Rhea owns the company; her Chief of staff has a live thread and no turn running. */
const setup = Effect.gen(function* () {
  const kin = yield* Kin.KinServer;
  const services = Option.getOrThrow(kin.services);
  const identity = Context.get(services, KinIdentity);
  const chats = Context.get(services, KinChatService);
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(AuthSessionId.make("owner"));
  const [owner] = yield* identity.resolve({
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie",
    scopes: AuthStandardClientScopes,
  });
  const { orgId, personId } = owner!;
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${personId}, ${at})`;
  const chat = yield* chats.createDirect(owner!, { orgId, agentId: chief });
  const threadId = ThreadId.make("chief-thread");
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id, domain, charter)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'L0', 0, ${threadId}, ${models}, '[]', ${chat.chatId}, 'chief-of-staff', 'Runs the day.')`;
  yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'member')`;
  const meera = { _tag: "person" as const, orgId, personId: "meera" as KinPersonId };
  const meeraChat = yield* chats.createDirect(meera, { orgId, agentId: chief });
  const rows = (chatId: KinChatId) =>
    sql<{ messageId: string; body: string; authorAgentId: string | null; authorKind: string }>`
      SELECT message_id AS "messageId", body, author_agent_id AS "authorAgentId",
        author_kind AS "authorKind"
      FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${chatId} AND kind = 'text'
      ORDER BY seq`;
  const send = (token: string, text: string, who: KinPersonId = personId) =>
    sendPrivate({ orgId, personId: who, agentId: chief, token, text });
  return { sql, orgId, personId, chat: chat.chatId, meeraChat: meeraChat.chatId, rows, send };
});

const run = <A, E>(
  test: (
    ctx: Effect.Success<typeof setup>,
  ) => Effect.Effect<A, E, KinChatService | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const ctx = yield* setup;
    const kin = yield* Kin.KinServer;
    return yield* test(ctx).pipe(Effect.provideContext(Option.getOrThrow(kin.services)));
  }).pipe(
    Effect.provide(
      Kin.layer.pipe(
        Layer.provide(kinSecretsTest),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
        Layer.provide(Layer.succeed(ServerActivation, Effect.never)),
        Layer.provideMerge(environment),
        Layer.provideMerge(authorityLayer),
      ),
    ),
  );

it.effect("posts once as the Chief in the owner's private chat, without a turn", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const first = yield* ctx.send("run-1:step-2", "Invoice INV-7 is overdue.");
      const again = yield* ctx.send("run-1:step-2", "Invoice INV-7 is overdue.");
      assert.strictEqual(again, first);
      const posted = yield* ctx.rows(ctx.chat);
      assert.deepStrictEqual(posted, [
        {
          messageId: first,
          body: "Invoice INV-7 is overdue.",
          authorAgentId: chief,
          authorKind: "agent",
        },
      ]);
      yield* ctx.sql`UPDATE kin_leads SET domain = 'finance' WHERE agent_id = ${chief}`;
      const other = yield* Effect.flip(ctx.send("run-1:step-3", "Done."));
      assert.include(other.message, "no longer private");
      yield* ctx.sql`UPDATE kin_leads SET domain = 'chief' WHERE agent_id = ${chief}`;
      const next = yield* ctx.send("run-1:step-3", "Done.");
      assert.notStrictEqual(next, first);
      assert.lengthOf(yield* ctx.rows(ctx.chat), 2);
    }),
  ),
);

it.effect("refuses anyone but the Chief's owner, and a chat someone else reads", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const notOwner = yield* Effect.flip(ctx.send("t", "Hello", "meera" as KinPersonId));
      assert.include(notOwner.message, "no longer private");
      assert.lengthOf(yield* ctx.rows(ctx.meeraChat), 0);
      yield* ctx.sql`INSERT INTO kin_chat_members (org_id, chat_id, member_id, principal_kind,
          person_id, role, joined_at)
        VALUES (${ctx.orgId}, ${ctx.chat}, 'meera-member', 'person', 'meera', 'member', ${at})`;
      const shared = yield* Effect.flip(ctx.send("t", "Hello"));
      assert.include(shared.message, "no longer private");
      assert.lengthOf(yield* ctx.rows(ctx.chat), 0);
    }),
  ),
);

it.effect("refuses a retired Chief and a key a turn's own post holds", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const id = yield* ctx.send("held", "Once.");
      yield* ctx.sql`UPDATE kin_messages SET posting_wakeup_id = 'a-turn'
        WHERE org_id = ${ctx.orgId} AND message_id = ${id}`;
      const taken = yield* Effect.flip(ctx.send("held", "Once."));
      assert.include(taken.message, "retry key is already used");
      yield* ctx.sql`UPDATE kin_agents SET retired_at = ${at}
        WHERE org_id = ${ctx.orgId} AND agent_id = ${chief}`;
      const retired = yield* Effect.flip(ctx.send("new", "Hello"));
      assert.include(retired.message, "no longer private");
      assert.lengthOf(yield* ctx.rows(ctx.chat), 1);
    }),
  ),
);
