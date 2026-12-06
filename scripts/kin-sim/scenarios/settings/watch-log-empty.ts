import { settings } from "./fixtures.ts";
import { noFollowUps, nothingChecked } from "./watch-fixtures.ts";

export default settings({
  name: "watch-log-empty",
  title: "What Avalon Flow checked: no checks or follow-ups",
  page: "watches",
  covers: [
    "web.what-avalon-flow-checked.empty-followups-length-0",
    "web.what-avalon-flow-checked.empty-props-log-rows-length-0-props-empty-null",
  ],
  rules: [noFollowUps, nothingChecked],
  text: "Avalon Flow isn't checking anything yet. Follow-ups an agent promises show here too.",
});
