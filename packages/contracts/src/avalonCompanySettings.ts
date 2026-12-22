import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

const warning = {
  type: "percent_or_off",
  default: 80,
  floor: 50,
  ceiling: 95,
  whoMayChange: "handover:company",
  agentMayPropose: "percent_only",
} as const;

const warnings = {
  planWarnAtPercent: warning,
  dailyLimitWarnAtPercent: warning,
} as const;

const scheduledRunCap = {
  type: "integer",
  floor: 1,
  ceiling: 120,
  whoMayChange: "handover:company",
  agentMayPropose: "lower_only",
} as const;

const scheduledRunCaps = {
  scheduledRunMemberDailyCap: { ...scheduledRunCap, default: 20 },
  scheduledRunOwnerDailyCap: { ...scheduledRunCap, default: 60 },
} as const;

const milestoneLinking = Schema.Literals(["manual", "suggest", "automatic"]);
export const AVALON_COMPANY_SETTINGS = {
  ...warnings,
  ...scheduledRunCaps,
  milestoneLinking: {
    type: "choice",
    default: "suggest",
    whoMayChange: "handover:company",
    agentMayPropose: "never",
  },
} as const;

const AvalonWarningPercent = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: warning.floor, maximum: warning.ceiling })),
  Schema.Literal("off"),
]);
export type AvalonWarningPercent = typeof AvalonWarningPercent.Type;

const withDefault = ({ default: value }: typeof warning) =>
  AvalonWarningPercent.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

const AvalonScheduledRunCap = Schema.Int.check(
  Schema.isBetween({ minimum: scheduledRunCap.floor, maximum: scheduledRunCap.ceiling }),
);

export const AvalonCompanySettingsValues = Schema.Struct({
  ...Record.map(warnings, withDefault),
  milestoneLinking: Schema.optionalKey(milestoneLinking),
  // The cap reader supplies defaults. Unset caps stay absent in existing warning documents.
  ...Record.map(scheduledRunCaps, () => Schema.optionalKey(AvalonScheduledRunCap)),
});
export type AvalonCompanySettingsKey = keyof typeof AVALON_COMPANY_SETTINGS;
export const AVALON_COMPANY_SETTINGS_DEFAULTS = Record.map(
  warnings,
  (setting) => setting.default,
) satisfies typeof AvalonCompanySettingsValues.Type;

const AvalonCompanySettingsRevision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const AvalonCompanySettingsGetInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCompanySettingsGetInput = typeof AvalonCompanySettingsGetInput.Type;
const revisionedOrg = { orgId: AvalonOrgId, rev: AvalonCompanySettingsRevision };
const AvalonCompanySettingsSetInput = Schema.Union([
  Schema.Struct({
    ...revisionedOrg,
    key: Schema.Literal("milestoneLinking"),
    value: milestoneLinking,
  }),
  Schema.Struct({
    ...revisionedOrg,
    key: Schema.Literals(Record.keys(warnings)),
    value: AvalonWarningPercent,
  }),
  Schema.Struct({
    ...revisionedOrg,
    key: Schema.Literals(Record.keys(scheduledRunCaps)),
    value: AvalonScheduledRunCap,
  }),
]);
export type AvalonCompanySettingsSetInput = typeof AvalonCompanySettingsSetInput.Type;

const AvalonCompanySettingsRead = Schema.Struct({
  orgId: AvalonOrgId,
  rev: AvalonCompanySettingsRevision,
  values: AvalonCompanySettingsValues,
});
export type AvalonCompanySettingsRead = typeof AvalonCompanySettingsRead.Type;

const AvalonError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonCompanySettingsRpcs = [
  Rpc.make("avalon.companySettings.get", {
    payload: AvalonCompanySettingsGetInput,
    success: AvalonCompanySettingsRead,
    error: AvalonError,
  }),
  Rpc.make("avalon.companySettings.set", {
    payload: AvalonCompanySettingsSetInput,
    success: AvalonCompanySettingsRead,
    error: AvalonError,
  }),
] as const;

export const AVALON_COMPANY_SETTINGS_RPC_SCOPES = {
  "avalon.companySettings.get": AuthAvalonChatScope,
  "avalon.companySettings.set": AuthAvalonChatScope,
} as const;

export const AVALON_COMPANY_SETTINGS_RPC_ACCESS = {
  "avalon.companySettings.get": warning.whoMayChange,
  "avalon.companySettings.set": warning.whoMayChange,
} as const;
