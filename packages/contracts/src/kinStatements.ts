import * as Schema from "effect/Schema";

export const KinStatementAction = Schema.Literals(["expense", "transfer", "ignore"]);
export type KinStatementAction = typeof KinStatementAction.Type;

/** A statement password: at most 128 characters, redacted from the moment it is decoded. */
export const KinStatementPassword = Schema.RedactedFromValue(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
);

export const KIN_MONEY_IN_CHECK_CARD = "money_in_check";
