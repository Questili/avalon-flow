import type { AvalonOrgId, AvalonPersonId, AvalonScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { AvalonScopeActor, AvalonScopeTransfer } from "./AvalonScopes.ts";

// What the writes to people, docs, chats and Spaces ask of `AvalonScopes`, inside their own
// transactions. `AvalonScopes` asks the Spaces who opens a record, so it loads them; those writers
// load this instead, and `AvalonScopes` only when one of them first writes.

const over = (sql: SqlClient.SqlClient) =>
  Effect.map(
    Effect.promise(() => import("./AvalonScopes.ts")),
    (scopes) => scopes.scopesOver(sql),
  );

export const liveScopes = (sql: SqlClient.SqlClient) => ({
  /** `AvalonScopes.syncMemberships`: who is in which scope, after a change to people or projects. */
  syncMemberships: (orgId: AvalonOrgId) =>
    Effect.flatMap(over(sql), (scopes) => scopes.syncMemberships(orgId)),
  /** `AvalonScopes.followDocFacts`: these docs are in the scope they have by what they are now. */
  followDocFacts: (orgId: AvalonOrgId, recordIds: ReadonlyArray<string>) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followDocFacts(orgId, recordIds)),
  /** `AvalonScopes.followRecords`: who opens these records of a Space, or every one filed under. */
  followRecords: (orgId: AvalonOrgId, records?: ReadonlyArray<string>) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followRecords(orgId, records)),
  /** `AvalonScopes.openWithRecord`: a folder is made for this record, so its scope says who opens it. */
  openWithRecord: (orgId: AvalonOrgId, record: string) =>
    Effect.flatMap(over(sql), (scopes) => scopes.openWithRecord(orgId, record)),
  /** `AvalonScopes.turnReach`: the scopes a turn reads by, and who else reads where it answers. */
  turnReach: (
    orgId: AvalonOrgId,
    turn: {
      readonly people: ReadonlyArray<AvalonPersonId>;
      readonly chatIds: ReadonlyArray<string>;
    },
  ) => Effect.flatMap(over(sql), (scopes) => scopes.turnReach(orgId, turn)),
  /** `AvalonScopes.transferScope`: one chat, entry or file moved to another scope. */
  transferScope: (orgId: AvalonOrgId, actor: AvalonScopeActor, transfer: AvalonScopeTransfer) =>
    Effect.flatMap(over(sql), (scopes) => scopes.transferScope(orgId, actor, transfer)),
  /** `AvalonScopes.chatFactScope`: the scope this chat has by its kind, people and task now. */
  chatFactScope: (orgId: AvalonOrgId, chatId: string) =>
    Effect.flatMap(over(sql), (scopes) => scopes.chatFactScope(orgId, chatId)),
  /** `AvalonScopes.followChatFacts`: named when made, and again as its people change. */
  followChatFacts: (orgId: AvalonOrgId, chatId: string, before?: AvalonScopeId) =>
    Effect.flatMap(over(sql), (scopes) => scopes.followChatFacts(orgId, chatId, before)),
});
