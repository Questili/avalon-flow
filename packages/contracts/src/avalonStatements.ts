import * as Schema from "effect/Schema";

export const AvalonStatementAction = Schema.Literals(["expense", "transfer", "ignore"]);
export type AvalonStatementAction = typeof AvalonStatementAction.Type;

/** A statement password: at most 128 characters, redacted from the moment it is decoded. */
export const AvalonStatementPassword = Schema.RedactedFromValue(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
);

export const AVALON_MONEY_IN_CHECK_CARD = "money_in_check";
