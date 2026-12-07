import { failed, settings } from "./fixtures.ts";
import { nothingChecked } from "./watch-fixtures.ts";

export default settings({
  name: "watch-followups-failed",
  title: "What Avalon Flow checked: the follow-ups read failed",
  page: "watches",
  covers: ["web.what-avalon-flow-checked.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.watches.followUps"), nothingChecked],
  text: "Couldn't load the follow-ups.",
});
