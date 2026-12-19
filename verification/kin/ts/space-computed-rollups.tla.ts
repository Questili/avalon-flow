// Spaces v2.5: customRegisterSource.customPlan projects fields before evaluation;
// registerRelations.registerRollups groups visible reverse links by currency.
// One order, two lines (one can move to another order), and a linked client.
// -1 denotes an absent cell, never a zero-valued amount.
type Viewer = "owner" | "member_no_money" | "member_money_no_clients";
type Currency = "USD" | "EUR";
let viewer: Viewer = "owner";
let orderVisible = true;
let sensitiveQty = false;
// A public points rate or a monetary unit price.
let moneyPrice = true;
let qty = 2;
let price = 4;
let firstVisible = true;
let secondVisible = true;
let secondLinked = true;
let secondCurrency: Currency = "USD";
let clientVisible = true;
let tier: "X" | "Y" = "X";

export function readAs(role: Viewer) {
  viewer = role;
}
export function editOrder(units: 2 | 4, rate: 4 | 6, sensitive: boolean) {
  qty = units;
  price = rate;
  sensitiveQty = sensitive;
}
export function changePriceKind() {
  moneyPrice = !moneyPrice;
}
export function labelRows(order: boolean, first: boolean, second: boolean) {
  orderVisible = order;
  firstVisible = first;
  secondVisible = second;
}
export function editLine(linked: boolean, currency: Currency) {
  secondLinked = linked;
  secondCurrency = currency;
}
export function editClient(shared: boolean, value: "X" | "Y") {
  clientVisible = shared;
  tier = value;
}

const money = () => viewer !== "member_no_money";
const clients = () => viewer !== "member_money_no_clients";
const unitsCell = () => (orderVisible && (!sensitiveQty || money()) ? qty : -1);
const priceCell = () => (orderVisible && (!moneyPrice || money()) ? price : -1);
const derived = () => (unitsCell() < 0 || priceCell() < 0 ? -1 : unitsCell() * priceCell());
const first = () => orderVisible && firstVisible;
const second = () => orderVisible && secondLinked && secondVisible;
const count = () => (first() ? 1 : 0) + (second() ? 1 : 0);
const inFirst = (code: Currency) => first() && money() && code === "USD";
const inSecond = (code: Currency) => second() && money() && code === secondCurrency;
const sum = (code: Currency) => (inFirst(code) ? 8 : 0) + (inSecond(code) ? 12 : 0);
const avg = (code: Currency) => (inFirst(code) && inSecond(code) ? sum(code) / 2 : sum(code));
const matches = () => orderVisible && clientVisible && clients() && tier === "X";

export const DerivedFieldNeverUsesHiddenInput = () =>
  derived() ===
  (orderVisible && (viewer !== "member_no_money" || (!moneyPrice && !sensitiveQty))
    ? qty * price
    : -1);

export const RollupExcludesHiddenChildren = () =>
  count() ===
    (orderVisible ? (firstVisible ? 1 : 0) + (secondVisible && secondLinked ? 1 : 0) : 0) &&
  sum("USD") + sum("EUR") ===
    (orderVisible && viewer !== "member_no_money"
      ? (firstVisible ? 8 : 0) + (secondVisible && secondLinked ? 12 : 0)
      : 0);

export const CrossRegisterFilterNeverLeaksHiddenTarget = () =>
  matches() ===
  (tier === "X" && clientVisible && orderVisible && viewer !== "member_money_no_clients");

export const CurrencyTotalsNeverMix = () =>
  sum("EUR") === (second() && money() && secondCurrency === "EUR" ? 12 : 0) &&
  avg("EUR") === sum("EUR") &&
  avg("USD") === (sum("USD") === 20 ? 10 : sum("USD"));
