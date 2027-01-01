import { cutText } from "../text.ts";
import type { AvalonTroubleCause } from "@t3tools/contracts/avalonHostCare";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";

import { outOfCredit, setupFailure } from "../reply/classify.ts";

// ENOSPC and EDQUOT as Node reports them on Linux; an errno Node has no name for keeps only the number.
const SPACE_ERRNOS: ReadonlySet<unknown> = new Set([-28, -122]);
const SPACE_CODES: ReadonlySet<unknown> = new Set(["ENOSPC", "EDQUOT"]);
const NETWORK_CODES: ReadonlySet<unknown> = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);
const STORAGE_FULL = /\bdatabase or disk is full\b/i;
// A provider's own text for a full disk, from the program it runs ("os error 28" is Rust's).
const SPACE_TEXT =
  /\bENOSPC\b|\bEDQUOT\b|no space left on device|disk quota exceeded|os error (?:28|122)\b/i;
const OVERLOADED = /^api_error_(?:5\d\d)$/;
const SIGNIN_CODES: ReadonlySet<string> = new Set([
  "authentication_failed",
  "api_error_401",
  "unauthorized",
  "unauthenticated",
  "providerautherror",
  "auth_required",
]);
const ACCESS_CODES: ReadonlySet<string> = new Set([
  "api_error_403",
  "forbidden",
  "permission_denied",
]);
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "internal",
  "unavailable",
  "deadline_exceeded",
  "overloaded",
  "server_error",
  "service_unavailable",
  "bad_gateway",
  "gateway_timeout",
  "internalservererror",
  "serveroverloaded",
  "httpconnectionfailed",
  "responsestreamdisconnected",
  "responsestreamconnectionfailed",
  "responsetoomanyfailedattempts",
]);
const HTTP_401_TEXT =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?(?:\s+(?:status(?:\s+code)?|error))?|status(?:\s+code)?|status_code|http_status|response\s+status|api\s+error)\s*[:=]?\s*401\b|\b401\s+unauthorized\b|\b(?:invalid|incorrect)\s+api\s+key\b|\bauthentication[_ ]failed\b|\bauthentication\s+required\b|\bnot\s+authenticated\b|\bunauthenticated\b|\bre-authenticate\b)/i;
const HTTP_403_TEXT =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?(?:\s+(?:status(?:\s+code)?|error))?|status(?:\s+code)?|status_code|http_status|response\s+status|api\s+error)\s*[:=]?\s*403\b|\b403\s+forbidden\b|\bpermission_denied\b)/i;
const HTTP_5XX_TEXT =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?(?:\s+(?:status(?:\s+code)?|error))?|status(?:\s+code)?|status_code|http_status|response\s+status|api\s+error|server\s+error)\s*[:=]?\s*5\d\d\b|\b5(?:0[0234]|29)\s+(?:internal\s+server\s+error|bad\s+gateway|service\s+unavailable|gateway\s+timeout|overloaded)\b|\b(?:bad\s+gateway|service\s+unavailable|gateway\s+timeout|internal\s+server\s+error|temporarily\s+unavailable|server(?:\s+is)?\s+overloaded|overloaded_error)\b)/i;

const PROVIDER_CLASSES: ReadonlySet<unknown> = new Set([
  "usage_limit",
  "provider_error",
  "transport_error",
  "permission_error",
  "validation_error",
  "unknown",
]);
const isProviderFailure = (value: object): value is OrchestrationV2ProviderFailure =>
  "class" in value &&
  PROVIDER_CLASSES.has(value.class) &&
  "message" in value &&
  typeof value.message === "string";

const ofProvider = (failure: OrchestrationV2ProviderFailure): AvalonTroubleCause | undefined => {
  if (SPACE_TEXT.test(failure.message)) return "space";
  if (outOfCredit(failure)) return "no_credit";
  const setup = setupFailure(failure);
  if (setup !== null) return setup;
  if (failure.class === "usage_limit") return "usage_limit";
  if (failure.class === "validation_error") return undefined;
  const code = failure.code?.trim().toLowerCase() ?? "";
  if (SIGNIN_CODES.has(code) || /^401\b/.test(code) || HTTP_401_TEXT.test(failure.message))
    return "signin";
  if (ACCESS_CODES.has(code) || /^403\b/.test(code) || HTTP_403_TEXT.test(failure.message))
    return "access";
  if (
    failure.class === "transport_error" ||
    (failure.code !== null && OVERLOADED.test(failure.code)) ||
    TRANSIENT_CODES.has(code) ||
    /^5\d\d\b/.test(code) ||
    HTTP_5XX_TEXT.test(failure.message)
  )
    return "unreachable";
  return undefined;
};

