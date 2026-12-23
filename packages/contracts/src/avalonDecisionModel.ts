import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const AvalonDecisionVerdict = Schema.Literals(["yes", "no", "unsure"]);
export type AvalonDecisionVerdict = typeof AvalonDecisionVerdict.Type;

const AvalonDecisionQuestionSchema = Schema.Struct({
  id: TrimmedNonEmptyString,
  instructions: TrimmedNonEmptyString,
  criteria: Schema.optional(
    Schema.Struct({
      true: TrimmedNonEmptyString,
      false: TrimmedNonEmptyString,
    }),
  ),
});
export type AvalonDecisionQuestion = typeof AvalonDecisionQuestionSchema.Type;

export const AvalonDecisionRequest = Schema.Struct({
  state: Schema.Unknown,
  questions: Schema.Array(AvalonDecisionQuestionSchema),
});
export type AvalonDecisionRequest = typeof AvalonDecisionRequest.Type;

export type AvalonDecisionAnswer =
  | {
      readonly _tag: "calibrated";
      readonly questionId: string;
      readonly probability: number;
    }
  | {
      readonly _tag: "uncalibrated";
      readonly questionId: string;
      readonly verdict: AvalonDecisionVerdict;
      readonly probability: null;
    };

export interface AvalonDecisionResponse {
  readonly providerKind: string;
  readonly model: string;
  readonly answers: Readonly<Record<string, AvalonDecisionAnswer>>;
}

export const AvalonConnectionToolMarks = Schema.Struct({
  sendsMoney: AvalonDecisionVerdict,
  sendsMail: AvalonDecisionVerdict,
  changesAccess: AvalonDecisionVerdict,
  irreversibleDelete: AvalonDecisionVerdict,
  unsure: Schema.Boolean,
  ownerSet: Schema.Boolean,
  source: Schema.optional(Schema.Literals(["code", "smallModel", "fallback"])),
  lapsedFromAllowed: Schema.optional(Schema.Boolean),
});
export type AvalonConnectionToolMarks = typeof AvalonConnectionToolMarks.Type;

export const AvalonConnectionToolAudience = Schema.Literals(["teammates", "owner_only"]);
export type AvalonConnectionToolAudience = typeof AvalonConnectionToolAudience.Type;

/**
 * Why a callable tool waits for a person's tap when nobody owner-level chose that. `changed*`:
 * an owner-level Allowed lapsed because the vendor changed the tool after it was chosen.
 */
export const AvalonConnectionToolHold = Schema.Literals([
  "not_judged",
  "unsure",
  "sends_money",
  "sends_mail",
  "changed",
  "changed_sends_money",
  "changed_sends_mail",
]);
export type AvalonConnectionToolHold = typeof AvalonConnectionToolHold.Type;
