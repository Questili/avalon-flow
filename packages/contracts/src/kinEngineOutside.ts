import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";

/** Links that let someone with no account take part in a Space (`docs/kin/specs/outsiders.md`). */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const LinkId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40));

/** The page people outside open. The link's own secret goes after `#`, which no browser sends. */
export const KIN_OUTSIDE_ROUTE = "/api/kin/out";

/** One kind of link this person may make here. */
export const KinEngineDoor = Schema.Struct({
  space: Name,
  door: Name,
  label: KinTrimmedText,
  /** What it lets whoever has it see and do, in one sentence. */
  says: KinTrimmedText,
  /** A form, sent any number of times. Else it is for the one record. */
  form: Schema.Boolean,
  /** How long it works; none for one that works until it is taken back. */
  days: Schema.optional(NonNegativeInt),
});
export type KinEngineDoor = typeof KinEngineDoor.Type;

/** A link that is out. What it opens with was shown once, and nobody can read it again. */
export const KinEngineOutLink = Schema.Struct({
  id: LinkId,
  label: KinTrimmedText,
  /** The record it is for, and what that is called. Absent for a form. */
  record: Schema.optional(Schema.Struct({ id: RecordId, title: Schema.String })),
  madeBy: Schema.String,
  madeAt: NonNegativeInt,
  endsAt: Schema.optional(NonNegativeInt),
  /** When it was last opened, and how often something was sent through it. */
  openedAt: Schema.optional(NonNegativeInt),
  sent: NonNegativeInt,
});
export type KinEngineOutLink = typeof KinEngineOutLink.Type;

export const KinEngineOutsideInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  /** Links for this record. Without it, all that this Space has out. */
  record: Schema.optional(RecordId),
});
export type KinEngineOutsideInput = typeof KinEngineOutsideInput.Type;

export const KinEngineOutside = Schema.Struct({
  doors: Schema.Array(KinEngineDoor),
  links: Schema.Array(KinEngineOutLink),
  /** Whether anyone outside could open one: the host has an address of its own on the internet. */
  reachable: Schema.Boolean,
});
export type KinEngineOutside = typeof KinEngineOutside.Type;

export const KinEngineLinkMakeInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  door: Name,
  record: Schema.optional(RecordId),
  /** The language its maker's app is in, for the page's own few words. */
  language: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z]{2}(-[A-Za-z]{2,4})?$/))),
});
export type KinEngineLinkMakeInput = typeof KinEngineLinkMakeInput.Type;

export const KinEngineLinkMade = Schema.Struct({
  /** Whole, and only here: the host keeps nothing it could be made from again. */
  url: Schema.String,
  link: KinEngineOutLink,
});
export type KinEngineLinkMade = typeof KinEngineLinkMade.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineOutsideRpcs = [
  Rpc.make("kin.engine.outside", {
    payload: KinEngineOutsideInput,
    success: KinEngineOutside,
    error,
  }),
  Rpc.make("kin.engine.linkMake", {
    payload: KinEngineLinkMakeInput,
    success: KinEngineLinkMade,
    error,
  }),
  Rpc.make("kin.engine.linkTakeBack", {
    payload: Schema.Struct({ orgId: KinOrgId, id: LinkId }),
    success: Schema.Struct({ ok: Schema.Literal(true) }),
    error,
  }),
] as const;

export const KIN_ENGINE_OUTSIDE_RPC_SCOPES = {
  "kin.engine.outside": AuthKinChatScope,
  "kin.engine.linkMake": AuthKinChatScope,
  "kin.engine.linkTakeBack": AuthKinChatScope,
} as const;
export const KIN_ENGINE_OUTSIDE_RPC_AGGREGATES = {
  "kin.engine.outside": "kin-spaces",
  "kin.engine.linkMake": "kin-spaces",
  "kin.engine.linkTakeBack": "kin-spaces",
} as const;
/** Anyone in the company; the service checks who may make, read or take back each one. */
export const KIN_ENGINE_OUTSIDE_RPC_ACCESS = {
  "kin.engine.outside": "person",
  "kin.engine.linkMake": "person",
  "kin.engine.linkTakeBack": "person",
} as const;
