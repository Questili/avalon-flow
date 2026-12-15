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
  "tool.outside_work",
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
  "bill.mail_skipped",
  "cap.bill_senders",
] as const;
export type KinBlockRuleId = (typeof KIN_BLOCK_RULE_IDS)[number];

export const KIN_BLOCK_NO_TURN_GATES = [
  "tool.review",
  "tool.bills",
  "tool.approved",
  "tool.shared",
  "tool.outside",
  "tool.shared.money_in_check",
  "tool.outside.schedule",
  "tool.outside.own_message",
  "cap.daily_task",
  "tool.section",
  "tool.triage",
] as const;
/** Recorded beside the blocks but not refusals: kept out of the "Top blocks" ranking. */
export const KIN_BLOCK_NOTE_RULES = [
  "memory.claim",
] as const satisfies ReadonlyArray<KinBlockRuleId>;
export const KIN_BLOCK_SECTION_IDS = ["clients", "deals", "money", "invoices", "docs"] as const;
const sections = KIN_BLOCK_SECTION_IDS.flatMap((id) => [`${id}.off`, `${id}.row`] as const);
export const KIN_BLOCK_DETAIL_CODES = {
  role: ["owner_level", "org_owner", "org_owner_co_owner"],
  "tool.approved": [
    "approved_only",
    "already_written",
    "post_first",
    "one_entry",
    "approved_words",
    "approved_mail_words",
    "approved_entry_words",
    "approved_caption_words",
  ],
  "tool.triage": ["issue_only", "unbound_comment", "delegate_refused"],
  "tool.section": ["lookup_failed", ...sections],
  "tool.no_turn": [...KIN_BLOCK_NO_TURN_GATES, "worker"],
  "tool.shared": ["shared", "money_in_check"],
  "tool.outside": ["connected_text", "schedule", "own_message"],
  "tool.private": ["put_to_owner", "mailbox_memory", "privacy_check_failed", "delegated_mailbox"],
  "tool.private_repo": ["this_chat", "named_person"],
  "tool.outside_work": [
    "thread",
    "move",
    "config",
    "browser_profile",
    "ended_thread",
    "host_space",
    "pull_request_guide",
  ],
  "tool.helper_model": ["model_not_allowed", "model_check_failed"],
  "session.other": ["unclassified"],
  "session.review": ["review_search", "shared_session", "no_reason"],
  "session.bills": ["bills_only", "no_reason"],
  "session.triage": ["issue_only", "no_reason"],
  "session.shared": ["shared_session", "no_reason"],
  "hold.quiet": ["silent", "relay_delivery", "relay_waiting", "recipient_not_signed_in"],
  "hold.off": ["silent", "relay_delivery", "relay_waiting", "recipient_not_signed_in"],
  "hold.away": ["silent", "relay_delivery", "relay_waiting", "recipient_not_signed_in"],
  "hold.scheduled": ["silent", "relay_delivery", "recipient_not_signed_in"],
  "hold.check_in": ["check_in_notice"],
  "cap.daily": ["reset", "expired_tap", "silent"],
  "cap.daily_teammates": ["reset", "expired_tap", "silent"],
  "cap.teammate_turns": ["notice_direct", "notice_group", "silent"],
  "cap.mail_rule": ["first_notice", "silent"],
  "bill.mail_skipped": [
    "sender_failed",
    "not_approved",
    "unverified",
    "same_mail",
    "gone",
    "removed",
    "no_parts",
  ],
} as const satisfies Partial<Record<KinBlockRuleId, ReadonlyArray<string>>>;

export type KinBlockDetail =
  (typeof KIN_BLOCK_DETAIL_CODES)[keyof typeof KIN_BLOCK_DETAIL_CODES][number];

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
  detail: Schema.optionalKey(Schema.NullOr(Code)),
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

/** Newest first. A direct chat association takes priority over historical turn linkage. */
export const KinBlocksRecentInput = Schema.Struct({
  orgId: KinOrgId,
  days: KinBlocksDays,
  rule: Schema.optionalKey(Code),
  attempted: Schema.optionalKey(Code),
  place: Schema.optionalKey(Code),
  detail: Schema.optionalKey(Schema.NullOr(Code)),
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
  chatId: Schema.optionalKey(Schema.NullOr(KinChatId)),
  detail: Schema.optionalKey(Schema.NullOr(Code)),
  releaseAt: Schema.optionalKey(Schema.NullOr(CanonicalUtcTimestamp)),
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