/**
 * Why a wake-up failed, read from the failure's own chain: an Effect `Cause`, its fail and die
 * reasons, and their `cause` / `reason` / `error` fields, or a provider's failure. The first
 * cause found wins, except that a full disk anywhere wins over everything: it is what to fix.
 */
export function troubleCause(failure: unknown): AvalonTroubleCause {
  const seen = new Set<object>();
  let found: AvalonTroubleCause | undefined;
  const visit = (value: unknown): boolean => {
    if (typeof value !== "object" || value === null || seen.has(value)) return false;
    seen.add(value);
    if (Cause.isCause(value))
      return value.reasons.some((reason) =>
        Cause.isFailReason(reason)
          ? visit(reason.error)
          : Cause.isDieReason(reason) && visit(reason.defect),
      );
    if ("errno" in value && SPACE_ERRNOS.has(value.errno)) return true;
    if ("code" in value && SPACE_CODES.has(value.code)) return true;
    // SQLite's own words when its database or the disk under it is full.
    if ("message" in value && typeof value.message === "string" && STORAGE_FULL.test(value.message))
      return true;
    if (isProviderFailure(value)) {
      const cause = ofProvider(value);
      if (cause === "space") return true;
      found ??= cause;
    }
    if ("_tag" in value && value._tag === "MemoryCheckoutInvalid") found ??= "memory";
    if ("_tag" in value && value._tag === "AvalonCompanyKeyNeeded") found ??= "company_key";
    if ("code" in value && NETWORK_CODES.has(value.code)) found ??= "unreachable";
    return (
      ("cause" in value && visit(value.cause)) ||
      ("reason" in value && visit(value.reason)) ||
      ("error" in value && visit(value.error)) ||
      ("failure" in value && visit(value.failure))
    );
  };
  return visit(failure) ? "space" : (found ?? "unknown");
}

/** Causes Avalon waits out with the turns held: they come back without anyone retyping anything. */
export const HELD_CAUSES: ReadonlySet<AvalonTroubleCause> = new Set([
  "space",
  "signin",
  "company_key",
  "no_credit",
  "access",
  "model",
  "program",
  "usage_limit",
  "unreachable",
  "memory",
]);

/**
 * The failure that ended a run from `rootRunId` on, if one did: the last failed error item's.
 * A retry the provider recovered from leaves its error item `completed`: it ended nothing.
 */
export function providerFailureIn(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
  rootRunId: RunId,
): OrchestrationV2ProviderFailure | null {
  const root = projection.runs.find((run) => run.id === rootRunId);
  if (root === undefined) return null;
  const runs = new Set(
    projection.runs.filter((run) => run.ordinal >= root.ordinal).map((run) => run.id),
  );
  let last: OrchestrationV2ProviderFailure | null = null;
  for (const item of projection.turnItems) {
    if (item.type !== "error" || item.status !== "failed") continue;
    if (item.runId === null || !runs.has(item.runId)) continue;
    last = item.failure;
  }
  return last;
}

/** When the provider said its usage limit resets, if it did. */
export const providerResetAt = (failure: unknown) =>
  typeof failure === "object" &&
  failure !== null &&
  isProviderFailure(failure) &&
  typeof failure.resetAt === "string"
    ? failure.resetAt
    : undefined;

const MAX_DETAIL = 300;
/** The failure's own short line, for a person to copy to whoever helps them. */
export function troubleDetail(failure: unknown): string | undefined {
  const seen = new Set<object>();
  const find = (value: unknown): string | undefined => {
    if (typeof value === "string") return value.trim() === "" ? undefined : value;
    if (typeof value !== "object" || value === null || seen.has(value)) return undefined;
    seen.add(value);
    if (Cause.isCause(value)) {
      for (const reason of value.reasons) {
        const line = Cause.isFailReason(reason)
          ? find(reason.error)
          : Cause.isDieReason(reason)
            ? find(reason.defect)
            : undefined;
        if (line !== undefined) return line;
      }
      return undefined;
    }
    const tag = "_tag" in value && typeof value._tag === "string" ? value._tag : undefined;
    const message =
      "message" in value && typeof value.message === "string" && value.message.trim() !== ""
        ? value.message
        : undefined;
    const inner =
      ("cause" in value ? find(value.cause) : undefined) ??
      ("error" in value ? find(value.error) : undefined);
    const own = message ?? tag;
    if (own === undefined) return inner;
    return inner === undefined || own.includes(inner) ? own : `${own}: ${inner}`;
  };
  const line = find(failure)?.split("\n")[0]?.trim();
  if (line === undefined || line === "") return undefined;
  return cutText(line, MAX_DETAIL);
}
