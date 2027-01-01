import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import {
  AvalonEngineDraftView,
  AvalonEngineProblemLine,
  AvalonEngineValueType,
} from "./avalonEngine.ts";
import { AvalonEngineIcon } from "./avalonEngineIcon.ts";

/**
 * Hand-editing a Space's words, steps, choices, numbers in rules, and fields shown: looks take
 * effect at once with undo; meaning goes through the same draft, check and publish card.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;

export const AvalonEngineAdjustStage = Schema.Struct({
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
export type AvalonEngineAdjustStage = typeof AvalonEngineAdjustStage.Type;

export const AvalonEngineAdjustChoice = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  records: NonNegativeInt,
  pinned: Schema.Boolean,
  pinnedReason: Schema.optional(Words),
});
export type AvalonEngineAdjustChoice = typeof AvalonEngineAdjustChoice.Type;

export const AvalonEngineAdjustField = Schema.Struct({
  name: Name,
  label: Words,
  type: AvalonEngineValueType,
  auto: Schema.Boolean,
  need: Schema.Boolean,
  choices: Schema.optional(Schema.Array(AvalonEngineAdjustChoice)),
});
export type AvalonEngineAdjustField = typeof AvalonEngineAdjustField.Type;

export const AvalonEngineAdjustMove = Schema.Struct({
  id: Name,
  label: Words,
});
export type AvalonEngineAdjustMove = typeof AvalonEngineAdjustMove.Type;

export const AvalonEngineAdjustNumber = Schema.Struct({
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
export type AvalonEngineAdjustNumber = typeof AvalonEngineAdjustNumber.Type;

export const AvalonEngineAdjustKind = Schema.Struct({
  kind: Name,
  one: Words,
  many: Words,
  add: Words,
  posted: Schema.Boolean,
  records: NonNegativeInt,
  stages: Schema.Array(AvalonEngineAdjustStage),
  fields: Schema.Array(AvalonEngineAdjustField),
  moves: Schema.Array(AvalonEngineAdjustMove),
  numbers: Schema.Array(AvalonEngineAdjustNumber),
});
export type AvalonEngineAdjustKind = typeof AvalonEngineAdjustKind.Type;

export const AvalonEngineAdjustBlock = Schema.Struct({
  id: Name,
  label: Words,
  kind: Name,
  mode: Schema.Literals(["list", "record"]),
  shown: Schema.Array(Name),
  available: Schema.Array(Schema.Struct({ name: Name, label: Words })),
});
export type AvalonEngineAdjustBlock = typeof AvalonEngineAdjustBlock.Type;

export const AvalonEngineAdjustScreen = Schema.Struct({
  screen: Name,
  label: Words,
  of: Schema.optional(Name),
  blocks: Schema.Array(AvalonEngineAdjustBlock),
});
export type AvalonEngineAdjustScreen = typeof AvalonEngineAdjustScreen.Type;

export const AvalonEngineAdjustView = Schema.Struct({
  space: Name,
  name: Words,
  icon: Schema.optional(AvalonEngineIcon),
  version: NonNegativeInt,
  draftWaits: Schema.Boolean,
  kinds: Schema.Array(AvalonEngineAdjustKind),
  screens: Schema.Array(AvalonEngineAdjustScreen),
});
export type AvalonEngineAdjustView = typeof AvalonEngineAdjustView.Type;

export const AvalonEngineAdjustStageEdit = Schema.Struct({
  /** Existing stage id, or omitted for a new stage. */
  id: Schema.optional(Name),
  label: Words.check(Schema.isMaxLength(80)),
});
export type AvalonEngineAdjustStageEdit = typeof AvalonEngineAdjustStageEdit.Type;

export const AvalonEngineAdjustStageMove = Schema.Struct({
  from: Name,
  to: Name,
});
export type AvalonEngineAdjustStageMove = typeof AvalonEngineAdjustStageMove.Type;

export const AvalonEngineAdjustChoiceEdit = Schema.Struct({
  field: Name,
  options: Schema.Array(Words.check(Schema.isMaxLength(80))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(40),
  ),
});
export type AvalonEngineAdjustChoiceEdit = typeof AvalonEngineAdjustChoiceEdit.Type;

export const AvalonEngineAdjustChoiceMove = Schema.Struct({
  field: Name,
  from: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  to: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))),
});
export type AvalonEngineAdjustChoiceMove = typeof AvalonEngineAdjustChoiceMove.Type;

export const AvalonEngineAdjustNumberEdit = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  value: Schema.Number,
  say: Schema.optional(Words.check(Schema.isMaxLength(200))),
});
export type AvalonEngineAdjustNumberEdit = typeof AvalonEngineAdjustNumberEdit.Type;

