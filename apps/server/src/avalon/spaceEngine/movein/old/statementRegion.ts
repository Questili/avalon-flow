/**
 * What a country decides for a statement from it: the ways an expense is paid, how a numeric date
 * is ordered, which currency an unlabelled statement is in, the banks it may name and the payment
 * rails its narrations start with. What it decides for a company in it is contracts' `avalonRegion.ts`.
 */

export type DateOrder = "dmy" | "mdy";

export interface StatementRegion {
  readonly currency: string;
  /** How an expense here is paid, as the expenses template offers it. */
  readonly paidWith: ReadonlyArray<string>;
  readonly dateOrder: DateOrder;
  /** Banks of this country, as their statements name them: the name to show. */
  readonly banks: ReadonlyArray<readonly [RegExp, string]>;
  /** Something only this country's statements print, such as an IFSC code. */
  readonly marker?: RegExp;
  /** Payment rails a narration starts with, lower case: "upi", "ach". */
  readonly rails: ReadonlyArray<string>;
}

const INDIA: StatementRegion = {
  // oxlint-disable-next-line t3code/avalon-one-format -- the region descriptor is where India's currency lives.
  currency: "INR",
  paidWith: ["card", "upi", "bank", "cash"],
  dateOrder: "dmy",
  banks: [
    [/\bhdfc\b/i, "HDFC Bank"],
    [/\bicici\b/i, "ICICI Bank"],
    [/\baxis bank\b/i, "Axis Bank"],
    [/\bkotak\b/i, "Kotak Mahindra Bank"],
    [/\bstate bank of india\b|\bsbi\b/i, "State Bank of India"],
    [/\byes bank\b/i, "Yes Bank"],
    [/\bidfc first\b/i, "IDFC FIRST Bank"],
    [/\bindusind\b/i, "IndusInd Bank"],
    [/\brbl bank\b/i, "RBL Bank"],
    [/\bfederal bank\b/i, "Federal Bank"],
    [/\bbank of baroda\b/i, "Bank of Baroda"],
    [/\bpunjab national bank\b/i, "Punjab National Bank"],
    [/\bcanara bank\b/i, "Canara Bank"],
    [/\bunion bank of india\b/i, "Union Bank of India"],
    [/\bau small finance\b/i, "AU Small Finance Bank"],
  ],
  marker: /\bifsc\b|\b[A-Z]{4}0[A-Z0-9]{6}\b/,
  rails: ["upi", "neft", "imps", "rtgs", "nach", "ecs", "p2m", "p2a"],
};

const US: StatementRegion = {
  currency: "USD",
  paidWith: ["card", "ach", "wire", "check", "cash"],
  dateOrder: "mdy",
  banks: [
    [/\bchase\b/i, "Chase"],
    [/\bbank of america\b/i, "Bank of America"],
    [/\bwells fargo\b/i, "Wells Fargo"],
    [/\bcapital one\b/i, "Capital One"],
  ],
  marker: /\brouting (?:no|number)\b|\baba\b/i,
  rails: ["ach", "zelle", "wire", "venmo"],
};

const UK: StatementRegion = {
  currency: "GBP",
  paidWith: ["card", "bank", "direct debit", "cash"],
  dateOrder: "dmy",
  banks: [
    [/\bbarclays\b/i, "Barclays"],
    [/\blloyds\b/i, "Lloyds Bank"],
    [/\bnatwest\b/i, "NatWest"],
    [/\bmonzo\b/i, "Monzo"],
  ],
  marker: /\bsort code\b/i,
  rails: ["bacs", "chaps", "fps", "dd"],
};

const STATEMENT_REGIONS: ReadonlyArray<StatementRegion> = [INDIA, US, UK];

/** The company's region, by its home currency; none for a currency no row has. */
export const companyRegion = (home: string): StatementRegion | undefined =>
  STATEMENT_REGIONS.find((region) => region.currency === home);

/** How an expense is paid where no region says: ways every country has. */
export const NEUTRAL_PAID_WITH: ReadonlyArray<string> = ["card", "bank", "cash"];
