import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt, PositiveInt } from "./baseSchemas.ts";
import {
  KinAgentId,
  KinChatError,
  KinChatId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
} from "./kinChat.ts";
import { CanonicalUtcTimestamp } from "./kinLead.ts";

export const KIN_BLOCK_RULE_IDS = [
  "session.none",
  "session.approved",
  "session.aborted",
  "session.shared",
  "session.answer",
  "session.outside",
  "session.bills",
  "session.triage",
  "session.review",
  "session.other",
  "tool.other_machine",
  "tool.review",
  "tool.bills",
  "tool.approved",
  "tool.shared",
  "tool.private_repo",
  "tool.outside",
  "tool.private",
  "tool.helper_model",
  "tool.section",
  "tool.triage",
  "tool.no_turn",
  "tool.worker",
  "cap.daily_task",
  "role",
  "hold.quiet",
  "hold.off",
  "hold.away",
  "cap.daily",
  "cap.daily_teammates",
  "tool.hidden",
  "hold.scheduled",
  "hold.check_in",
  "hold.turn_hours",
  "wake.reach",
  "cap.teammate_turns",
  "reply.quiet",
  "reply.skipped",
  "level.post",
  "level.private_destination",
  "level.audience_moved",
  "level.shared_destination",
  "level.shared_read",
  "level.private_read",
  "level.outside_ask",
  "level.unreadable",
  "floor.not_granted",
  "floor.notice_limit",
  "memory.claim",
  "memory.claims_only",
  "memory.secret",
  "memory.private",
  "memory.limit",
  "cap.mail_rule",
  "mail.rule_paused",
] as const;
export type KinBlockRuleId = (typeof KIN_BLOCK_RULE_IDS)[number];

/** How far back a block read looks: the host keeps a week. */
export const KinBlocksDays = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }));
export type KinBlocksDays = typeof KinBlocksDays.Type;

/** Stored ids and kinds, as the host recorded them (`blocks/KinBlocks.ts`); no message text. */
const Code = KinTrimmedText.check(Schema.isMaxLength(200));

export const KinBlocksTopInput = Schema.Struct({ orgId: KinOrgId, days: KinBlocksDays });
export type KinBlocksTopInput = typeof KinBlocksTopInput.Type;

export const KinBlockGroup = Schema.Struct({
  rule: Code,
  attempted: Code,
  place: Code,
  count: PositiveInt,
});
export type KinBlockGroup = typeof KinBlockGroup.Type;

export const KinBlocksTopResult = Schema.Struct({
  groups: Schema.Array(KinBlockGroup).check(Schema.isMaxLength(500)),
});
export type KinBlocksTopResult = typeof KinBlocksTopResult.Type;

/** Where the next page starts: the last row's time (epoch ms) and its place in the table. */
export const KinBlocksCursor = Schema.Struct({ at: NonNegativeInt, seq: PositiveInt });
export type KinBlocksCursor = typeof KinBlocksCursor.Type;

export const KIN_BLOCKS_PAGE_MAX = 100;

/**
 * Newest first. `chatId` keeps blocks of turns asked in that chat or that replied in it; a block
 * with no turn (a person's own request, some holds) never matches a chat.
 */
export const KinBlocksRecentInput = Schema.Struct({
  orgId: KinOrgId,
  days: KinBlocksDays,
  rule: Schema.optionalKey(Code),
  attempted: Schema.optionalKey(Code),
  place: Schema.optionalKey(Code),
  chatId: Schema.optionalKey(KinChatId),
  wakeupId: Schema.optionalKey(KinWakeupId),
  before: Schema.optionalKey(KinBlocksCursor),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: KIN_BLOCKS_PAGE_MAX })),
  ),
});
export type KinBlocksRecentInput = typeof KinBlocksRecentInput.Type;

const Name = KinTrimmedText.check(Schema.isMaxLength(200));

export const KinBlock = Schema.Struct({
  seq: PositiveInt,
  at: CanonicalUtcTimestamp,
  rule: Code,
  attempted: Code,
  place: Code,
  agent: Schema.NullOr(Schema.Struct({ agentId: KinAgentId, name: Schema.NullOr(Name) })),
  person: Schema.NullOr(Schema.Struct({ personId: KinPersonId, name: Schema.NullOr(Name) })),
  wakeupId: Schema.NullOr(KinWakeupId),
});
export type KinBlock = typeof KinBlock.Type;

export const KinBlocksRecentResult = Schema.Struct({
  blocks: Schema.Array(KinBlock).check(Schema.isMaxLength(KIN_BLOCKS_PAGE_MAX)),
  next: Schema.NullOr(KinBlocksCursor),
});
export type KinBlocksRecentResult = typeof KinBlocksRecentResult.Type;

const KIN_BLOCKS_WS_METHODS = {
  top: "kin.blocks.top",
  recent: "kin.blocks.recent",
} as const;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

/** The developer panel's reads of the host's block records, for the owner and co-owners. */
export const KinBlocksRpcs = [
  Rpc.make(KIN_BLOCKS_WS_METHODS.top, {
    payload: KinBlocksTopInput,
    success: KinBlocksTopResult,
    error,
  }),
  Rpc.make(KIN_BLOCKS_WS_METHODS.recent, {
    payload: KinBlocksRecentInput,
    success: KinBlocksRecentResult,
    error,
  }),
] as const;

export const KIN_BLOCKS_RPC_SCOPES = {
  [KIN_BLOCKS_WS_METHODS.top]: AuthKinChatScope,
  [KIN_BLOCKS_WS_METHODS.recent]: AuthKinChatScope,
} as const;
