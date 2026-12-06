import { scene } from "./fixtures.ts";
import { moneySummary } from "./summary-fixtures.ts";

export default scene(
  "month.categories",
  "The month breaks paid expenses into categories",
  "money?money=month",
  "Spent by category",
  {
    setup: moneySummary("spent"),
    phone: "Money → tap the month under This month and next",
    covers: ["phone.money-page.categories"],
  },
);
