import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "standing-rules-failed",
  title: "Standing rules: read failed",
  page: "rules",
  covers: ["web.settings-standing-rules.failed-const-problem-asyncresult-isfailure-result"],
  rules: [failed("kin.memory.readRules")],
  text: "Avalon Flow can't reach your memory repository right now.",
});
