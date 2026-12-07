import type { KinCheckIn, KinCheckInsResult } from "@t3tools/contracts";
import { fail, hang, moment, replace, scene, tap, text } from "./shared.ts";

const list = "kin.checkIns.list";
const act = "kin.checkIns.act";
const save = "kin.checkIns.save";
const route = "/settings/check-ins";
const phone = "Home → Settings → Briefs";
const title = "Paper-stock check-in";
const agentId = "sim-paper-agent" as KinCheckIn["agentId"];

const weekly: KinCheckIn = {
  scheduleId: "checkin-weekly" as KinCheckIn["scheduleId"],
  title,
  what: "Check stock by colour and report the bundles that need replenishing.",
  agentId,
  agentName: "Studio desk",
  at: "09:30",
  days: [1],
  on: true,
  runNowPending: false,
  numbers: ["pipeline"],
};

export function checkInResult(pending = false): KinCheckInsResult {
  return {
    zone: "Etc/UTC",
    agents: [
      { agentId, name: "Studio desk" },
      { agentId: "sim-paper-dispatch" as KinCheckIn["agentId"], name: "Dispatch desk" },
    ],
    checkIns: [
      { ...weekly, runNowPending: pending },
      {
        scheduleId: "sim-paper-dispatch-check-in" as KinCheckIn["scheduleId"],
        title: "Shipping-label count",
        what: "Count unprinted shipping labels and mention any outbound orders still waiting.",
        agentId: "sim-paper-dispatch" as KinCheckIn["agentId"],
        agentName: "Dispatch desk",
        at: "15:30",
        days: [2, 4],
        on: false,
        runNowPending: false,
      },
    ],
  };
}

function checkInScene(
  scenario: Omit<Parameters<typeof scene>[0], "open"> & {
    readonly phone?: string;
  },
) {
  const { phone, ...rest } = scenario;
  return scene({
    ...rest,
    open: { web: route, ...(phone === undefined ? {} : { phone }) },
  });
}

export function rows() {
  return checkInScene({
    id: "check-ins-rows",
    title: "Check-ins list, company clock and Add check-in",
    covers: [
      "web.settings-check-ins.variant-canread",
      "web.settings-check-ins.variant-canadd",
      "phone.check-ins.rows",
    ],
    rules: [replace(list, checkInResult())],
    phone,
    settle: text(title),
    proof: { visible: ["Shipping-label count", "Add check-in", "Times are in"] },
  });
}

export function firstRead(loading: boolean) {
  return checkInScene({
    id: loading ? "check-ins-loading" : "check-ins-failed",
    title: loading ? "Check-ins waits for its first read" : "Check-ins couldn't load and can retry",
    covers: loading
      ? ["web.settings-check-ins.loading-value-null"]
      : ["web.settings-check-ins.failed-asyncresult-isfailure-result"],
    rules: [loading ? hang(list) : fail(list, "unavailable", "Avalon Flow is unavailable.")],
    settle: loading ? moment : text("Couldn't load check-ins."),
    proof: loading
      ? { selector: '[data-slot="skeleton"]', ruleHit: list }
      : { retry: true, ruleHit: list },
  });
}

export function rowMenu(pending: boolean) {
  return checkInScene({
    id: pending ? "check-ins-starting" : "check-ins-menu",
    title: pending
      ? "A queued Run now shows Starting in the row and disables the menu action"
      : "A check-in's row menu",
    covers: [
      "web.settings-check-ins.menu",
      ...(pending
        ? [
            "web.settings-check-ins.loading-checkin-runnowpending-starting-checkin-scheduleid",
            "web.settings-check-ins.pending-kin-scheduled-starting",
          ]
        : []),
    ],
    rules: [replace(list, checkInResult(pending))],
    steps: [tap(`More for ${title}`)],
    settle: text(pending ? "Starting…" : "Run now"),
    proof: pending
      ? { disabled: ["role:menuitem:Starting…"], visible: [title] }
      : { visible: ["Edit…", "Remove…"] },
  });
}

export function checkInAction(pending: boolean) {
  const message = "Avalon Flow is unavailable.";
  return checkInScene({
    id: pending ? "check-ins-action-pending" : "check-ins-action-failed",
    title: pending
      ? "Check-in switches are disabled while one change waits"
      : "A check-in command reaches an unavailable host service",
    covers: pending ? ["web.settings-check-ins.pending"] : ["phone.check-ins.act-failed"],
    rules: [
      replace(list, checkInResult()),
      pending ? hang(act) : fail(act, "unavailable", message),
    ],
    steps: [tap(`role:switch:Turn off: ${title}`)],
    ...(pending ? {} : { phone: `${phone} → long-press ${title} → Pause` }),
    settle: pending
      ? moment
      : text("contains:Couldn't change the check-in. Avalon Flow isn't answering right now."),
    proof: pending
      ? {
          disabled: [`role:switch:Turn off: ${title}`, "role:switch:Turn on: Shipping-label count"],
          ruleHit: act,
        }
      : { ruleHit: act },
  });
}

export function checkInPicker() {
  return checkInScene({
    id: "check-ins-agent-picker",
    title: "Pick an agent for a new check-in",
    covers: ["web.settings-check-ins.popover"],
    rules: [replace(list, checkInResult())],
    steps: [tap("Add check-in"), tap("role:combobox:Agent")],
    settle: text("Dispatch desk"),
    proof: { selector: '[role="listbox"]' },
  });
}

export function checkInForm(pending: boolean) {
  return checkInScene({
    id: pending ? "check-ins-saving" : "check-ins-form",
    title: pending
      ? "Save keeps Remove and the pipeline switch disabled"
      : "Edit a check-in and see which clock it uses",
    covers: pending
      ? ["web.settings-check-ins.pending-kin-check-ins-remove", "web.settings-check-ins.pending-2"]
      : ["phone.check-in-form.ready", "phone.check-ins.clock"],
    rules: [replace(list, checkInResult()), ...(pending ? [hang(save)] : [])],
    steps: [tap(`Edit check-in: ${title}`), ...(pending ? [tap("Save check-in")] : [])],
    ...(pending ? {} : { phone: `${phone} → ${title}; the Time row opens the clock choices` }),
    settle: text("Add the pipeline to Monday's numbers"),
    proof: pending
      ? {
          disabled: ["Remove", "role:switch:Add the pipeline to Monday's numbers", "Saving…"],
          ruleHit: save,
        }
      : { visible: ["What it's for", "Time", "Days", "Save check-in"] },
  });
}
