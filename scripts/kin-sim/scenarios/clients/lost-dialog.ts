import { dealTitle, loss, pageReply } from "./deal-fixtures.ts";
import {
  disabled,
  checkDisabled,
  dealRoute,
  fill,
  hold,
  ids,
  phoneDeal,
  scene,
  tap,
} from "./shared.ts";

const dialogTitle = "Why was it lost?";
const open = { web: dealRoute, phone: `${phoneDeal} → Lost` };
const list = (...states: string[]) => ids("web.deals", ...states);
const steps = [tap("role:button:Lost")];
const submit = [...steps, fill(`role:textbox:${dialogTitle}`, loss), tap("Mark lost")];
const move = "kin.work.moveDeal";

export const dialog = scene("deals-lost-dialog", {
  title: "The loss reason dialog",
  covers: list("dialog", "dialog-kin-deals-lostask"),
  open,
  rules: [pageReply()],
  steps,
  settle: "In a word or a line, for the next time.",
});

export const pending = scene("deals-lost-pending", {
  title: "Marking a deal lost with dialog actions disabled",
  covers: list("pending-cancel", "pending-kin-deals-lostconfirm"),
  open,
  rules: [pageReply(), hold(move)],
  steps: [...submit, checkDisabled("button:Cancel")],
  settle: [disabled("button:Mark lost")],
});

export const stageMenu = scene("deals-stage-menu", {
  title: "The stage move menu with the current stage checked",
  covers: list("menu-2", "variant-choice-current"),
  open: { web: dealRoute, phone: `${phoneDeal} → Stage` },
  rules: [pageReply()],
  steps: [tap(`role:button:Move to… ${dealTitle}`)],
  settle: [disabled("role:menuitem:New ✓")],
});
