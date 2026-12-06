import { cashRules } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "home.bank-estimate",
  "Bank figure: money since the statement is estimated",
  "money",
  "Estimate",
  {
    phone: "Money",
    rules: cashRules("estimated"),
    covers: [
      "web.money-home.variant-props-estimate",
      "web.money-home.badge-warning-kin-money-home-estimate",
      "phone.money.bank.figure",
      "phone.money.bank.estimate",
    ],
  },
);
