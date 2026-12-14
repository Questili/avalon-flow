import {
  AuthSessionId,
  AuthStandardClientScopes,
  KinAgentId,
  type KinOrgId,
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
import type { Services } from "../../KinServer.ts";
import * as Kin from "../../layer.ts";
import { kinSecretsTest } from "../../lead/layer.testkit.ts";
import { tick } from "./runner.ts";
// Invented company, people and work only.
export const at = "1970-01-01T00:00:00.000Z";
export const chief = KinAgentId.make("chief");
const models = JSON.stringify({ instanceId: ProviderInstanceId.make("codex"), model: "m" });
const space = "tasks";

/** Rhea owns the company; her Chief of staff has a live thread and a private chat with her. */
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
  return { sql, orgId, personId, chat: chat.chatId };
});

export const run = <A, E>(
  test: (
    ctx: Effect.Success<typeof setup>,
  ) => Effect.Effect<A, E, Services | Layer.Success<typeof authorityLayer>>,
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

export type Ctx = Effect.Success<typeof setup>;
export const person = (ctx: Ctx) => ({ orgId: ctx.orgId, personId: ctx.personId, space });
export const actor = (ctx: Ctx) => ({ ...person(ctx), agentId: chief });
export const reasonOf = (error: { readonly _tag: string }) =>
  "reason" in error ? error.reason : error._tag;
export const drain = (orgId: KinOrgId) =>
  Effect.gen(function* () {
    for (let i = 0; i < 6; i++) yield* tick(orgId);
  });
