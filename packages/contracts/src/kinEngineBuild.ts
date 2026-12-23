import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineListBlock,
  KinEngineListInput,
  KinEnginePageView,
  KinEngineRoleLine,
} from "./kinEngine.ts";
import { KinEngineIcon } from "./kinEngineIcon.ts";
import { KinRequestId } from "./kinSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Someone = Schema.Struct({ id: Schema.String, name: Words });
const RoleId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));

/** One ready-made Space shipped with the app, described from its own YAML definition. */
export const KinEngineStarter = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(KinEngineIcon),
  summary: Words,
  kinds: Schema.Array(Words),
  roles: Schema.Array(Words),
  /** Other ready-made Spaces this one builds on that are not live yet. */
  needs: Schema.Array(Schema.Struct({ space: Name, name: Words })),
  status: Schema.Literals(["available", "draft", "live", "archived"]),
});
export type KinEngineStarter = typeof KinEngineStarter.Type;

/** One role a builder can step into while trying a Space with sample records. */
export const KinEngineDraftRole = Schema.Struct({
  id: RoleId,
  name: Words,
  /** Empty for an owner, who sees and does everything. */
  says: Schema.Array(KinEngineRoleLine),
  samplePersonId: Schema.optional(Schema.String),
});
export type KinEngineDraftRole = typeof KinEngineDraftRole.Type;

/** What a builder sees beside a draft: who last changed it, what changed, roles to try and viewers. */
export const KinEngineDraftStudio = Schema.Struct({
  draftId: Schema.String,
  rev: NonNegativeInt,
  savedBy: Schema.NullOr(Someone),
  savedAt: NonNegativeInt,
  roles: Schema.Array(KinEngineDraftRole),
  people: Schema.Array(Someone),
  /** Plain-word summary of what changed from the live version, or what a new Space adds. */
  sinceLive: Schema.Array(Words),
  /** Plain-word summary of what changed since the previous revision, when known. */
  sinceLast: Schema.Array(Words),
  sandboxDirty: Schema.Boolean,
  /** Other people currently looking at this draft. */
  viewers: Schema.Array(Someone),
});
export type KinEngineDraftStudio = typeof KinEngineDraftStudio.Type;

/** Live heartbeat of a draft while one or more people look at it. */
export const KinEngineDraftPulse = Schema.Struct({
  rev: NonNegativeInt,
  checking: Schema.Boolean,
  live: Schema.Boolean,
  hasCard: Schema.Boolean,
  savedBy: Schema.NullOr(Someone),
  savedAt: NonNegativeInt,
  viewers: Schema.Array(Someone),
});
export type KinEngineDraftPulse = typeof KinEngineDraftPulse.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
const Draft = Schema.Struct({ orgId: KinOrgId, draftId: Schema.String });

export const KinEngineBuildRpcs = [
  Rpc.make("kin.engine.build.starters", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: Schema.Struct({ starters: Schema.Array(KinEngineStarter) }),
    error,
  }),
  Rpc.make("kin.engine.build.starterPage", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      space: Name,
      screen: Schema.optional(Name),
      record: Schema.optional(RecordId),
      role: Schema.optional(RoleId),
    }),
    success: Schema.Struct({
      page: KinEnginePageView,
      roles: Schema.Array(KinEngineDraftRole),
    }),
    error,
  }),
  Rpc.make("kin.engine.build.starterUse", {
    payload: Schema.Struct({ orgId: KinOrgId, space: Name }),
    success: Schema.Struct({
      draftId: Schema.String,
      created: Schema.Array(Name),
    }),
    error,
  }),
  Rpc.make("kin.engine.build.studio", {
    payload: Draft,
    success: KinEngineDraftStudio,
    error,
  }),
  Rpc.make("kin.engine.build.tryPage", {
    payload: Schema.Struct({
      ...Draft.fields,
      role: Schema.optional(RoleId),
      screen: Schema.optional(Name),
      record: Schema.optional(RecordId),
    }),
    success: KinEnginePageView,
    error,
  }),
  Rpc.make("kin.engine.build.tryList", {
    payload: Schema.Struct({
      ...KinEngineListInput.fields,
      draftId: Schema.String,
      role: Schema.optional(RoleId),
    }),
    success: KinEngineListBlock,
    error,
  }),
  Rpc.make("kin.engine.build.tryAct", {
    payload: Schema.Struct({
      ...Draft.fields,
      role: Schema.optional(RoleId),
      requestId: KinRequestId,
      commands: Schema.Array(KinEngineCommand).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
    }),
    success: KinEngineActResult,
    error,
  }),
  Rpc.make("kin.engine.build.tryReset", {
    payload: Draft,
    success: Schema.Struct({ ok: Schema.Literal(true) }),
    error,
  }),
  Rpc.make("kin.engine.build.watch", {
    payload: Draft,
    success: KinEngineDraftPulse,
    error,
    stream: true,
  }),
] as const;

export const KIN_ENGINE_BUILD_RPC_SCOPES = {
  "kin.engine.build.starters": AuthKinChatScope,
  "kin.engine.build.starterPage": AuthKinChatScope,
  "kin.engine.build.starterUse": AuthKinChatScope,
  "kin.engine.build.studio": AuthKinChatScope,
  "kin.engine.build.tryPage": AuthKinChatScope,
  "kin.engine.build.tryList": AuthKinChatScope,
  "kin.engine.build.tryAct": AuthKinChatScope,
  "kin.engine.build.tryReset": AuthKinChatScope,
  "kin.engine.build.watch": AuthKinChatScope,
} as const;
