import { scene } from "./fixtures.ts";

export default scene(
  "month.figure-without-entries",
  "Monthly totals with no payments or expenses to open",
  "money?money=month",
  "Received",
  {
    covers: ["web.money-pages.loading-open-null"],
  },
);
