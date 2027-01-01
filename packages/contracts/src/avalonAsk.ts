import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { AVALON_MESSAGE_BODY_MAX_LENGTH, AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

import { AvalonText, AvalonTrimmedText, NonNegativeInt, PositiveInt } from "./baseSchemas.ts";

export const AVALON_ASK_BLOCKS_VERSION = 1;

const fallback = AvalonText.check(Schema.isMaxLength(600));
const id = AvalonTrimmedText.check(Schema.isMaxLength(40));
const label = AvalonTrimmedText.check(Schema.isMaxLength(80));
const fieldValue = AvalonText.check(Schema.isMaxLength(200));
const longText = AvalonText;
const inputFields = { id, label, fallback };

const showBlocks = [
  Schema.Struct({
    type: Schema.Literal("text"),
    text: longText,
    heading: Schema.optionalKey(Schema.Literal(true)),
    fallback,
  }),
  Schema.Struct({
    type: Schema.Literal("table"),
    rows: Schema.Array(
      Schema.Struct({ label, value: fieldValue, was: Schema.optionalKey(fieldValue) }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
    fallback,
  }),
] as const;

const askBlocks = [
  Schema.Struct({
    type: Schema.Literal("value"),
    ...inputFields,
    value: Schema.optionalKey(fieldValue),
    format: Schema.optionalKey(Schema.Literals(["text", "amount", "date", "email", "number"])),
  }),
  Schema.Struct({ type: Schema.Literal("words"), ...inputFields }),
] as const;

const showTypes = new Set<string>(showBlocks.map((block) => block.fields.type.literal));
const knownTypes = new Set([...showTypes, ...askBlocks.map((block) => block.fields.type.literal)]);
const unknownBlock = Schema.Struct({
  type: id.check(
    Schema.makeFilter((type) => !knownTypes.has(type), { expected: "an unknown block type" }),
  ),
  fallback,
});

export const AvalonAskBlock = Schema.Union([...showBlocks, ...askBlocks, unknownBlock]);
export type AvalonAskBlock = typeof AvalonAskBlock.Type;

const registryAction = Schema.Struct({
  action: AvalonTrimmedText.check(
    Schema.isMaxLength(60),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
  ),
});

export const AvalonAskButton = Schema.Struct({
  id,
  label,
  main: Schema.optionalKey(Schema.Literal(true)),
  does: Schema.Union([Schema.Literal("answer"), Schema.Literal("submit"), registryAction]),
  /** The host's facts line, drawn above the button. */
  line: Schema.optionalKey(fieldValue),
  /** The host marks actions that need the owner's or co-owner's own tap. */
  protected: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonAskButton = typeof AvalonAskButton.Type;

export const AvalonAskStatus = Schema.Struct({ text: fieldValue });
export type AvalonAskStatus = typeof AvalonAskStatus.Type;

export const AvalonAskBlocks = Schema.Struct({
  v: PositiveInt,
  wordsOnly: Schema.optionalKey(Schema.Literal(true)),
  show: Schema.Array(AvalonAskBlock).check(Schema.isMaxLength(12)),
  ask: Schema.Array(AvalonAskBlock).check(
    Schema.makeFilter((blocks) => blocks.every((block) => !showTypes.has(block.type)), {
      expected: "input blocks or unknown blocks",
    }),
  ),
  buttons: Schema.Array(AvalonAskButton).check(
    Schema.isMinLength(1),
    Schema.makeFilter((buttons) => buttons.filter((button) => button.main).length <= 1, {
      expected: "at most one main button",
    }),
  ),
  status: Schema.optionalKey(AvalonAskStatus),
});
export type AvalonAskBlocks = typeof AvalonAskBlocks.Type;

export const AVALON_ASK_SUBMIT_ACTION = "submit";

export const AvalonAskSubmit = Schema.Struct({
  button: id,
  values: Schema.optionalKey(Schema.Record(id, fieldValue)),
  /** A person's own words, bounded only as a message is, by the wire. */
  words: Schema.optionalKey(AvalonText.check(Schema.isMaxLength(AVALON_MESSAGE_BODY_MAX_LENGTH))),
});
export type AvalonAskSubmit = typeof AvalonAskSubmit.Type;

/**
 * An agent has only a box's label to say that it may stay empty ("Notes (optional)"), in the
 * language it writes to the person in: here, English and the app's own languages.
 */
const MAY_STAY_EMPTY =
  /optional|\bif any\b|opcional|optionnel|facultati[fv]|opcjonaln|необязательн|valfri|任意|可选|选填|선택 ?사항|\(선택\)/iu;

/** The first box a submit still needs: empty, and not marked optional. */
export const avalonAskNeeds = <Box extends { readonly id: string; readonly label: string }>(
  boxes: ReadonlyArray<Box>,
  valueOf: (box: Box) => string | null | undefined,
): Box | undefined => boxes.find((box) => !valueOf(box)?.trim() && !MAY_STAY_EMPTY.test(box.label));

const decodeBlocks = Schema.decodeUnknownOption(AvalonAskBlocks);

export function decodeAvalonAskBlocks(input: unknown): AvalonAskBlocks | null {
  try {
    return Option.getOrNull(decodeBlocks(input));
  } catch {
    return null;
  }
}

export const AvalonAsksDismissAllRpc = Rpc.make("avalon.asks.dismissAll", {
  payload: Schema.Struct({ orgId: AvalonOrgId }),
  success: Schema.Struct({ dismissed: NonNegativeInt, skipped: NonNegativeInt }),
  error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
});
