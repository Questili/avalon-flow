/** One owed expense as the card shows it, what Confirm checks is still so before marking it repaid. */
export type Repaid = {
  readonly recordId: string;
  readonly key: string;
  readonly amountMinor: number;
  /** Its own day, `YYYY-MM-DD`: a line before it can't have paid it back. */
  readonly day?: string;
  readonly rev?: number;
  /** Who funded it, the partner's `id`. */
  readonly by?: string;
};

export type Candidate = {
  readonly kind: "invoice" | "expense";
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  /** `recorded`: the row is a payment already on the invoice, `paymentId`; nothing new is paid. */
  /** `open`: an open invoice offered for money nothing matched, only for the owner to pick. */
  readonly fit: "exact" | "tds" | "part" | "foreign" | "recorded" | "open" | "rate" | "over";
  /** The TDS a client deducted, when `fit` is tds. */
  readonly tdsMinor?: number;
  readonly paymentId?: string;
  /** An invoice's `seen` when matched: a confirm once it moved records nothing. Older reviews lack it. */
  readonly seen?: string;
  readonly score: number;
  readonly why: ReadonlyArray<string>;
  /** An expense's revision when read, for an ordinary expense match. */
  readonly rev?: number;
  /** A partner's expenses this row pays back; `recordId` is the first's. */
  readonly repays?: ReadonlyArray<Repaid>;
  readonly alreadyRepaid?: true;
};

export type Suggestion = {
  readonly action: "expense" | "transfer" | "ignore" | "later";
  readonly why?: string;
  readonly vendor?: string;
  readonly category?: string;
};

export type RowMatch = {
  readonly group: "matched" | "choose" | "unmatched";
  readonly candidates: ReadonlyArray<Candidate>;
  readonly suggestion: Suggestion;
};
