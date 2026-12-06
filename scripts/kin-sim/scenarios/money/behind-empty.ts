import { cashRules, partner } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

const figure = encodeURIComponent(
  JSON.stringify([partner.name, "person", partner.partnerPersonId]) + "\n" + partner.label,
);

export default scene(
  "behind.empty",
  "Partner figure with a balance but no individual entries",
  `money?money=entries&figure=${figure}`,
  "Nothing is behind this figure now.",
  {
    phone: "Money → Partners → Rhea Kapoor is owed",
    setup: cashRules("partner"),
    covers: ["web.money-pages.empty-page-rows-length-0", "phone.money-page.nothing-behind"],
  },
);
