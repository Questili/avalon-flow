import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, PositiveInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonChatId, AvalonMessageId, AvalonOrgId } from "./avalonChat.ts";
import { AvalonMemoryItemId, MemoryItemKind, MemoryTrust } from "./avalonLead.ts";

/** The widget `type` of the memory change cards earlier versions posted after a wake-up. */
export const AVALON_MEMORY_CHANGES_CARD = "memory_changes";

export const AvalonMemoryListInput = Schema.Struct({
  inspect: Schema.optional(Schema.Struct({ itemId: AvalonMemoryItemId, version: Schema.String })),
  orgId: AvalonOrgId,
  /** The items the owner forgot instead, newest last, for `restore`. */
  forgotten: Schema.optional(Schema.Boolean),
});
export type AvalonMemoryListInput = typeof AvalonMemoryListInput.Type;
/**
 * Who may know an item. `team` only by the owner's own authorisation (or a teammate's own words,
 * saved as theirs).
 */
export const AvalonMemoryVisibility = Schema.Literals(["only_owner", "team"]);
export type AvalonMemoryVisibility = typeof AvalonMemoryVisibility.Type;
/** One thing the leads remember, for the owner: who may know it, and who said it if a teammate did. */
export const AvalonMemoryListItem = Schema.Struct({
  itemId: AvalonMemoryItemId,
  kind: MemoryItemKind,
  title: Schema.String,
  /** What it says in a line or two, so the owner can decide without opening anything. */
  preview: Schema.optional(Schema.String),
  /** Only on an explicit, version-matched inspection by an owner. */
  fullText: Schema.optional(Schema.String),
  visibility: AvalonMemoryVisibility,
  from: Schema.NullOr(Schema.Struct({ name: Schema.String, chatName: Schema.String })),
  /**
   * Where it came from. `trust` agent is the lead's own inference. `saidAt` and `quote` are null
   * when no message is cited or the owner can no longer read it.
   */
  provenance: Schema.optional(
    Schema.Struct({
      saidBy: Schema.String,
      trust: MemoryTrust,
      recordedAt: Schema.String,
      saidAt: Schema.NullOr(Schema.String),
      quote: Schema.NullOr(Schema.String),
      /** The message to open it at, only while the viewer can open it now. Absent from older hosts. */
      message: Schema.optional(Schema.Struct({ chatId: AvalonChatId, messageId: AvalonMessageId })),
    }),
  ),
  /** Marks the words listed. Pass it back so a choice applies only if the item still reads so. */
  version: Schema.optional(Schema.String),
  /** Set when the item was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
});
export type AvalonMemoryListItem = typeof AvalonMemoryListItem.Type;
export const AvalonMemoryListResult = Schema.Struct({
  items: Schema.Array(AvalonMemoryListItem),
  /** Agents use what the team can know in chats with teammates. Absent from an older host. */
  teamMemory: Schema.optional(Schema.Boolean),
  /** The last nightly update that landed left this many new items out (it could not keep them as written); absent when it left none out, or none has landed. Absent from older hosts. */
  nightlyLeftOut: Schema.optional(Schema.Struct({ ownerDate: Schema.String, count: PositiveInt })),
});
export type AvalonMemoryListResult = typeof AvalonMemoryListResult.Type;

/** Keeping an item to the owner needs nothing more; letting the team know needs the words shown. */
export const AvalonMemorySetVisibilityInput = Schema.Union([
  Schema.Struct({
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    onlyOwner: Schema.Literal(true),
    version: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    onlyOwner: Schema.Literal(false),
    /** The listed `version`: refused, and nothing changes, if the item reads otherwise now. */
    version: Schema.String,
  }),
]);
export type AvalonMemorySetVisibilityInput = typeof AvalonMemorySetVisibilityInput.Type;
export const AvalonMemorySetVisibilityResult = Schema.Struct({ item: AvalonMemoryListItem });
export type AvalonMemorySetVisibilityResult = typeof AvalonMemorySetVisibilityResult.Type;

/**
 * The owner removes one item from what the leads remember. It is marked no longer true, never
 * deleted, so its history stays in the memory repo.
 */
export const AvalonMemoryForgetInput = Schema.Struct({
  orgId: AvalonOrgId,
  itemId: AvalonMemoryItemId,
});
export type AvalonMemoryForgetInput = typeof AvalonMemoryForgetInput.Type;
export const AvalonMemoryForgetResult = Schema.Struct({ itemId: AvalonMemoryItemId });
export type AvalonMemoryForgetResult = typeof AvalonMemoryForgetResult.Type;

/** The way back from `forget`: the item is true again, known to the owner only until they say. */
export const AvalonMemoryRestoreInput = Schema.Struct({
  orgId: AvalonOrgId,
  itemId: AvalonMemoryItemId,
});
export type AvalonMemoryRestoreInput = typeof AvalonMemoryRestoreInput.Type;
export const AvalonMemoryRestoreResult = Schema.Struct({ itemId: AvalonMemoryItemId });
export type AvalonMemoryRestoreResult = typeof AvalonMemoryRestoreResult.Type;

