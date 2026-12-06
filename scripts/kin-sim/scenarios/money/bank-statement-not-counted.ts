import { cashRules } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "bank.statements-not-counted",
  "Bank detail: two statements don't count toward the figure",
  "money?money=bank",
  "Not counted yet",
  {
    phone: "Money → In the bank",
    setup: cashRules("exact"),
    covers: [
      "web.money-pages.variant-detail-hero-state-read",
      "web.money-pages.variant-detail-hero-state-read-2",
      "phone.money-page.not-counted",
      "phone.money.row.disabled",
    ],
  },
);
