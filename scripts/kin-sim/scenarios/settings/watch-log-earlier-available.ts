import { settings } from "./fixtures.ts";
import { noFollowUps, yesterdayLog } from "./watch-fixtures.ts";

export default settings({
  name: "watch-log-earlier-available",
  title: "What Avalon Flow checked: earlier log is available",
  page: "watches",
  covers: ["web.what-avalon-flow-checked.variant-onearlier-undefined-log-earlier-null"],
  rules: [noFollowUps, yesterdayLog[1]],
  text: "Earlier",
});
