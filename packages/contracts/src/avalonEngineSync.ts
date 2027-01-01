import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonEngineTransferField } from "./avalonEngineTransfer.ts";

/**
 * A kind of a Space kept in step with a connected service: an owner says which of its read-only
 * tools lists the rows and which field there fills which field here, and it is read on a clock.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
/** What the service calls one field of its rows. */
const Key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Tool = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const At = NonNegativeInt;

export const AVALON_SYNC_EVERY = { least: 5, usual: 30, most: 24 * 60 } as const;

/** What the tool is asked with each time, beside the page. */
export const AvalonEngineSyncAsk = Schema.Record(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  Schema.Union([
    Schema.String.check(Schema.isMaxLength(400)),
    Schema.Number.check(Schema.isFinite()),
    Schema.Boolean,
  ]),
);
export type AvalonEngineSyncAsk = typeof AvalonEngineSyncAsk.Type;

export const AvalonEngineSyncPlan = Schema.Struct({
  space: Name,
  kind: Name,
  connectionId: Id,
  tool: Tool,
  ask: AvalonEngineSyncAsk,
  /** Which of its fields is the row's own id, and which its address there. */
  id: Key,
  url: Schema.optional(Key),
  fields: Schema.Array(Schema.Struct({ field: Name, from: Key })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(60),
  ),
  /** Minutes between two reads. */
  every: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(AVALON_SYNC_EVERY.least),
    Schema.isLessThanOrEqualTo(AVALON_SYNC_EVERY.most),
  ),
});
export type AvalonEngineSyncPlan = typeof AvalonEngineSyncPlan.Type;

/** Why it isn't being read, or why the last read failed. Each client says it in its own words. */
export const AvalonEngineSyncWhy = Schema.Literals([
  /** The connection: gone, paused by an owner, or needing a sign-in or a key again. */
  "disconnected",
  "connection_paused",
  "signed_out",
  "key_refused",
  /** Its tool: gone, changed since an owner accepted it, or not one that is read without asking. */
  "tool_gone",
  "tool_changed",
  "not_allowed",
  /** The last answer: none, or one that can't be used. */
  "unreachable",
  "busy",
  "refused",
  "answer",
  "too_many",
  /** It came, and the service said itself that it isn't all there is, so nothing was marked gone. */
  "partial",
  /** Here: the Space is paused, no longer has what is filled, or an owner has to turn it on again. */
  "space_paused",
  "space_changed",
  "owner_left",
  "failed",
]);
export type AvalonEngineSyncWhy = typeof AvalonEngineSyncWhy.Type;

/** A row that couldn't be kept whole, by its id there. */
export const AvalonEngineSyncLeft = Schema.Struct({ id: Schema.String, say: Schema.String });
export type AvalonEngineSyncLeft = typeof AvalonEngineSyncLeft.Type;

export const AvalonEngineSync = Schema.Struct({
  syncId: Id,
  plan: AvalonEngineSyncPlan,
  /** The service's name here, and the kind's. */
  label: Schema.String,
  kindLabel: Schema.String,
  /** `ended`: disconnected, its records left as they were for people to keep. */
  state: Schema.Literals(["on", "paused", "ended"]),
  /** When everything was last read whole. */
  readAt: Schema.optional(At),
  nextAt: Schema.optional(At),
  reading: Schema.optional(Schema.Literal(true)),
  why: Schema.optional(AvalonEngineSyncWhy),
  /** Records it keeps, and the older ones put away when it took over. */
  here: NonNegativeInt,
  away: NonNegativeInt,
  last: Schema.optional(
    Schema.Struct({
      added: NonNegativeInt,
      changed: NonNegativeInt,
      gone: NonNegativeInt,
      back: NonNegativeInt,
    }),
  ),
  left: Schema.Array(AvalonEngineSyncLeft),
  leftCount: NonNegativeInt,
});
export type AvalonEngineSync = typeof AvalonEngineSync.Type;

