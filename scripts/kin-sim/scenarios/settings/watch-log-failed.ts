import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "watch-log-failed",
  title: "What Avalon Flow checked: today's log failed",
  page: "watches",
  covers: [
    "web.what-avalon-flow-checked.failed-failed-asyncresult-isfailure-result",
    "web.what-avalon-flow-checked.failed-read-failed",
  ],
  rules: [failed("kin.watches.log")],
  text: "Couldn't load what Avalon Flow checked.",
});
