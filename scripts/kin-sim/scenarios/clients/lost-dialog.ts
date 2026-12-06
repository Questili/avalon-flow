import { dealTitle, loss, pageReply } from "./deal-fixtures.ts";
import { dealRoute, fail, fill, hold, ids, phoneDeal, scene, see, tap } from "./shared.ts";

const dialogTitle = "Why was it lost?";
const open = { web: dealRoute, phone: `${phoneDeal} → Lost` };
const list = (...states: string[]) => ids("web.deals", ...states);
const steps = [tap('role=button[name="Lost"]')];
const submit = [...steps, fill(`role=textbox[name="${dialogTitle}"]`, loss), tap("Mark lost")];
const move = "kin.work.moveDeal";
const message = "This deal was already closed by the account owner.";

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
  steps: [...submit, see('role=button[name="Cancel"][disabled=true]')],
  settle: 'role=button[name="Mark lost"][disabled=true]',
});

export const failed = scene("deals-lost-refused", {
  title: "Marking a deal lost is refused inside its dialog",
  covers: list("banner-error"),
  open,
  rules: [pageReply(), fail(move, "not_allowed", message)],
  steps: submit,
  settle: message,
});

export const stageMenu = scene("deals-stage-menu", {
  title: "The stage move menu with the current stage checked",
  covers: list("menu-2", "variant-choice-current"),
  open: { web: dealRoute, phone: `${phoneDeal} → Stage` },
  rules: [pageReply()],
  steps: [tap(`role=button[name="Move to… ${dealTitle}"]`)],
  settle: "role=menuitem[name=/^New/][disabled=true]",
});
