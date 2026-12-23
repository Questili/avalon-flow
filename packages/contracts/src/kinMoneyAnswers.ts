import * as Schema from "effect/Schema";

import { KinTrimmedText } from "./kinChat.ts";
import { KinSacCode } from "./kinFinance.ts";
import { KinDay, KinSignedMoney } from "./kinMoney.ts";
import { KinRecordKey } from "./kinWork.ts";
/** One entry behind a figure in a person's words: what it was, its day, and its amount. */
export const KinFigureEntry = Schema.Struct({
  key: KinRecordKey,
  title: Schema.String,
  day: KinDay,
  /** Money out, and a refund a partner received, is negative. */
  money: KinSignedMoney,
});
export type KinFigureEntry = typeof KinFigureEntry.Type;

/** One line an invoice or quote bills: quantity times rate, under its SAC or HSN code. */
export const KinDocumentLine = Schema.Struct({
  description: KinTrimmedText.check(Schema.isMaxLength(300)),
  sac: Schema.NullOr(KinSacCode),
  /** A decimal, such as `3` or `2.5`. */
  quantity: Schema.String.check(Schema.isPattern(/^\d{1,9}(\.\d{1,3})?$/)),
  unit: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(20)))),
  /** As said, such as "₹1,200": templates read amounts the way an agent gives them. */
  rate: Schema.String.check(Schema.isMaxLength(40)),
  taxRate: Schema.optional(
    Schema.NullOr(
      Schema.String.check(Schema.isPattern(/^(?:100|\d{1,2}(?:\.\d{1,3})?)$/)),
    ).annotate({
      description:
        "The line's tax percent, such as 5, only when the person gave this line its own rate; 0 for no tax. Left out, the invoice's usual rate applies.",
    }),
  ),
});
export type KinDocumentLine = typeof KinDocumentLine.Type;
