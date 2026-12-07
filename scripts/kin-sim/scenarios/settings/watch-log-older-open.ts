import { settings, tap } from "./fixtures.ts";
import { noFollowUps, yesterdayLog } from "./watch-fixtures.ts";

export default settings({
  name: "watch-log-older-open",
  title: "What Avalon Flow checked: an earlier day with a fold of four checks",
  page: "watches",
  covers: [
    "web.what-avalon-flow-checked.variant-opened",
    "web.what-avalon-flow-checked.variant-unfolded",
  ],
  rules: [noFollowUps, ...yesterdayLog],
  steps: [
    tap("Earlier"),
    tap('css=button[aria-label$=": 4 checks, nothing new"]'),
    tap('css=button:text-is("4 checks, nothing new")'),
  ],
  text: "Paper edition 1",
});
