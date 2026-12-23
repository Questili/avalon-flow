import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const replySchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("transaction"),
    status: Schema.Literals([
      "completed",
      "failed",
      "pending",
      "reversed",
      "refunded",
      "credited_back",
    ]),
    direction: Schema.Literals(["debit", "credit"]),
    amount: Schema.String,
    currency: Schema.NullOr(Schema.String),
    account: Schema.String,
    date_printed: Schema.String,
    date: Schema.String,
    reference: Schema.NullOr(Schema.String),
    counterparty: Schema.NullOr(Schema.String),
    balance: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literals(["other", "unsure"]) }),
]).annotate({ kinTrailingProse: true });

export type AlertProposal = Extract<typeof replySchema.Type, { kind: "transaction" }>;

export class BankAlertReaderUnavailable extends Schema.TaggedError<
  BankAlertReaderUnavailable,
  { readonly brand: unique symbol }
>()("BankAlertReaderUnavailable", {}) {}

export class BankAlertReader extends Context.Service<
  BankAlertReader,
  {
    readonly read: (mail: {
      readonly subject: string;
      readonly text: string;
    }) => Effect.Effect<
      AlertProposal | "not_one_transaction" | "unsure",
      BankAlertReaderUnavailable
    >;
  }
>()("t3/kin/work/statements/BankAlertReader") {}

const unavailable = () => new BankAlertReaderUnavailable();

export const unavailableReader = BankAlertReader.of({
  read: Effect.fn("KinBankAlertReader.missing")(() => Effect.fail(unavailable())),
});