export const AvalonEngineAdjustKindPatch = Schema.Struct({
  kind: Name,
  one: Schema.optional(Words.check(Schema.isMaxLength(80))),
  many: Schema.optional(Words.check(Schema.isMaxLength(80))),
  add: Schema.optional(Words.check(Schema.isMaxLength(80))),
  fieldLabels: Schema.optional(Schema.Record(Name, Words.check(Schema.isMaxLength(80)))),
  moveLabels: Schema.optional(Schema.Record(Name, Words.check(Schema.isMaxLength(80)))),
  stages: Schema.optional(
    Schema.Array(AvalonEngineAdjustStageEdit).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
  stageMoves: Schema.optional(Schema.Array(AvalonEngineAdjustStageMove)),
  choices: Schema.optional(Schema.Array(AvalonEngineAdjustChoiceEdit)),
  choiceMoves: Schema.optional(Schema.Array(AvalonEngineAdjustChoiceMove)),
  numbers: Schema.optional(Schema.Array(AvalonEngineAdjustNumberEdit)),
});
export type AvalonEngineAdjustKindPatch = typeof AvalonEngineAdjustKindPatch.Type;

export const AvalonEngineAdjustBlockPatch = Schema.Struct({
  screen: Name,
  block: Name,
  label: Schema.optional(Words.check(Schema.isMaxLength(80))),
  shown: Schema.optional(Schema.Array(Name).check(Schema.isMinLength(1), Schema.isMaxLength(40))),
});
export type AvalonEngineAdjustBlockPatch = typeof AvalonEngineAdjustBlockPatch.Type;

export const AvalonEngineAdjustPatch = Schema.Struct({
  name: Schema.optional(Words.check(Schema.isMaxLength(80))),
  icon: Schema.optional(AvalonEngineIcon),
  kinds: Schema.optional(Schema.Array(AvalonEngineAdjustKindPatch)),
  blocks: Schema.optional(Schema.Array(AvalonEngineAdjustBlockPatch)),
});
export type AvalonEngineAdjustPatch = typeof AvalonEngineAdjustPatch.Type;

export const AvalonEngineAdjustImpact = Schema.Struct({
  kind: Name,
  kindLabel: Words,
  records: NonNegativeInt,
  say: Words,
  severity: Schema.Literals(["move", "warn", "block"]),
});
export type AvalonEngineAdjustImpact = typeof AvalonEngineAdjustImpact.Type;

/** One word people read on records they have, before and after. */
export const AvalonEngineAdjustRename = Schema.Struct({
  id: Schema.String,
  what: Schema.Literals(["kind", "stage", "choice", "field", "button"]),
  from: Words,
  to: Words,
  /** How many records read it now, and what those are called in that number. */
  records: NonNegativeInt,
  things: Words,
});
export type AvalonEngineAdjustRename = typeof AvalonEngineAdjustRename.Type;

export const AvalonEngineAdjustWords = Schema.Struct({
  renames: Schema.Array(AvalonEngineAdjustRename),
  /** Names that now mean another thing than before; `other` is the one it changed places with. */
  moved: Schema.Array(Schema.Struct({ name: Words, other: Schema.optional(Words) })),
});
export type AvalonEngineAdjustWords = typeof AvalonEngineAdjustWords.Type;

export const AvalonEngineAdjustPreview = Schema.Struct({
  kind: Schema.Literals(["none", "looks", "meaning"]),
  summary: Schema.Array(Words),
  impact: Schema.Array(AvalonEngineAdjustImpact),
  problems: Schema.Array(AvalonEngineProblemLine),
  canApply: Schema.Boolean,
  /** Words in use that saving would change at once. An owner is asked about them first. */
  words: Schema.optional(AvalonEngineAdjustWords),
});
export type AvalonEngineAdjustPreview = typeof AvalonEngineAdjustPreview.Type;

export const AvalonEngineAdjustApplyResult = Schema.Union([
  Schema.TaggedStruct("applied", {
    version: NonNegativeInt,
    undoFrom: NonNegativeInt,
    summary: Schema.Array(Words),
  }),
  Schema.TaggedStruct("draft", {
    draft: AvalonEngineDraftView,
    summary: Schema.Array(Words),
    moves: NonNegativeInt,
  }),
]);
export type AvalonEngineAdjustApplyResult = typeof AvalonEngineAdjustApplyResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineAdjustRpcs = [
  Rpc.make("avalon.engine.adjustRead", {
    payload: Schema.Struct({ orgId: AvalonOrgId, space: Name }),
    success: AvalonEngineAdjustView,
    error,
  }),
  Rpc.make("avalon.engine.adjustPreview", {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      space: Name,
      version: NonNegativeInt,
      patch: AvalonEngineAdjustPatch,
    }),
    success: AvalonEngineAdjustPreview,
    error,
  }),
  Rpc.make("avalon.engine.adjustApply", {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      space: Name,
      version: NonNegativeInt,
      patch: AvalonEngineAdjustPatch,
      overDraft: Schema.optional(Schema.Boolean),
      /** The ids of the renames the owner was shown and said yes to. Any other is refused. */
      renamed: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(500))),
    }),
    success: AvalonEngineAdjustApplyResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_ADJUST_RPC_SCOPES = {
  "avalon.engine.adjustRead": AuthAvalonChatScope,
  "avalon.engine.adjustPreview": AuthAvalonChatScope,
  "avalon.engine.adjustApply": AuthAvalonChatScope,
} as const;
