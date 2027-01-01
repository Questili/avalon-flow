import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import {
  AuthSessionId,
  IsoDateTime,
  AvalonTrimmedText,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";

/** Where a person's coding agent reaches their Spaces and chats, on the host their invite used. */
export const AVALON_TASKS_KEY_PATH = "/avalon/you/mcp";
export const AVALON_TASKS_KEY_LABEL_MAX_LENGTH = 60;

export const AvalonTasksKeyReach = Schema.Literals(["spaces", "everything"]);
export type AvalonTasksKeyReach = typeof AvalonTasksKeyReach.Type;

/** One coding-agent key as its holder and the owner see it; never its secret. */
export const AvalonTasksKey = Schema.Struct({
  sessionId: AuthSessionId,
  personId: AvalonPersonId,
  label: AvalonTrimmedText,
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  /** Whether the reader may remove it; absent from an older host. */
  canRevoke: Schema.optional(Schema.Boolean),
  reach: Schema.optional(AvalonTasksKeyReach),
  answerCards: Schema.optional(Schema.Boolean),
});
export type AvalonTasksKey = typeof AvalonTasksKey.Type;

/** A person makes a key for themself only; the caller's session decides who that is. */
export const AvalonTasksKeysIssueInput = Schema.Struct({
  orgId: AvalonOrgId,
  label: Schema.optional(
    AvalonTrimmedText.check(Schema.isMaxLength(AVALON_TASKS_KEY_LABEL_MAX_LENGTH)),
  ),
  reach: Schema.optional(AvalonTasksKeyReach),
  answerCards: Schema.optional(Schema.Boolean),
  /** The client will say when the key arrived (`avalon.people.received`). Absent from older clients. */
  untilSeen: Schema.optional(Schema.Literal(true)),
});
export type AvalonTasksKeysIssueInput = typeof AvalonTasksKeysIssueInput.Type;
/** The public address a coding agent anywhere reaches this host by, when the host knows one. */
const AvalonTasksKeyOrigin = TrimmedNonEmptyString.check(Schema.isMaxLength(2_000));

/** `secret` is shown this once; the host keeps no copy it could show again. */
export const AvalonTasksKeysIssueResult = Schema.Struct({
  key: AvalonTasksKey,
  secret: TrimmedNonEmptyString,
  path: Schema.Literal(AVALON_TASKS_KEY_PATH),
  origin: Schema.optional(AvalonTasksKeyOrigin),
  /** Present when the host waits for `avalon.people.received`: the key ends then without one. */
  unseenUntil: Schema.optional(IsoDateTime),
});
export type AvalonTasksKeysIssueResult = typeof AvalonTasksKeysIssueResult.Type;

/** The caller's own live keys, or, for the owner level, another person's. */
export const AvalonTasksKeysListInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: Schema.optional(AvalonPersonId),
});
export type AvalonTasksKeysListInput = typeof AvalonTasksKeysListInput.Type;
export const AvalonTasksKeysListResult = Schema.Struct({
  keys: Schema.Array(AvalonTasksKey),
  origin: Schema.optional(AvalonTasksKeyOrigin),
});
export type AvalonTasksKeysListResult = typeof AvalonTasksKeysListResult.Type;

export const AvalonTasksKeysRevokeInput = Schema.Struct({
  orgId: AvalonOrgId,
  sessionId: AuthSessionId,
});
export type AvalonTasksKeysRevokeInput = typeof AvalonTasksKeysRevokeInput.Type;
export const AvalonTasksKeysRevokeResult = Schema.Struct({ revoked: Schema.Boolean });
export type AvalonTasksKeysRevokeResult = typeof AvalonTasksKeysRevokeResult.Type;

const AVALON_TASKS_KEY_WS_METHODS = {
  issue: "avalon.tasksKeys.issue",
  list: "avalon.tasksKeys.list",
  revoke: "avalon.tasksKeys.revoke",
} as const;

const AvalonTasksKeyError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonTasksKeyRpcs = [
  Rpc.make(AVALON_TASKS_KEY_WS_METHODS.issue, {
    payload: AvalonTasksKeysIssueInput,
    success: AvalonTasksKeysIssueResult,
    error: AvalonTasksKeyError,
  }),
  Rpc.make(AVALON_TASKS_KEY_WS_METHODS.list, {
    payload: AvalonTasksKeysListInput,
    success: AvalonTasksKeysListResult,
    error: AvalonTasksKeyError,
  }),
  Rpc.make(AVALON_TASKS_KEY_WS_METHODS.revoke, {
    payload: AvalonTasksKeysRevokeInput,
    success: AvalonTasksKeysRevokeResult,
    error: AvalonTasksKeyError,
  }),
] as const;

// Made and managed from a person's own signed-in session, never with the key itself.
export const AVALON_TASKS_KEY_RPC_SCOPES = {
  [AVALON_TASKS_KEY_WS_METHODS.issue]: AuthAvalonChatScope,
  [AVALON_TASKS_KEY_WS_METHODS.list]: AuthAvalonChatScope,
  [AVALON_TASKS_KEY_WS_METHODS.revoke]: AuthAvalonChatScope,
} as const;
