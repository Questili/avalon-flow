import { cashRules, partnerPhone, partnerRoute } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "behind.one",
  "One expense behind a partner balance",
  partnerRoute,
  "Paper swatches – order 1",
  {
    phone: partnerPhone,
    setup: cashRules("entries-one"),
    covers: ["web.money-pages.empty-page-rows-length-0.one"],
  },
);