export const AvalonEngineAppLink = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  url: Schema.String.check(Schema.isMaxLength(2_000), Schema.isPattern(/^https?:\/\/\S+$/i)),
});
export type AvalonEngineAppLink = typeof AvalonEngineAppLink.Type;

/** Where a kind's records come from, as anyone who opens them is told. */
export const AvalonEngineSourceLine = Schema.Struct({
  syncId: Id,
  kind: Name,
  kindLabel: Schema.String,
  label: Schema.String,
  /** `first`: not read whole yet. `late`: what is here may be out of date, and `why` says more. */
  state: Schema.Literals(["first", "current", "late", "paused", "ended"]),
  /** How old what is here is at most: when it was read, or the older moment the service gave. */
  readAt: Schema.optional(At),
  nextAt: Schema.optional(At),
  reading: Schema.optional(Schema.Literal(true)),
  why: Schema.optional(AvalonEngineSyncWhy),
  /** How many of its rows aren't here as they are there. */
  leftCount: NonNegativeInt,
  /** The fields that are changed there and not here. */
  fields: Schema.Array(Schema.Struct({ name: Name, label: Schema.String })),
});
export type AvalonEngineSourceLine = typeof AvalonEngineSourceLine.Type;

export const AvalonEngineSyncTool = Schema.Struct({
  tool: Tool,
  title: Schema.optional(Schema.String),
  says: Schema.optional(Schema.String),
  /** What it can be asked with, beside the page. */
  asks: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      kind: Schema.Literals(["text", "number", "yesno", "choice"]),
      need: Schema.Boolean,
      says: Schema.optional(Schema.String),
      choices: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});
export type AvalonEngineSyncTool = typeof AvalonEngineSyncTool.Type;

export const AvalonEngineSyncService = Schema.Struct({
  connectionId: Id,
  label: Schema.String,
  why: Schema.optional(AvalonEngineSyncWhy),
  /** Not open to everyone, though whoever opens the Space will see what is read from it. */
  closed: Schema.optional(Schema.Literal(true)),
  tools: Schema.Array(AvalonEngineSyncTool),
});
export type AvalonEngineSyncService = typeof AvalonEngineSyncService.Type;

export const AvalonEngineSyncKind = Schema.Struct({
  kind: Name,
  label: Schema.String,
  /** Records there now that no service keeps: these are put away when one takes over. */
  records: NonNegativeInt,
  /** Why this kind can't be kept by a service. */
  no: Schema.optional(Schema.String),
  fields: Schema.Array(AvalonEngineTransferField),
});
export type AvalonEngineSyncKind = typeof AvalonEngineSyncKind.Type;

export const AvalonEngineSyncs = Schema.Struct({
  services: Schema.Array(AvalonEngineSyncService),
  kinds: Schema.Array(AvalonEngineSyncKind),
  syncs: Schema.Array(AvalonEngineSync),
  link: Schema.optional(AvalonEngineAppLink),
});
export type AvalonEngineSyncs = typeof AvalonEngineSyncs.Type;

export const AvalonEngineSyncTry = Schema.Union([
  Schema.TaggedStruct("rows", {
    /** How many came on the first page, and whether there are more. */
    count: NonNegativeInt,
    more: Schema.Boolean,
    columns: Schema.Array(
      Schema.Struct({ key: Schema.String, samples: Schema.Array(Schema.String) }),
    ),
    /** What fits what, as far as the names and the values tell. */
    fits: Schema.Struct({
      id: Schema.optional(Schema.String),
      url: Schema.optional(Schema.String),
      fields: Schema.Array(Schema.Struct({ field: Name, from: Key })),
    }),
  }),
  Schema.TaggedStruct("problem", { why: AvalonEngineSyncWhy }),
]);
export type AvalonEngineSyncTry = typeof AvalonEngineSyncTry.Type;

