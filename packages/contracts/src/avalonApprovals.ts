import { STORED_ID } from "./avalonStoredIds.ts";
import * as Schema from "effect/Schema";

import { type AuthEnvironmentScope } from "./auth.ts";
import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonTrimmedText,
} from "./avalonChat.ts";
import { CanonicalUtcTimestamp, AvalonLevel } from "./avalonLead.ts";

/** The merge methods GitHub's merge API takes; a signed grant names one of these. */
export const AvalonMergeMethod = Schema.Literals(["merge", "squash", "rebase"]);
export type AvalonMergeMethod = typeof AvalonMergeMethod.Type;

const pattern = (regex: RegExp, expected: string) =>
  Schema.String.check(Schema.makeFilter((value: string) => regex.test(value), { expected }));

export const Hex64 = pattern(/^[0-9a-f]{64}$/, "64 lowercase hex characters");
export type Hex64 = typeof Hex64.Type;
export const Sha40 = pattern(/^[0-9a-f]{40}$/, "a 40-character lowercase commit SHA");
export type Sha40 = typeof Sha40.Type;
export const RepoSlug = pattern(
  /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/,
  "an owner/name repository slug",
);
export type RepoSlug = typeof RepoSlug.Type;
// The approval key refuses to show anything outside this set (approvals spec section 5),
// so the server refuses it before a card exists.
const SHOWN_PATH = /^[A-Za-z0-9._/+-]{1,255}$/;
// Downstream code builds GitHub URLs and file paths from these, so no segment may climb or be empty.
const segmentsOf = (value: string) => value.split("/");
// git check-ref-format: no empty, dot-led or `.lock` component, no `..`, no trailing dot.
const isRefName = (value: string) =>
  !value.includes("..") &&
  !value.endsWith(".") &&
  segmentsOf(value).every(
    (part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"),
  );
const isRelativePath = (value: string) =>
  segmentsOf(value).every((part) => part !== "" && part !== "." && part !== "..");
export const BranchName = pattern(
  SHOWN_PATH,
  "a branch name of letters, digits and . _ - / +",
).check(Schema.makeFilter(isRefName, { expected: "a valid git branch name" }));
export type BranchName = typeof BranchName.Type;
export const AvalonContentPath = pattern(
  SHOWN_PATH,
  "a path of letters, digits and . _ - / +",
).check(
  Schema.makeFilter(isRelativePath, { expected: "a relative path without . or .. segments" }),
);
export type AvalonContentPath = typeof AvalonContentPath.Type;
/** RFC 7638 SHA-256 thumbprint of a P-256 JWK, base64url without padding. */
export const AvalonKeyThumbprint = pattern(/^[A-Za-z0-9_-]{43}$/, "a base64url JWK thumbprint");
export type AvalonKeyThumbprint = typeof AvalonKeyThumbprint.Type;
// Ids the phone shows in a prompt take only the device's id characters (§5).
const shownId = Schema.makeFilter((value: string) => /^[A-Za-z0-9._-]+$/.test(value), {
  expected: "an id of letters, digits and . _ -",
});
const Base64UrlString = pattern(/^[A-Za-z0-9_-]+$/, "unpadded base64url");

export const AvalonActionId = avalonEntityId("AvalonActionId");
export type AvalonActionId = typeof AvalonActionId.Type;
export const AvalonGrantId = avalonEntityId("AvalonGrantId");
export type AvalonGrantId = typeof AvalonGrantId.Type;

export const AvalonActionClass = Schema.Literals(["read", "talk", "work", "privileged"]);
export type AvalonActionClass = typeof AvalonActionClass.Type;

export const AvalonActionKind = Schema.Literals([
  "merge_pull_request",
  "delete_branch",
  "set_level",
  "change_rules",
  "memory_purge",
  "register_approver_key",
  "deploy",
  "release",
  "spend",
  "use_secret",
  "set_delegation",
  "set_next_of_kin",
  "admit_outside_agent",
]);
export type AvalonActionKind = typeof AvalonActionKind.Type;

export const AvalonActionTarget = Schema.Union([
  Schema.TaggedStruct("pull_request", {
    host: Schema.Literal("github.com"),
    repo: RepoSlug,
    number: PositiveInt,
    mergeMethod: AvalonMergeMethod,
    deleteBranchAfter: Schema.Boolean,
  }),
  Schema.TaggedStruct("branch", {
    host: Schema.Literal("github.com"),
    repo: RepoSlug,
    ref: BranchName,
  }),
  Schema.TaggedStruct("content", { path: AvalonContentPath, sha256: Hex64 }),
  Schema.TaggedStruct("level", {
    agentId: AvalonAgentId.check(shownId),
    chatId: Schema.optional(AvalonChatId.check(shownId)),
    level: AvalonLevel,
  }),
  // Only an attested hardware key can be activated, so a grant never targets any other (§4).
  Schema.TaggedStruct("device_key", {
    thumbprint: AvalonKeyThumbprint,
    hardware: Schema.Literals(["secure_enclave", "strongbox", "tee"]),
    attested: Schema.Literal(true),
  }),
]);
export type AvalonActionTarget = typeof AvalonActionTarget.Type;

/** The target each kind takes. Kinds missing here have no target yet and can't be requested. */
const AVALON_ACTION_TARGET_TAG = {
  merge_pull_request: "pull_request",
  delete_branch: "branch",
  set_level: "level",
  change_rules: "content",
  memory_purge: "content",
  register_approver_key: "device_key",
} as const satisfies Partial<Record<AvalonActionKind, AvalonActionTarget["_tag"]>>;

export const AvalonCheckRun = Schema.Struct({
  name: AvalonTrimmedText,
  required: Schema.Boolean,
  status: Schema.Literals(["passed", "failed", "pending", "skipped"]),
});
export type AvalonCheckRun = typeof AvalonCheckRun.Type;

export const AvalonProvenanceRole = Schema.Literals(["owner", "member", "guest", "none"]);
export type AvalonProvenanceRole = typeof AvalonProvenanceRole.Type;
export const AvalonHumanRef = Schema.Struct({ humanId: AvalonPersonId });
export type AvalonHumanRef = typeof AvalonHumanRef.Type;

export const AvalonProvenance = Schema.Struct({
  startedBy: Schema.Union([AvalonHumanRef, Schema.Literal("schedule"), Schema.Literal("github")]),
  startedByRole: AvalonProvenanceRole,
  chain: Schema.Array(
    Schema.Struct({
      kind: TrimmedNonEmptyString,
      id: TrimmedNonEmptyString,
      authorRole: AvalonProvenanceRole,
    }),
  ),
  /** Some event in the wake-up's batch is below owner, whichever event the lead cited. */
  ceilingBelowOwner: Schema.Boolean,
});
export type AvalonProvenance = typeof AvalonProvenance.Type;

// Phase 5 two-key approvals and phase 3 next of kin add members here, not a migration.
// 43 characters carry 258 bits; the last two must be zero, so a key has one spelling and one thumbprint.
const P256Coordinate = pattern(
  /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/,
  "a canonical base64url P-256 coordinate",
);
export const AvalonApproverPublicJwk = Schema.Struct({
  kty: Schema.Literal("EC"),
  crv: Schema.Literal("P-256"),
  x: P256Coordinate,
  y: P256Coordinate,
});
export type AvalonApproverPublicJwk = typeof AvalonApproverPublicJwk.Type;

const AVALON_GRANT_TYP = STORED_ID.grantType;
export const AVALON_GRANT_MAX_LIFETIME_SECONDS = 900;
export const AVALON_GRANT_MAX_CLOCK_SKEW_SECONDS = 300;

export const AvalonGrantHeader = Schema.Struct({
  typ: Schema.Literal(AVALON_GRANT_TYP),
  alg: Schema.Literal("ES256"),
  kid: AvalonKeyThumbprint,
});
export type AvalonGrantHeader = typeof AvalonGrantHeader.Type;

const SignedInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const AvalonGrantPayloadFields = {
  v: Schema.Literal(1),
  orgId: AvalonOrgId,
  actionId: AvalonActionId,
  revision: SignedInt,
  nonce: Base64UrlString,
  jti: Base64UrlString,
  kind: AvalonActionKind,
  targetDigest: Hex64,
  target: AvalonActionTarget,
  headSha: Schema.optional(Sha40),
  base: Schema.optional(BranchName),
  mergeMethod: Schema.optional(AvalonMergeMethod),
  approver: Schema.Struct({ humanId: AvalonPersonId, kid: AvalonKeyThumbprint }),
  decision: Schema.Literal("approve"),
  iat: SignedInt,
  exp: SignedInt,
};

type GrantFacts = {
  readonly kind: AvalonActionKind;
  readonly target: AvalonActionTarget;
  readonly headSha?: string | undefined;
  readonly base?: string | undefined;
  readonly mergeMethod?: string | undefined;
};

/** Field presence per grant kind. */
const grantFactsMatchKind = Schema.makeFilter(
  (grant: GrantFacts) => {
    const tag = (AVALON_ACTION_TARGET_TAG as Partial<Record<AvalonActionKind, string>>)[grant.kind];
    if (tag === undefined) return `kind ${grant.kind} can't be granted yet`;
    if (grant.target._tag !== tag) return `kind ${grant.kind} needs a ${tag} target`;
    const pinsHead = grant.kind === "merge_pull_request" || grant.kind === "delete_branch";
    if (pinsHead !== (grant.headSha !== undefined)) return "headSha presence doesn't match kind";
    const isMerge = grant.kind === "merge_pull_request";
    if (isMerge !== (grant.base !== undefined)) return "base presence doesn't match kind";
    if (isMerge !== (grant.mergeMethod !== undefined))
      return "mergeMethod presence doesn't match kind";
    if (grant.target._tag === "pull_request" && grant.mergeMethod !== grant.target.mergeMethod)
      return "mergeMethod differs from the target";
    return true;
  },
  { expected: "grant fields that match its kind" },
);

// The iat/exp windows are checked by `verifyAvalonGrant` so they fail as `time_window`.
export const AvalonGrantPayload =
  Schema.Struct(AvalonGrantPayloadFields).check(grantFactsMatchKind);
export type AvalonGrantPayload = typeof AvalonGrantPayload.Type;

export const AvalonGrantRejectionReason = Schema.Literals([
  "malformed",
  "unknown_key",
  "revoked_key",
  "bad_signature",
  "not_owner",
  "session_mismatch",
  "stale",
  "target_mismatch",
  "time_window",
  "head_moved",
  "replayed",
]);
export type AvalonGrantRejectionReason = typeof AvalonGrantRejectionReason.Type;

export const AvalonGrant = Schema.Struct({
  id: AvalonGrantId,
  orgId: AvalonOrgId,
  actionId: AvalonActionId,
  revision: NonNegativeInt,
  jti: Base64UrlString,
  approverHumanId: AvalonPersonId,
  keyThumbprint: AvalonKeyThumbprint,
  compact: Schema.String,
  iat: SignedInt,
  exp: SignedInt,
  acceptedAt: CanonicalUtcTimestamp,
  consumedAt: Schema.NullOr(CanonicalUtcTimestamp),
});
export type AvalonGrant = typeof AvalonGrant.Type;

// One approval card per action, so a client reads the action from a waiting item's widget id.
const AVALON_APPROVAL_WIDGET_PREFIX = STORED_ID.approval;
export const avalonApprovalWidgetId = (actionId: AvalonActionId): string =>
  `${AVALON_APPROVAL_WIDGET_PREFIX}${actionId}`;
export const AvalonApprovalsOrgInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonApprovalsOrgInput = typeof AvalonApprovalsOrgInput.Type;

export class AvalonApprovalError extends Schema.TaggedError<AvalonApprovalError>()(
  "AvalonApprovalError",
  {
    reason: Schema.Union([
      AvalonGrantRejectionReason,
      Schema.Literals([
        "not_found",
        "unavailable",
        "disabled",
        "invalid_state",
        "unsupported_kind",
        "not_a_lead",
        "bad_challenge",
        "unattested",
        "too_many_keys",
      ]),
    ]),
    message: Schema.String,
  },
) {}

export const AVALON_APPROVAL_WS_METHODS = {} as const;

export const AvalonApprovalRpcs = [] as const;

export const AVALON_APPROVAL_RPC_SCOPES = {} as const satisfies Record<
  (typeof AVALON_APPROVAL_WS_METHODS)[keyof typeof AVALON_APPROVAL_WS_METHODS],
  AuthEnvironmentScope
>;