/** The owner's switch for team memory in chats with teammates, from the next turn. */
export const AvalonMemorySetTeamMemoryInput = Schema.Struct({
  orgId: AvalonOrgId,
  on: Schema.Boolean,
});
export type AvalonMemorySetTeamMemoryInput = typeof AvalonMemorySetTeamMemoryInput.Type;
export const AvalonMemorySetTeamMemoryResult = Schema.Struct({ teamMemory: Schema.Boolean });
export type AvalonMemorySetTeamMemoryResult = typeof AvalonMemorySetTeamMemoryResult.Type;

const AvalonRulesRevision = Schema.NullOr(
  Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
);

export const AvalonMemoryReadRulesInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonMemoryReadRulesInput = typeof AvalonMemoryReadRulesInput.Type;
export const AvalonMemorySaveRulesInput = Schema.Struct({
  orgId: AvalonOrgId,
  text: Schema.String,
  revision: AvalonRulesRevision,
});
export type AvalonMemorySaveRulesInput = typeof AvalonMemorySaveRulesInput.Type;
export const AvalonMemoryRules = Schema.Struct({
  text: Schema.String,
  revision: AvalonRulesRevision,
  changedAt: Schema.NullOr(IsoDateTime),
  changedBy: Schema.NullOr(Schema.String),
  lastSyncedAt: Schema.NullOr(IsoDateTime),
});
export type AvalonMemoryRules = typeof AvalonMemoryRules.Type;

export class AvalonMemoryRulesChanged extends Schema.TaggedError<AvalonMemoryRulesChanged>()(
  "AvalonMemoryRulesChanged",
  {
    message: Schema.String,
    current: AvalonMemoryRules,
  },
) {}

export class AvalonMemoryRulesPairAgain extends Schema.TaggedError<AvalonMemoryRulesPairAgain>()(
  "AvalonMemoryRulesPairAgain",
  { message: Schema.String },
) {}

export class AvalonMemoryRulesTooLarge extends Schema.TaggedError<AvalonMemoryRulesTooLarge>()(
  "AvalonMemoryRulesTooLarge",
  {
    message: Schema.String,
    revision: AvalonRulesRevision,
    sizeBytes: NonNegativeInt,
    maxBytes: NonNegativeInt,
  },
) {}

const AVALON_MEMORY_WS_METHODS = {
  list: "avalon.memory.list",
  setVisibility: "avalon.memory.setVisibility",
  forget: "avalon.memory.forget",
  restore: "avalon.memory.restore",
  setTeamMemory: "avalon.memory.setTeamMemory",
  readRules: "avalon.memory.readRules",
  saveRules: "avalon.memory.saveRules",
} as const;

// Owner of the lead only, on the server; the scope gates the client's button.
export const AvalonMemoryRpcs = [
  Rpc.make(AVALON_MEMORY_WS_METHODS.list, {
    payload: AvalonMemoryListInput,
    success: AvalonMemoryListResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.setVisibility, {
    payload: AvalonMemorySetVisibilityInput,
    success: AvalonMemorySetVisibilityResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.forget, {
    payload: AvalonMemoryForgetInput,
    success: AvalonMemoryForgetResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.restore, {
    payload: AvalonMemoryRestoreInput,
    success: AvalonMemoryRestoreResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.setTeamMemory, {
    payload: AvalonMemorySetTeamMemoryInput,
    success: AvalonMemorySetTeamMemoryResult,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.readRules, {
    payload: AvalonMemoryReadRulesInput,
    success: AvalonMemoryRules,
    error: Schema.Union([
      AvalonChatError,
      EnvironmentAuthorizationError,
      AvalonMemoryRulesPairAgain,
      AvalonMemoryRulesTooLarge,
    ]),
  }),
  Rpc.make(AVALON_MEMORY_WS_METHODS.saveRules, {
    payload: AvalonMemorySaveRulesInput,
    success: AvalonMemoryRules,
    error: Schema.Union([
      AvalonMemoryRulesChanged,
      AvalonChatError,
      EnvironmentAuthorizationError,
      AvalonMemoryRulesPairAgain,
      AvalonMemoryRulesTooLarge,
    ]),
  }),
] as const;

export const AVALON_MEMORY_RPC_SCOPES = {
  // What the leads remember is the owner's, and who may know it is an owner setting.
  [AVALON_MEMORY_WS_METHODS.list]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.setVisibility]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.forget]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.restore]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.setTeamMemory]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.readRules]: AuthAvalonChatScope,
  [AVALON_MEMORY_WS_METHODS.saveRules]: AuthAvalonChatScope,
} as const;
