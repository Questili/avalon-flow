import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinEngineDraftView, KinEngineProblemLine, KinEngineValueType } from "./kinEngine.ts";
import { KinEngineIcon } from "./kinEngineIcon.ts";

/**
 * Hand-editing a Space's words, steps, choices, numbers in rules, and fields shown: looks take
 * effect at once with undo; meaning goes through the same draft, check and publish card.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;

export const KinEngineAdjustStage = Schema.Struct({
  id: Name,
  label: Words,
  locks: Schema.Boolean,
  records: NonNegativeInt,
  /** True when rules, values, totals, roles or another Space name this step directly. */
  pinned: Schema.Boolean,
  pinnedReason: Schema.optional(Words),
  /** True when a record at this step counts as finished. */
  done: Schema.Boolean,
  /** True when records from a removed step can move here without missing required fields. */
  canReceive: Schema.Boolean,
});
export type KinEngineAdjustStage = typeof KinEngineAdjustStage.Type;

export const KinEngineAdjustChoice = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  records: NonNegativeInt,
  pinned: Schema.Boolean,
  pinnedReason: Schema.optional(Words),
});
export type KinEngineAdjustChoice = typeof KinEngineAdjustChoice.Type;

export const KinEngineAdjustField = Schema.Struct({
  name: Name,
  label: Words,
  type: KinEngineValueType,
  auto: Schema.Boolean,
  need: Schema.Boolean,
  choices: Schema.optional(Schema.Array(KinEngineAdjustChoice)),
});
export type KinEngineAdjustField = typeof KinEngineAdjustField.Type;

export const KinEngineAdjustMove = Schema.Struct({
  id: Name,
  label: Words,
});
export type KinEngineAdjustMove = typeof KinEngineAdjustMove.Type;

export const KinEngineAdjustNumber = Schema.Struct({
  /** Stable locator inside this kind's formulas. */
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  where: Schema.Literals(["rule", "only_if", "value"]),
  name: Name,
  label: Words,
  say: Schema.optional(Words),
  value: Schema.Number,
  unit: Schema.optional(Words),
  formula: Schema.String,
});
export type KinEngineAdjustNumber = typeof KinEngineAdjustNumber.Type;

export const KinEngineAdjustKind = Schema.Struct({
  kind: Name,
  one: Words,
  many: Words,
  add: Words,
  posted: Schema.Boolean,
  records: NonNegativeInt,
  stages: Schema.Array(KinEngineAdjustStage),
  fields: Schema.Array(KinEngineAdjustField),
  moves: Schema.Array(KinEngineAdjustMove),
  numbers: Schema.Array(KinEngineAdjustNumber),
});
export type KinEngineAdjustKind = typeof KinEngineAdjustKind.Type;

export const KinEngineAdjustBlock = Schema.Struct({
  id: Name,
  label: Words,
  kind: Name,
  mode: Schema.Literals(["list", "record"]),
  shown: Schema.Array(Name),
  available: Schema.Array(Schema.Struct({ name: Name, label: Words })),
});
export type KinEngineAdjustBlock = typeof KinEngineAdjustBlock.Type;

export const KinEngineAdjustScreen = Schema.Struct({
  screen: Name,
  label: Words,
  of: Schema.optional(Name),
  blocks: Schema.Array(KinEngineAdjustBlock),
});
export type KinEngineAdjustScreen = typeof KinEngineAdjustScreen.Type;

export const KinEngineAdjustView = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(KinEngineIcon),
  version: NonNegativeInt,
  draftWaits: Schema.Boolean,
  kinds: Schema.Array(KinEngineAdjustKind),
  screens: Schema.Array(KinEngineAdjustScreen),
});
export type KinEngineAdjustView = typeof KinEngineAdjustView.Type;

export const KinEngineAdjustStageEdit = Schema.Struct({
  /** Existing stage id, or omitted for a new stage. */
  id: Schema.optional(Name),
  label: Words.check(Schema.isMaxLength(80)),
});
export type KinEngineAdjustStageEdit = typeof KinEngineAdjustStageEdit.Type;

export const KinEngineAdjustStageMove = Schema.Struct({
  from: Name,
  to: Name,
});
export type KinEngineAdjustStageMove = typeof KinEngineAdjustStageMove.Type;

export const KinEngineAdjustChoiceEdit = Schema.Struct({
  field: Name,
  options: Schema.Array(Words.check(Schema.isMaxLength(80))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(40),
  ),
});
export type KinEngineAdjustChoiceEdit = typeof KinEngineAdjustChoiceEdit.Type;

export const KinEngineAdjustChoiceMove = Schema.Struct({
  field: Name,
  from: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  to: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))),
});
export type KinEngineAdjustChoiceMove = typeof KinEngineAdjustChoiceMove.Type;

export const KinEngineAdjustNumberEdit = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  value: Schema.Number,
  say: Schema.optional(Words.check(Schema.isMaxLength(200))),
});
export type KinEngineAdjustNumberEdit = typeof KinEngineAdjustNumberEdit.Type;

