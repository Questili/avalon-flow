import { settings, tap } from "./fixtures.ts";
import { earlierLogRefused, noFollowUps } from "./watch-fixtures.ts";

export default settings({
  name: "watch-log-older-failed",
  title: "What Avalon Flow checked: an earlier day refused to load",
  page: "watches",
  covers: ["web.what-avalon-flow-checked.failed-read-failed-2"],
  rules: [noFollowUps, ...earlierLogRefused],
  steps: [tap("Earlier")],
  text: "Couldn't load what Avalon Flow checked.",
});
