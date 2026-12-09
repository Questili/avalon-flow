import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const KinDecisionVerdict = Schema.Literals(["yes", "no", "unsure"]);
export type KinDecisionVerdict = typeof KinDecisionVerdict.Type;

const KinDecisionQuestionSchema = Schema.Struct({
  id: TrimmedNonEmptyString,
  instructions: TrimmedNonEmptyString,
  criteria: Schema.optional(
    Schema.Struct({
      true: TrimmedNonEmptyString,
      false: TrimmedNonEmptyString,
    }),
  ),
});
export type KinDecisionQuestion = typeof KinDecisionQuestionSchema.Type;

export const KinDecisionRequest = Schema.Struct({
  state: Schema.Unknown,
  questions: Schema.Array(KinDecisionQuestionSchema),
});
export type KinDecisionRequest = typeof KinDecisionRequest.Type;

export type KinDecisionAnswer =
  | {
      readonly _tag: "calibrated";
      readonly questionId: string;
      readonly probability: number;
    }
  | {
      readonly _tag: "uncalibrated";
      readonly questionId: string;
      readonly verdict: KinDecisionVerdict;
      readonly probability: null;
    };

export interface KinDecisionResponse {
  readonly providerKind: string;
  readonly model: string;
  readonly answers: Readonly<Record<string, KinDecisionAnswer>>;
}

export const KinConnectionToolMarks = Schema.Struct({
  sendsMoney: KinDecisionVerdict,
  sendsMail: KinDecisionVerdict,
  changesAccess: KinDecisionVerdict,
  irreversibleDelete: KinDecisionVerdict,
  unsure: Schema.Boolean,
  ownerSet: Schema.Boolean,
  source: Schema.optional(Schema.Literals(["code", "smallModel", "fallback"])),
  lapsedFromAllowed: Schema.optional(Schema.Boolean),
});
export type KinConnectionToolMarks = typeof KinConnectionToolMarks.Type;

export const KinConnectionToolAudience = Schema.Literals(["teammates", "owner_only"]);
export type KinConnectionToolAudience = typeof KinConnectionToolAudience.Type;

/**
 * Why a callable tool waits for a person's tap when nobody owner-level chose that. `changed*`:
 * an owner-level Allowed lapsed because the vendor changed the tool after it was chosen.
 */
export const KinConnectionToolHold = Schema.Literals([
  "not_judged",
  "unsure",
  "sends_money",
  "sends_mail",
  "changed",
  "changed_sends_money",
  "changed_sends_mail",
]);
export type KinConnectionToolHold = typeof KinConnectionToolHold.Type;
