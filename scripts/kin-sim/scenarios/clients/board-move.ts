import { concerned, dealTitle, listReply } from "./deal-fixtures.ts";
import { dealKey, dealsRoute, hold, scene, tap } from "./shared.ts";

const open = { web: dealsRoute };
const steps = [tap(`role:button:Move to… ${dealTitle}`), tap("role:menuitem:In talks")];
const method = "kin.work.moveDeal";

export const pending = scene("deals-board-move-pending", {
  title: "The wide Deals board holds the selected card while it moves",
  covers: ["web.deals.pending"],
  open,
  rules: [listReply(concerned), hold(method)],
  steps,
  settle: `css=[aria-busy="true"] [data-kin-row="${dealKey}"]`,
});
