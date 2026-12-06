import { concerned, dealTitle, listReply } from "./deal-fixtures.ts";
import { dealKey, dealsRoute, fail, hold, scene, tap } from "./shared.ts";

const open = { web: dealsRoute };
const steps = [
  tap(`role=button[name="Move to… ${dealTitle}"]`),
  tap('role=menuitem[name="In talks"]'),
];
const method = "kin.work.moveDeal";
const message = "Only the person looking after this deal can change its stage.";

export const pending = scene("deals-board-move-pending", {
  title: "The wide Deals board holds the selected card while it moves",
  covers: ["web.deals.pending"],
  open,
  rules: [listReply(concerned), hold(method)],
  steps,
  settle: `css=[aria-busy="true"] [data-kin-row="${dealKey}"]`,
});

export const failed = scene("deals-board-move-refused", {
  title: "The wide Deals board shows a refused move",
  covers: ["web.deals.banner-error-2"],
  open,
  rules: [listReply(concerned), fail(method, "not_allowed", message)],
  steps,
  settle: message,
});
