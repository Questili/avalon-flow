import { failed, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-task-read-failed",
  title: "Teammate page: their tasks could not load",
  page: "team",
  covers: ["web.settings-team.failed-asyncresult-isfailure-result-2"],
  rules: [failed("kin.work.list")],
  steps: [tap("Open Zoya Sheikh")],
  text: "Couldn't load their tasks.",
  phone: "Settings → Team → Zoya Sheikh",
});
