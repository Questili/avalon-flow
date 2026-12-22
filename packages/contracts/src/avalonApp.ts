import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgsListInput, AvalonOrgsListResult } from "./avalonChat.ts";

/** The range of an Avalon app level: the host's minimum and every phone's level stay inside it. */
export const AVALON_APP_LEVEL_BOUNDS = { minimum: 1, maximum: 1_000_000 } as const;
export const AvalonAppLevel = Schema.Int.check(Schema.isBetween(AVALON_APP_LEVEL_BOUNDS));
const isAvalonAppLevel = Schema.is(AvalonAppLevel);

/** A level written as text, as in a host setting or a socket parameter; anything else is null. */
export const parseAvalonAppLevel = (raw: string): number | null => {
  const level = /^\d{1,7}$/.test(raw) ? Number(raw) : Number.NaN;
  return isAvalonAppLevel(level) ? level : null;
};

export const AvalonAppRequirementInput = Schema.Struct({});
export type AvalonAppRequirementInput = typeof AvalonAppRequirementInput.Type;

/** The phone app level this host needs, and where the caller's phone gets a newer build. */
export const AvalonAppRequirement = Schema.Struct({
  minimumLevel: Schema.NullOr(AvalonAppLevel),
  /** The update link for the caller's own phone OS, when the host has one. */
  link: Schema.NullOr(Schema.String),
  hostVersion: Schema.String,
});
export type AvalonAppRequirement = typeof AvalonAppRequirement.Type;

export const AvalonAppBuildsInput = Schema.Struct({});
export type AvalonAppBuildsInput = typeof AvalonAppBuildsInput.Type;

export const AvalonAppPhone = Schema.Struct({
  person: Schema.NullOr(Schema.String),
  os: Schema.NullOr(Schema.String),
  version: Schema.String,
  /** Null for a build from before levels, which counts as below any minimum. */
  level: Schema.NullOr(AvalonAppLevel),
  lastSeenAt: IsoDateTime,
  below: Schema.Boolean,
});
export type AvalonAppPhone = typeof AvalonAppPhone.Type;

/** The phones seen in the last 30 days, so the owner can tell when raising the minimum is safe. */
export const AvalonAppBuilds = Schema.Struct({
  minimumLevel: Schema.NullOr(AvalonAppLevel),
  links: Schema.Struct({ ios: Schema.Boolean, android: Schema.Boolean }),
  phones: Schema.Array(AvalonAppPhone),
});
export type AvalonAppBuilds = typeof AvalonAppBuilds.Type;

export const AvalonAppHelpInput = Schema.Struct({});
export type AvalonAppHelpInput = typeof AvalonAppHelpInput.Type;

const EMAIL = /^[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i;

/** A host's support contact as set; anything but a plain email address or an http(s) link is unset. */
export const parseAvalonSupportContact = (raw: {
  readonly email?: string | undefined;
  readonly url?: string | undefined;
}) => {
  const email = raw.email?.trim() ?? "";
  const url = raw.url?.trim() ?? "";
  const parsed = URL.parse(url);
  return {
    email: email.length <= 254 && EMAIL.test(email) ? email : null,
    url:
      url.length <= 2048 && (parsed?.protocol === "https:" || parsed?.protocol === "http:")
        ? parsed.href
        : null,
  };
};

/** What Settings › Get help shows and copies, for every signed-in person. */
export const AvalonAppHelp = Schema.Struct({
  support: Schema.Struct({
    email: Schema.NullOr(Schema.String),
    url: Schema.NullOr(Schema.String),
  }),
  hostVersion: Schema.String,
  hostCommit: Schema.NullOr(Schema.String),
  migrationLevel: Schema.NullOr(Schema.Int),
});
export type AvalonAppHelp = typeof AvalonAppHelp.Type;

const AVALON_APP_WS_METHODS = {
  requirement: "avalon.app.requirement",
  builds: "avalon.app.builds",
  help: "avalon.app.help",
  // The two calls a phone app from before the rename makes first; answering both tells it to update.
  oldOrgsList: "kin.orgs.list",
  oldRequirement: "kin.app.requirement",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonAppRpcs = [
  Rpc.make(AVALON_APP_WS_METHODS.requirement, {
    payload: AvalonAppRequirementInput,
    success: AvalonAppRequirement,
    error,
  }),
  Rpc.make(AVALON_APP_WS_METHODS.builds, {
    payload: AvalonAppBuildsInput,
    success: AvalonAppBuilds,
    error,
  }),
  Rpc.make(AVALON_APP_WS_METHODS.help, {
    payload: AvalonAppHelpInput,
    success: AvalonAppHelp,
    error,
  }),
  Rpc.make(AVALON_APP_WS_METHODS.oldOrgsList, {
    payload: AvalonOrgsListInput,
    success: AvalonOrgsListResult,
    error,
  }),
  Rpc.make(AVALON_APP_WS_METHODS.oldRequirement, {
    payload: AvalonAppRequirementInput,
    success: AvalonAppRequirement,
    error,
  }),
] as const;

export const AVALON_APP_RPC_SCOPES = {
  [AVALON_APP_WS_METHODS.requirement]: AuthAvalonChatScope,
  [AVALON_APP_WS_METHODS.builds]: AuthAvalonChatScope,
  [AVALON_APP_WS_METHODS.help]: AuthAvalonChatScope,
  [AVALON_APP_WS_METHODS.oldOrgsList]: AuthAvalonChatScope,
  [AVALON_APP_WS_METHODS.oldRequirement]: AuthAvalonChatScope,
} as const;
