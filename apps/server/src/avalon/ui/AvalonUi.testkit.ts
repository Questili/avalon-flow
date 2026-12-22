import "../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import { AvalonChatError, AvalonChatId, AvalonMessageId, AvalonPersonId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import * as ConnectionSecrets from "../connections/ConnectionSecrets.ts";
import * as OAuthVault from "../connections/OAuthVault.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as ActionGateway from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as AvalonSpaces from "../spaces/AvalonSpaces.ts";
import { defineList, proposalFor } from "../work/registers.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as Work from "../work/ownerWork.ts";

// Invented company, people and tasks only.
export const at = "2026-12-01T00:00:00.000Z";
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isChatError = Schema.is(AvalonChatError);

const identity = AvalonIdentity.layer.pipe(
  Layer.provide(
    Layer.succeed(AvalonIdentityConfig, {
      orgName: "Invented Ambermill",
      ownerHandle: "rhea",
      ownerDisplayName: "Rhea",
    }),
  ),
  Layer.provideMerge(Repository.layer),
);
export const layer = Layer.mergeAll(
  AvalonRecords.layer,
  AvalonRefreshHub.layer,
  AvalonShell.layer,
  ActionGateway.layer.pipe(
    Layer.provideMerge(Operations.layer),
    Layer.provideMerge(OAuthVault.layer),
    Layer.provideMerge(ConnectionSecrets.layer),
    Layer.provideMerge(ServerSecretStore.layer),
  ),
).pipe(
  Layer.provideMerge(identity),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-ui-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);

const chatId = AvalonChatId.make("group-chat");
const messageId = AvalonMessageId.make("figure-message");
const figureId = "f_abcdefghij";

/**
 * Rhea owns; Dev and Zoya are teammates. Rhea keeps a private task and gave Dev one of his own.
 * Rhea and Dev share a group chat where the lead posted the figure; Zoya is not in it.
 */
export const seedFigure = Effect.fn("test.seedFigure")(function* (program: unknown) {
  const sql = yield* SqlClient.SqlClient;
  const { owner } = yield* AvalonIdentity;
  const { orgId } = owner;
  const rhea = owner.personId;
  const who = (name: string) => [
    {
      _tag: "person" as const,
      orgId,
      personId: name === "rhea" ? rhea : AvalonPersonId.make(name),
    },
  ];
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL)`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('dev-session', ${orgId}, 'dev', 0)`;
  const secret = yield* Work.create([owner], {
    orgId,
    clientRequestId: "secret",
    title: "Invented payroll review",
  });
  const mine = yield* Work.create([owner], {
    orgId,
    clientRequestId: "mine",
    title: "Invented shelf repair",
    owner: { _tag: "person", personId: AvalonPersonId.make("dev") },
  });
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at)
    VALUES ('chief', ${orgId}, 'Chief of staff', 'lead', ${rhea}, ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES (${chatId}, ${orgId}, 'team_group', 1, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('gm-rhea', ${orgId}, ${chatId}, 'person', ${rhea}, 'owner', ${at}),
      ('gm-dev', ${orgId}, ${chatId}, 'person', 'dev', 'member', ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('gm-chief', ${orgId}, ${chatId}, 'agent', 'chief', 'member', ${at})`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
      author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
      mentions_json, status, created_at)
    VALUES (${messageId}, ${orgId}, ${chatId}, 1, 'agent', 'chief', ${rhea}, 'lead-thread',
      'gm-chief', 'member', 'text',
      ${`Here are the tasks.\n\n\`\`\`avalon_ui Open tasks\n${figureId}\n\`\`\``}, '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO avalon_turn_figures
      (org_id, figure_id, wakeup_id, agent_id, chat_id, kind, embed_json, client_message_id, attachment_id, created_at, message_id)
    VALUES (${orgId}, ${figureId}, 'wake-1', 'chief', ${chatId}, 'ui',
      ${yield* encodeJson({ _tag: "ui", program })}, 'reply-1', NULL, 0, ${messageId})`;
  return { secret, mine, orgId, who, target: { orgId, chatId, messageId, figureId } };
});

export const recruiting = "team-candidates000001";
export const purchasing = "team-orders0000000001";

export const addRegister = Effect.fn("test.addRegister")(function* (
  owner: PersonIdentity,
  space: typeof recruiting | typeof purchasing,
) {
  const { orgId } = owner;
  const orders = space === purchasing;
  const proposal = yield* proposalFor(orgId, {
    name: orders ? "Purchase Orders" : "Candidates",
    autoPrefix: true,
    team: true,
    sensitive: false,
    amount: orders,
    visibility: {
      place: orders ? "money" : "none",
      requiresBooks: orders,
      neverTeam: false,
      contactFields: [],
    },
    fields: orders
      ? []
      : [
          { label: "Expected comp", type: "number", sensitive: true },
          { label: "Contact", type: "text", contact: true },
          { label: "Score", type: "number" },
          { label: "Fee", type: "money" },
        ],
  });
  yield* defineList(orgId, proposal, 0);
  const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
  if (isChatError(caller)) return yield* caller;
  const result = yield* AvalonSpaces.shape(caller, {
    orgId,
    space: "tasks",
    team: true,
    rev: 0,
    create: {
      id: space,
      name: orders ? "Purchasing" : "Recruiting",
      list: orders ? "list:purchase_orders" : "list:candidates",
    },
  });
  if (!result.ok)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: yield* encodeJson(result),
    });
});

export const registerProgram = (
  space: string,
  fields: string[],
  part = "entries",
  columns = fields,
) => ({
  v: 1,
  title: "Plan",
  fallback: "Review entries.",
  root: "main",
  state: [
    { id: "picked", type: "text", initial: "", maxLength: 80 },
    ...fields.map((field, i) =>
      field === "score" || field === "expectedComp"
        ? { id: `input${i}`, type: "number", initial: 0 }
        : { id: `input${i}`, type: "text", initial: "", maxLength: 120 },
    ),
  ],
  data: [{ id: "items", source: "space", space, part, fields: columns, limit: 20 }],
  nodes: [
    { id: "main", kind: "stack", children: ["list", "total", "edit", "create"] },
    { id: "list", kind: "spaceView", data: "items", layout: "table" },
    {
      id: "total",
      kind: "metric",
      label: columns.includes("score") ? "Total score" : "Entries",
      value: columns.includes("score")
        ? { op: "sum", data: "items", field: "score" }
        : { op: "count", data: "items" },
    },
    ...["edit", "create"].map((id) => ({
      id,
      kind: "form",
      fields: fields.map((field, i) => ({ bind: `input${i}`, label: field })),
      submit: {
        label: "Review",
        action: {
          ...(id === "edit"
            ? { kind: "spaceEdit", selection: "$state.picked" }
            : { kind: "spaceCreate" }),
          data: "items",
          fields: fields.map((field, i) => ({ field, bind: `input${i}` })),
        },
      },
    })),
  ],
});
