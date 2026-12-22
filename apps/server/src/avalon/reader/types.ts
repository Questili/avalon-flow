import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

const OutsideSource = Schema.Literals(["mail", "github", "calendar", "helper", "web"]);
export type OutsideSource = typeof OutsideSource.Type;

export const OutsideItem = Schema.Struct({
  source: OutsideSource,
  itemId: Schema.String,
  origin: Schema.Struct({
    kind: Schema.String,
    known: Schema.Boolean,
    authenticated: Schema.Literals(["pass", "fail", "none"]),
  }),
  parts: Schema.Array(
    Schema.Struct({ kind: Schema.Literal("text"), label: Schema.String, text: Schema.String }),
  ),
  facts: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
  ),
});
export type OutsideItem = typeof OutsideItem.Type;

export const ReasonCode = Schema.Literals([
  "asks_for_reply",
  "asks_for_work",
  "money_or_invoice",
  "deadline",
  "decision_needed",
  "security_or_access",
  "new_contact",
  "update",
  "receipt_or_confirmation",
  "marketing",
  "nothing_new",
  "unreadable",
  "other",
]);
export type ReasonCode = typeof ReasonCode.Type;

const VerdictFields = Schema.Struct({
  attention: Schema.Literals(["now", "later", "never"]),
  reason: ReasonCode,
  instructs: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  impersonates: Schema.Boolean,
});
const decodeVerdictFields = Schema.decodeUnknownEffect(VerdictFields, {
  onExcessProperty: "error",
});

export const Verdict = Schema.Unknown.pipe(
  Schema.decodeTo(VerdictFields, {
    decode: SchemaGetter.transformEffect((input) =>
      decodeVerdictFields(input).pipe(Effect.mapError((error) => error.issue)),
    ),
    encode: SchemaGetter.passthroughSupertype(),
  }),
);
export type Verdict = typeof Verdict.Type;

export type Outcome = "wake" | "hold" | "drop";

export function decideOutcome(source: OutsideSource, verdict: Verdict, threshold: number): Outcome {
  if (
    verdict.attention === "now" ||
    verdict.instructs >= threshold ||
    verdict.impersonates ||
    verdict.reason === "unreadable"
  ) {
    return "wake";
  }
  return source === "github" && verdict.attention === "never" && verdict.reason === "marketing"
    ? "drop"
    : "hold";
}
