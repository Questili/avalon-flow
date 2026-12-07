import { cashRules, partnerPhone, partnerRoute } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "behind.many",
  "160 expenses behind a partner balance",
  partnerRoute,
  "Paper swatches – order 150",
  {
    phone: partnerPhone,
    setup: cashRules("entries-many"),
    covers: ["web.money-pages.empty-page-rows-length-0.huge"],
  },
);
