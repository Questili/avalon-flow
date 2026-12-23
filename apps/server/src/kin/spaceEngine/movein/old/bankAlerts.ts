/** An alert's entry a statement of its account and days doesn't have. */
export interface AlertGap {
  readonly key: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly direction: "debit" | "credit" | null;
}

/** How a statement and the bank alerts of its account and days agree, for its review card. */
export interface AlertCheck {
  /** Rows that are an alert's entry already: one entry, not two. */
  readonly merged: number;
  readonly notOnStatement: ReadonlyArray<AlertGap>;
  /** Rows from the first alert's day on that no alert has. */
  readonly notInAlerts: number;
  readonly alertsSince: string;
}
