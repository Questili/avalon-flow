import { cashRules, partnerPhone, partnerRoute } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "behind.empty",
  "Partner figure with a balance but no individual entries",
  partnerRoute,
  "Nothing is behind this figure now.",
  {
    phone: partnerPhone,
    setup: cashRules("partner"),
    covers: ["web.money-pages.empty-page-rows-length-0", "phone.money-page.nothing-behind"],
  },
);