const InSpace = { orgId: AvalonOrgId, space: Name };
const OneSync = { orgId: AvalonOrgId, syncId: Id };
export const AvalonEngineSyncsInput = Schema.Struct(InSpace);
export type AvalonEngineSyncsInput = typeof AvalonEngineSyncsInput.Type;
export const AvalonEngineSyncTryInput = Schema.Struct({
  ...InSpace,
  kind: Name,
  connectionId: Id,
  tool: Tool,
  ask: AvalonEngineSyncAsk,
});
export type AvalonEngineSyncTryInput = typeof AvalonEngineSyncTryInput.Type;
export const AvalonEngineSyncSaveInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** The one it changes. Without it a new one begins. */
  syncId: Schema.optional(Id),
  plan: AvalonEngineSyncPlan,
  /** How many records they were told are put away. More there by now stops it. */
  away: NonNegativeInt,
});
export type AvalonEngineSyncSaveInput = typeof AvalonEngineSyncSaveInput.Type;
export const AvalonEngineSyncTurnInput = Schema.Struct({
  ...OneSync,
  /** `removed`: what it brought is taken out again, and what was put away for it comes back. */
  to: Schema.Literals(["on", "paused", "ended", "removed"]),
});
export type AvalonEngineSyncTurnInput = typeof AvalonEngineSyncTurnInput.Type;
export const AvalonEngineSyncReadInput = Schema.Struct(OneSync);
export type AvalonEngineSyncReadInput = typeof AvalonEngineSyncReadInput.Type;
export const AvalonEngineAppLinkInput = Schema.Struct({
  ...InSpace,
  link: Schema.NullOr(AvalonEngineAppLink),
});
export type AvalonEngineAppLinkInput = typeof AvalonEngineAppLinkInput.Type;
export const AvalonEngineSourcesInput = Schema.Struct({
  ...InSpace,
  /** With it, the address of this record in its service too. */
  record: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
});
export type AvalonEngineSourcesInput = typeof AvalonEngineSourcesInput.Type;
export const AvalonEngineSources = Schema.Struct({
  lines: Schema.Array(AvalonEngineSourceLine),
  link: Schema.optional(AvalonEngineAppLink),
  record: Schema.optional(
    Schema.Struct({ syncId: Id, url: Schema.optional(AvalonEngineAppLink.fields.url) }),
  ),
});
export type AvalonEngineSources = typeof AvalonEngineSources.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineSyncRpcs = [
  Rpc.make("avalon.engine.sync.list", {
    payload: AvalonEngineSyncsInput,
    success: AvalonEngineSyncs,
    error,
  }),
  Rpc.make("avalon.engine.sync.try", {
    payload: AvalonEngineSyncTryInput,
    success: AvalonEngineSyncTry,
    error,
  }),
  Rpc.make("avalon.engine.sync.save", {
    payload: AvalonEngineSyncSaveInput,
    success: AvalonEngineSync,
    error,
  }),
  Rpc.make("avalon.engine.sync.turn", {
    payload: AvalonEngineSyncTurnInput,
    success: Schema.Struct({ sync: Schema.optional(AvalonEngineSync) }),
    error,
  }),
  Rpc.make("avalon.engine.sync.read", {
    payload: AvalonEngineSyncReadInput,
    success: AvalonEngineSourceLine,
    error,
  }),
  Rpc.make("avalon.engine.sync.link", {
    payload: AvalonEngineAppLinkInput,
    success: Schema.Struct({ link: Schema.optional(AvalonEngineAppLink) }),
    error,
  }),
  Rpc.make("avalon.engine.sources", {
    payload: AvalonEngineSourcesInput,
    success: AvalonEngineSources,
    error,
  }),
] as const;

export const AVALON_ENGINE_SYNC_RPC_SCOPES = {
  "avalon.engine.sync.list": AuthAvalonChatScope,
  "avalon.engine.sync.try": AuthAvalonChatScope,
  "avalon.engine.sync.save": AuthAvalonChatScope,
  "avalon.engine.sync.turn": AuthAvalonChatScope,
  "avalon.engine.sync.read": AuthAvalonChatScope,
  "avalon.engine.sync.link": AuthAvalonChatScope,
  "avalon.engine.sources": AuthAvalonChatScope,
} as const;
