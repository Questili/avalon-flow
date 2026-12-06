import { held, scroll, settings, tap } from "./fixtures.ts";
import { followUpListed, followUpTitle, nothingChecked } from "./watch-fixtures.ts";

export default settings({
  name: "watch-followup-stop-pending",
  title: "What Avalon Flow checked: stopping a follow-up has not answered",
  page: "watches",
  covers: [
    "web.what-avalon-flow-checked.role-view-stop-maystop",
    "web.what-avalon-flow-checked.pending-kin-follow-up-copy-stopfor",
  ],
  rules: [followUpListed, nothingChecked, held("kin.watches.stopFollowUp")],
  steps: [
    tap(`Stop: ${followUpTitle}`),
    scroll('css=section[aria-label="Follow-ups"] button[aria-busy=true]'),
  ],
});
