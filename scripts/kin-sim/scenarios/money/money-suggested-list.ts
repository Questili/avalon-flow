import { scene } from "./fixtures.ts";
import { moneySummary } from "./summary-fixtures.ts";

export default scene(
  "look.suggested",
  "An agent suggests an expense for the owner to review",
  "money?money=look",
  "Printed sample pack",
  {
    setup: moneySummary("suggested"),
    phone: "Money → To look at",
    covers: [
      "web.money-suggested.variant-keep-allowed",
      "phone.money-page.suggested",
      "phone.money.suggested.list",
      "phone.money.suggested.keep",
    ],
  },
);
