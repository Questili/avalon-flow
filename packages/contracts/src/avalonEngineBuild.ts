import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import {
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineListBlock,
  AvalonEngineListInput,
  AvalonEnginePageView,
  AvalonEngineProblemLine,
  AvalonEngineRoleLine,
} from "./avalonEngine.ts";
import { AvalonCountryCode } from "./avalonFinance.ts";
import { AvalonEngineIcon } from "./avalonEngineIcon.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Someone = Schema.Struct({ id: Schema.String, name: Words });
const RoleId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));

/** One ready-made Space shipped with the app, described from its own YAML definition. */
export const AvalonEngineStarter = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(AvalonEngineIcon),
  summary: Words,
  kinds: Schema.Array(Words),
  roles: Schema.Array(Words),
  /** Other ready-made Spaces this one builds on that are not live yet. */
  needs: Schema.Array(Schema.Struct({ space: Name, name: Words })),
  status: Schema.Literals(["available", "draft", "live", "archived"]),
});
export type AvalonEngineStarter = typeof AvalonEngineStarter.Type;

/** What one tap on a ready-made Space came to. Failed, its draft stays with these on it. */
export const AvalonEngineStarterAdded = Schema.Union([
  Schema.TaggedStruct("added", { space: Name }),
  Schema.TaggedStruct("failed", {
    space: Name,
    name: Words,
    problems: Schema.Array(AvalonEngineProblemLine),
  }),
]);
export type AvalonEngineStarterAdded = typeof AvalonEngineStarterAdded.Type;

/** One role a builder can step into while trying a Space with sample records. */
export const AvalonEngineDraftRole = Schema.Struct({
  id: RoleId,
  name: Words,
  /** Empty for an owner, who sees and does everything. */
  says: Schema.Array(AvalonEngineRoleLine),
  samplePersonId: Schema.optional(Schema.String),
});
export type AvalonEngineDraftRole = typeof AvalonEngineDraftRole.Type;

/** What a builder sees beside a draft: who last changed it, what changed, roles to try and viewers. */
export const AvalonEngineDraftStudio = Schema.Struct({
  draftId: Schema.String,
  rev: NonNegativeInt,
  savedBy: Schema.NullOr(Someone),
  savedAt: NonNegativeInt,
  roles: Schema.Array(AvalonEngineDraftRole),
  people: Schema.Array(Someone),
  /** Plain-word summary of what changed from the live version, or what a new Space adds. */
  sinceLive: Schema.Array(Words),
  /** Plain-word summary of what changed since the previous revision, when known. */
  sinceLast: Schema.Array(Words),
  sandboxDirty: Schema.Boolean,
  /** Other people currently looking at this draft. */
  viewers: Schema.Array(Someone),
});
export type AvalonEngineDraftStudio = typeof AvalonEngineDraftStudio.Type;

/** Live heartbeat of a draft while one or more people look at it. */
export const AvalonEngineDraftPulse = Schema.Struct({
  rev: NonNegativeInt,
  checking: Schema.Boolean,
  live: Schema.Boolean,
  hasCard: Schema.Boolean,
  savedBy: Schema.NullOr(Someone),
  savedAt: NonNegativeInt,
  viewers: Schema.Array(Someone),
});
export type AvalonEngineDraftPulse = typeof AvalonEngineDraftPulse.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
const Draft = Schema.Struct({ orgId: AvalonOrgId, draftId: Schema.String });

export const AvalonEngineBuildRpcs = [
  Rpc.make("avalon.engine.build.starters", {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: Schema.Struct({ starters: Schema.Array(AvalonEngineStarter) }),
    error,
  }),
  Rpc.make("avalon.engine.build.starterPage", {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      space: Name,
      screen: Schema.optional(Name),
      record: Schema.optional(RecordId),
      role: Schema.optional(RoleId),
      /** Where the person is: whose money a company without a country of its own is shown. */
      country: Schema.optional(AvalonCountryCode),
    }),
    success: Schema.Struct({
      page: AvalonEnginePageView,
      roles: Schema.Array(AvalonEngineDraftRole),
    }),
    error,
  }),
  Rpc.make("avalon.engine.build.starterUse", {
    payload: Schema.Struct({ orgId: AvalonOrgId, space: Name }),
    success: Schema.Struct({
      draftId: Schema.String,
      created: Schema.Array(Name),
    }),
    error,
  }),
  /** Checks and publishes one nobody has changed, by the tap of the owner who asks. */
  Rpc.make("avalon.engine.build.starterAdd", {
    payload: Schema.Struct({ orgId: AvalonOrgId, space: Name }),
    success: AvalonEngineStarterAdded,
    error,
  }),
  Rpc.make("avalon.engine.build.studio", {
    payload: Draft,
    success: AvalonEngineDraftStudio,
    error,
  }),
  Rpc.make("avalon.engine.build.tryPage", {
    payload: Schema.Struct({
      ...Draft.fields,
      role: Schema.optional(RoleId),
      screen: Schema.optional(Name),
      record: Schema.optional(RecordId),
    }),
    success: AvalonEnginePageView,
    error,
  }),
  Rpc.make("avalon.engine.build.tryList", {
    payload: Schema.Struct({
      ...AvalonEngineListInput.fields,
      draftId: Schema.String,
      role: Schema.optional(RoleId),
    }),
    success: AvalonEngineListBlock,
    error,
  }),
  Rpc.make("avalon.engine.build.tryAct", {
    payload: Schema.Struct({
      ...Draft.fields,
      role: Schema.optional(RoleId),
      requestId: AvalonRequestId,
      commands: Schema.Array(AvalonEngineCommand).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(50),
      ),
    }),
    success: AvalonEngineActResult,
    error,
  }),
  Rpc.make("avalon.engine.build.tryReset", {
    payload: Draft,
    success: Schema.Struct({ ok: Schema.Literal(true) }),
    error,
  }),
  Rpc.make("avalon.engine.build.watch", {
    payload: Draft,
    success: AvalonEngineDraftPulse,
    error,
    stream: true,
  }),
] as const;

export const AVALON_ENGINE_BUILD_RPC_SCOPES = {
  "avalon.engine.build.starters": AuthAvalonChatScope,
  "avalon.engine.build.starterPage": AuthAvalonChatScope,
  "avalon.engine.build.starterUse": AuthAvalonChatScope,
  "avalon.engine.build.starterAdd": AuthAvalonChatScope,
  "avalon.engine.build.studio": AuthAvalonChatScope,
  "avalon.engine.build.tryPage": AuthAvalonChatScope,
  "avalon.engine.build.tryList": AuthAvalonChatScope,
  "avalon.engine.build.tryAct": AuthAvalonChatScope,
  "avalon.engine.build.tryReset": AuthAvalonChatScope,
  "avalon.engine.build.watch": AuthAvalonChatScope,
} as const;
