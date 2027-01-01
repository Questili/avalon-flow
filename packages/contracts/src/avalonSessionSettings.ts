import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { NonNegativeInt } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AvalonSessionCompactAtTokens = NonNegativeInt.pipe(
  Schema.decodeTo(
    NonNegativeInt,
    SchemaTransformation.transform({
      decode: (tokens) => Math.min(800_000, Math.max(100_000, tokens)),
      encode: (tokens) => tokens,
    }),
  ),
);

// Change the built-in model for Avalon background checks here.
export const DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-haiku-5-5",
  options: [{ id: "effort", value: "medium" }],
};

const withDefault = Schema.withDecodingDefault;
const on = Schema.Boolean.pipe(withDefault(Effect.succeed(true)));
const off = Schema.Boolean.pipe(withDefault(Effect.succeed(false)));
const togglePatch = Schema.optionalKey(Schema.Boolean);
const Placement = Schema.Literals(["first_block", "system"]);
// Absent uses the built-in selection; null uses each agent’s own model.
export const backgroundModel = Schema.optionalKey(Schema.NullOr(ModelSelection));
export const backgroundModelPatch = Schema.optionalKey(
  Schema.Union([backgroundModel.schema, Schema.Literal("default")]),
);
/**
 * Why a model was refused: "list" when its provider's full model list lacked it, "provider" when
 * the provider turned a launched turn away. A refusal stored without one reads as "provider".
 */
export const ModelRefusalKind = Schema.Literals(["list", "provider"]);
export type ModelRefusalKind = typeof ModelRefusalKind.Type;
/** Hidden models refused here, with when (epoch ms) and why; un-hiding one clears both. */
export const refusalFields = {
  refusedAt: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
  refusedKind: Schema.optionalKey(Schema.Record(Schema.String, ModelRefusalKind)),
};
export const hiddenModelPatch = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({
    ...fields,
    hidden: Schema.Boolean,
    refusedAt: Schema.optionalKey(Schema.Number),
    refusalKind: Schema.optionalKey(ModelRefusalKind),
    /** Un-hides only a model refused for this reason, never the owner's own hide. */
    ifRefusedBy: Schema.optionalKey(ModelRefusalKind),
  });

export const avalonServerSettingsFields = {
  /** @deprecated Decoded for older hosts and clients; supported agent providers need no switch. */
  avalonNonClaudeAgents: off,
  /** @deprecated Decoded for older hosts and clients; every turn speaks through avalon_send. */
  avalonTriggerSendOnly: on,
  /** A turn's progress updates leave the chat once its reply is posted; nothing is deleted. */
  avalonClearUpdatesAfterReply: off,
  avalonInstructionPlacement: Placement.pipe(withDefault(Effect.succeed("first_block" as const))),
  avalonSessionCarry: on,
  // Host-local: only the host's own settings file sets these; no client patch carries them.
  // On: live captures showed every copy reading its parent's whole cached prefix.
  avalonSessionFork: on,
  // On: an earlier outside read in a session ends its carry, and carried turns take its stamps.
  avalonSessionOutsideEndsCarry: off,
  avalonFirstReader: off,
  avalonFirstReaderInstructsAt: Schema.Finite.check(
    Schema.isBetween({ minimum: 0, maximum: 1 }),
  ).pipe(withDefault(Effect.succeed(0.3))),
  /** @deprecated Decoded for older hosts; a copy always keeps the store time of the session it copies. */
  avalonForkShortCache: off,
  avalonSessionUpkeep: on,
  // A carried session starts fresh past this. Every model call re-reads the cached context, so
  // near 115k tokens a carried turn costs what a fresh one does; this keeps a little past that.
  avalonSessionCompactAtTokens: AvalonSessionCompactAtTokens.pipe(
    withDefault(Effect.succeed(150_000)),
  ),
};

export const avalonServerSettingsPatchFields = {
  avalonNonClaudeAgents: togglePatch,
  avalonTriggerSendOnly: togglePatch,
  avalonClearUpdatesAfterReply: togglePatch,
  avalonInstructionPlacement: Schema.optionalKey(Placement),
  avalonSessionCarry: togglePatch,
  // Accepted for older clients; ignored when applying a patch.
  avalonSessionUpkeep: togglePatch,
  avalonSessionCompactAtTokens: Schema.optionalKey(AvalonSessionCompactAtTokens),
};
