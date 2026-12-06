import { KIN_MONEY_PARTS } from "@t3tools/contracts";

import { forecastPage, forecastPhone } from "./forecast-fixtures.ts";
import { hang, plainMoney, scene } from "./fixtures.ts";

const [, , forecast] = KIN_MONEY_PARTS;

export default scene(
  `${forecast}.loading`,
  "Next 30 days is waiting for a forecast",
  forecastPage,
  "Loading Next 30 days",
  {
    rules: [plainMoney, hang(`kin.work.${forecast}`)],
    phone: forecastPhone,
    covers: ["web.money-owed-back.loading", "web.money-owed-back.loading-state-tag-loading"],
  },
);
