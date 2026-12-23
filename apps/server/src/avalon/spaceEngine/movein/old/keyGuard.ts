import { AvalonChatError, type AvalonRecordState } from "@t3tools/contracts";

import { LISTS, PRESET_IDS, TEAM_LIST_RESERVED } from "./lists.ts";

/**
 * The lists that hold money: the reserved registers that are not Avalon's built-in lists (expenses,
 * invoices, receipts, quotes, payments, bank transactions) and subscriptions, which Money reads.
 * A list paid over time (`payments`) or whose entries carry an amount (`amount`) holds money too.
 */
export const MONEY_LISTS: ReadonlyArray<string> = [
  ...TEAM_LIST_RESERVED.filter((id) => !Object.hasOwn(LISTS, id)),
  "subscriptions",
];
export type ListMoney = { readonly paidOverTime: boolean; readonly carriesAmount: boolean };
const holdsMoney = (list: string, money: ListMoney) =>
  MONEY_LISTS.includes(list) || money.paidOverTime || money.carriesAmount;

/** The one refusal a write through a coding agent's key meets at the repository. */
const KEY_REFUSED = new AvalonChatError({
  reason: "not_allowed",
  message:
    "A coding agent's key never deletes or archives anything, nor records or changes money: the person does that in Avalon Flow.",
});

/** An invoice in its open, unnumbered draft state: what `draft_invoice` makes. */
const invoiceDraft = (list: string, state: AvalonRecordState, numbered: boolean) =>
  list === "invoices" && state === "open" && !numbered;

/**
 * Whether a write marked with a coding agent's key may stand, on what the repository resolved:
 * never `dropped`; in a money list, only an invoice draft made, or priced from its own lines
 * (`amounts.priceDraft`: its amount and tax, nothing else) while it stays one.
 */
export const keyRefusal = (write: {
  readonly list: string;
  readonly money: ListMoney;
  readonly state: AvalonRecordState;
  readonly numbered: boolean;
  /** For a change: the entry as it stood, and the fields the change touches. */
  readonly before?: { readonly state: AvalonRecordState; readonly numbered: boolean };
  readonly touches?: ReadonlyArray<string>;
}) => {
  if (write.state === "dropped") return KEY_REFUSED;
  if (!holdsMoney(write.list, write.money)) return undefined;
  if (!invoiceDraft(write.list, write.state, write.numbered)) return KEY_REFUSED;
  if (write.before === undefined) return undefined;
  const pricing = (write.touches ?? []).every((field) => field === "amount" || field === "tax");
  return invoiceDraft(write.list, write.before.state, write.before.numbered) && pricing
    ? undefined
    : KEY_REFUSED;
};

/**
 * A list the company made itself: none of Avalon's own (Work, Clients, Deals, Docs and the rest), no
 * money list, no preset and not the bank's, however named; what a key's entry tools work on.
 */
export const RESERVED_REGISTER_IDS: ReadonlySet<string> = new Set([
  ...TEAM_LIST_RESERVED,
  ...PRESET_IDS,
  ...MONEY_LISTS,
]);
export const companyList = (list: string, money: ListMoney, bank: boolean) =>
  !bank && !RESERVED_REGISTER_IDS.has(list) && !holdsMoney(list, money);
/** SQL over trusted names, for `sql.literal`: entry `r` is in a list the company made itself. */
export const companyListSql = (r: string) =>
  `(${r}.register_id NOT IN (${[...RESERVED_REGISTER_IDS].map((id) => `'${id}'`).join(", ")})
    AND EXISTS (SELECT 1 FROM avalon_registers g WHERE g.org_id = ${r}.org_id
      AND g.register_id = ${r}.register_id AND g.bank_register = 0
      AND COALESCE(json_extract(g.definition_json, '$.payments'), 0) <> 1
      AND COALESCE(json_extract(g.definition_json, '$.amount'), 0) <> 1))`;
export const moneyOf = (def: {
  readonly payments?: boolean | undefined;
  readonly amount: boolean;
}) => ({
  paidOverTime: def.payments === true,
  carriesAmount: def.amount,
});
