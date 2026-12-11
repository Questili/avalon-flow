import type { KinOrgId, KinPersonId, KinScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { KinScopeActor, KinScopeTransfer } from "./KinScopes.ts";

// What the writes to people, entries and chats ask of `KinScopes`, inside their own transactions.
// `KinScopes` names an entry's scope from Work's own facts, so it loads Work; Work's writers load
// this instead, and `KinScopes` only when one of them first writes.

const over = (sql: SqlClient.SqlClient) =>
  Effect.map(
    Effect.promise(() => import("./KinScopes.ts")),
    (scopes) => scopes.scopesOver(sql),
  );

export const liveScopes = (sql: SqlClient.SqlClient) => ({
  /** `KinScopes.syncMemberships`: who is in which scope, after a change to people or projects. */
  syncMemberships: (orgId: KinOrgId) =>
    Effect.flatMap(over(sql), (scopes) => scopes.syncMemberships(orgId)),
  /** `KinScopes.followRecordFacts`: these entries are in the scope they have by what they are now. */
  followRecordFacts: (orgId: KinOrgId, recordIds: ReadonlyArray<string>) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followRecordFacts(orgId, recordIds)),
  /** `KinScopes.followListFacts`: the same for every entry of these lists, or of the company. */
  followListFacts: (orgId: KinOrgId, lists?: ReadonlyArray<string>) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followListFacts(orgId, lists)),
  /** `KinScopes.turnReach`: the scopes a turn reads by, and who else reads where it answers. */
  turnReach: (
    orgId: KinOrgId,
    turn: {
      readonly people: ReadonlyArray<KinPersonId>;
      readonly chatIds: ReadonlyArray<string>;
    },
  ) => Effect.flatMap(over(sql), (scopes) => scopes.turnReach(orgId, turn)),
  /** `KinScopes.transferScope`: one chat, entry or file moved to another scope. */
  transferScope: (orgId: KinOrgId, actor: KinScopeActor, transfer: KinScopeTransfer) =>
    Effect.flatMap(over(sql), (scopes) => scopes.transferScope(orgId, actor, transfer)),
  /** `KinScopes.chatFactScope`: the scope this chat has by its kind, people and task now. */
  chatFactScope: (orgId: KinOrgId, chatId: string) =>
    Effect.flatMap(over(sql), (scopes) => scopes.chatFactScope(orgId, chatId)),
  /** `KinScopes.followChatFacts`: named when made, and again as its people change. */
  followChatFacts: (orgId: KinOrgId, chatId: string, before?: KinScopeId) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followChatFacts(orgId, chatId, before)),
});