export const KinEngineAdjustKindPatch = Schema.Struct({
  kind: Name,
  one: Schema.optional(Words.check(Schema.isMaxLength(80))),
  many: Schema.optional(Words.check(Schema.isMaxLength(80))),
  add: Schema.optional(Words.check(Schema.isMaxLength(80))),
  fieldLabels: Schema.optional(Schema.Record(Name, Words.check(Schema.isMaxLength(80)))),
  moveLabels: Schema.optional(Schema.Record(Name, Words.check(Schema.isMaxLength(80)))),
  stages: Schema.optional(
    Schema.Array(KinEngineAdjustStageEdit).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
  stageMoves: Schema.optional(Schema.Array(KinEngineAdjustStageMove)),
  choices: Schema.optional(Schema.Array(KinEngineAdjustChoiceEdit)),
  choiceMoves: Schema.optional(Schema.Array(KinEngineAdjustChoiceMove)),
  numbers: Schema.optional(Schema.Array(KinEngineAdjustNumberEdit)),
});
export type KinEngineAdjustKindPatch = typeof KinEngineAdjustKindPatch.Type;

export const KinEngineAdjustBlockPatch = Schema.Struct({
  screen: Name,
  block: Name,
  label: Schema.optional(Words.check(Schema.isMaxLength(80))),
  shown: Schema.optional(Schema.Array(Name).check(Schema.isMinLength(1), Schema.isMaxLength(40))),
});
export type KinEngineAdjustBlockPatch = typeof KinEngineAdjustBlockPatch.Type;

export const KinEngineAdjustPatch = Schema.Struct({
  name: Schema.optional(Words.check(Schema.isMaxLength(80))),
  icon: Schema.optional(KinEngineIcon),
  kinds: Schema.optional(Schema.Array(KinEngineAdjustKindPatch)),
  blocks: Schema.optional(Schema.Array(KinEngineAdjustBlockPatch)),
});
export type KinEngineAdjustPatch = typeof KinEngineAdjustPatch.Type;

export const KinEngineAdjustImpact = Schema.Struct({
  kind: Name,
  kindLabel: Words,
  records: NonNegativeInt,
  say: Words,
  severity: Schema.Literals(["move", "warn", "block"]),
});
export type KinEngineAdjustImpact = typeof KinEngineAdjustImpact.Type;

export const KinEngineAdjustPreview = Schema.Struct({
  kind: Schema.Literals(["none", "looks", "meaning"]),
  summary: Schema.Array(Words),
  impact: Schema.Array(KinEngineAdjustImpact),
  problems: Schema.Array(KinEngineProblemLine),
  canApply: Schema.Boolean,
});
export type KinEngineAdjustPreview = typeof KinEngineAdjustPreview.Type;

export const KinEngineAdjustApplyResult = Schema.Union([
  Schema.TaggedStruct("applied", {
    version: NonNegativeInt,
    undoFrom: NonNegativeInt,
    summary: Schema.Array(Words),
  }),
  Schema.TaggedStruct("draft", {
    draft: KinEngineDraftView,
    summary: Schema.Array(Words),
    moves: NonNegativeInt,
  }),
]);
export type KinEngineAdjustApplyResult = typeof KinEngineAdjustApplyResult.Type;

export const KinEngineAdjustUndoResult = Schema.Struct({
  version: NonNegativeInt,
  summary: Schema.Array(Words),
});
export type KinEngineAdjustUndoResult = typeof KinEngineAdjustUndoResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineAdjustRpcs = [
  Rpc.make("kin.engine.adjustRead", {
    payload: Schema.Struct({ orgId: KinOrgId, space: Name }),
    success: KinEngineAdjustView,
    error,
  }),
  Rpc.make("kin.engine.adjustPreview", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      space: Name,
      version: NonNegativeInt,
      patch: KinEngineAdjustPatch,
    }),
    success: KinEngineAdjustPreview,
    error,
  }),
  Rpc.make("kin.engine.adjustApply", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      space: Name,
      version: NonNegativeInt,
      patch: KinEngineAdjustPatch,
      overDraft: Schema.optional(Schema.Boolean),
    }),
    success: KinEngineAdjustApplyResult,
    error,
  }),
  Rpc.make("kin.engine.adjustUndo", {
    payload: Schema.Struct({
      orgId: KinOrgId,
      space: Name,
      version: NonNegativeInt,
      backTo: NonNegativeInt,
    }),
    success: KinEngineAdjustUndoResult,
    error,
  }),
] as const;

export const KIN_ENGINE_ADJUST_RPC_SCOPES = {
  "kin.engine.adjustRead": AuthKinChatScope,
  "kin.engine.adjustPreview": AuthKinChatScope,
  "kin.engine.adjustApply": AuthKinChatScope,
  "kin.engine.adjustUndo": AuthKinChatScope,
} as const;
