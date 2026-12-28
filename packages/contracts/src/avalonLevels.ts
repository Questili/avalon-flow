import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { AvalonActionId } from "./avalonApprovals.ts";
import { AvalonAgentId, AvalonChatError, AvalonChatId, AvalonOrgId } from "./avalonChat.ts";
import { CanonicalUtcTimestamp, AvalonLevel } from "./avalonLead.ts";

export const AvalonLevelsView = Schema.Struct({
  canRestore: Schema.optional(Schema.Boolean),
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  level: AvalonLevel,
  levelSince: Schema.toEncoded(CanonicalUtcTimestamp),
  chats: Schema.Array(
    Schema.Struct({
      chatId: AvalonChatId,
      level: AvalonLevel,
      levelSince: Schema.toEncoded(CanonicalUtcTimestamp),
    }),
  ),
  /** Open `set_level` requests for this lead, waiting on the owner's signature or the executor. */
  pendingRaises: Schema.Array(
    Schema.Struct({
      actionId: AvalonActionId,
      chatId: Schema.NullOr(AvalonChatId),
      level: AvalonLevel,
      state: Schema.Literals(["awaiting_approval", "approved", "executing"]),
    }),
  ),
});
export type AvalonLevelsView = typeof AvalonLevelsView.Type;

const LeadRef = { orgId: AvalonOrgId, agentId: AvalonAgentId };
export const AvalonLevelsGetInput = Schema.Struct(LeadRef);
export type AvalonLevelsGetInput = typeof AvalonLevelsGetInput.Type;
/** Without `chatId` it sets the lead's own level; with one, that chat's cap. */
export const AvalonLevelsSetInput = Schema.Struct({
  ...LeadRef,
  chatId: Schema.optional(AvalonChatId),
  level: AvalonLevel,
});
export type AvalonLevelsSetInput = typeof AvalonLevelsSetInput.Type;
/** The retired raise method accepts only explicit confirmation of a particular lowered chat. */
export const AvalonLevelsRestoreInput = Schema.Struct({
  ...LeadRef,
  chatId: AvalonChatId,
  levelSince: Schema.toEncoded(CanonicalUtcTimestamp),
  confirmed: Schema.Literal(true),
});
export type AvalonLevelsRestoreInput = typeof AvalonLevelsRestoreInput.Type;

const AVALON_LEVEL_WS_METHODS = {
  get: "avalon.levels.get",
  lower: "avalon.levels.lower",
  raise: "avalon.levels.raise",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// No RPC grants a level above the chat's inherited permissions.
export const AvalonLevelRpcs = [
  Rpc.make(AVALON_LEVEL_WS_METHODS.get, {
    payload: AvalonLevelsGetInput,
    success: AvalonLevelsView,
    error,
  }),
  Rpc.make(AVALON_LEVEL_WS_METHODS.lower, {
    payload: AvalonLevelsSetInput,
    success: AvalonLevelsView,
    error,
  }),
  Rpc.make(AVALON_LEVEL_WS_METHODS.raise, {
    payload: AvalonLevelsRestoreInput,
    success: AvalonLevelsView,
    error,
  }),
] as const;

export const AVALON_LEVEL_RPC_SCOPES = {
  [AVALON_LEVEL_WS_METHODS.get]: AuthAvalonChatScope,
  // Levels are the lead's permissions, set like its budget.
  [AVALON_LEVEL_WS_METHODS.lower]: AuthAvalonChatScope,
  [AVALON_LEVEL_WS_METHODS.raise]: AuthAvalonChatScope,
} as const;
