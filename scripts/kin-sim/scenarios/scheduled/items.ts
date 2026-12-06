import type { KinScheduledRow, KinScheduledRun } from "@t3tools/contracts";
import {
  detail,
  failed,
  failure,
  list,
  paused,
  pauseNote,
  row,
  runs,
  title,
  waiting,
} from "./fixtures.ts";
import { openItem } from "./reads.ts";
import {
  fail,
  fill,
  hang,
  moment,
  replace,
  scene,
  tap,
  text,
  type ScheduledScenario,
} from "./shared.ts";

const item = (
  scenario: Omit<Parameters<typeof scene>[0], "open" | "rules"> & {
    readonly open?: ScheduledScenario["open"];
  },
  variant = row,
  history: ReadonlyArray<KinScheduledRun> = [],
  commands: NonNullable<ScheduledScenario["rules"]> = [],
) =>
  scene({
    open: openItem,
    rules: [
      ...list([variant], variant.waitsUntil === null ? 3 : 12),
      detail(variant, history),
      ...commands,
    ],
    ...scenario,
  });

export function activeItem() {
  return item({
    id: "item-active",
    title: "Active repeating agent run with its actions and no run history",
    covers: [
      "web.scheduled.sheet-kin-scheduled-title",
      "web.scheduled.variant-anyaction",
      "web.scheduled.variant-can-runnow",
      "web.scheduled.role-canedit",
      "web.scheduled.variant-can-pause",
      "web.scheduled.variant-can-delete",
      "web.scheduled.empty-runs-length-0",
      "phone.scheduled-item.active",
      "phone.scheduled-item.runs-empty",
    ],
    settle: text("No runs yet."),
    proof: {
      visible: [title, "Run now", "Edit", "Pause", "Delete", "UTC"],
    },
  });
}

export function pausedItem() {
  return item(
    {
      id: "item-paused",
      title: "Paused by the setter, with a note and a way to resume",
      covers: [
        "web.scheduled.badge-status-badge-props-status-tone",
        "web.scheduled.held-status-tone-paused-pausenote-null",
        "web.scheduled.variant-can-resume",
        "web.scheduled.loading-when-full-null",
        "phone.scheduled-item.paused",
      ],
      settle: text(`“${pauseNote}”`),
      proof: {
        visible: ["Paused by Avery Finch", "Not while paused", "Resume"],
        hidden: ["Run now"],
      },
    },
    paused,
  );
}

export function failedItem() {
  return item(
    {
      id: "item-last-run-failed",
      title: "A run could not start and the item explains why",
      covers: [
        "web.scheduled.failed-status-tone-failed-item-lastrun-outcome-could-not-run",
        "web.scheduled.badge-status-badge-props-status-tone",
        "web.scheduled.empty-runs-length-0.one",
      ],
      settle: text(failure),
      proof: { visible: ["Couldn't run", `Couldn't run: ${failure}`] },
    },
    failed,
    [failed.lastRun!],
  );
}

export function waitingItem() {
  return item(
    {
      id: "item-allowance-exhausted",
      title: "An agent run waits until today's allowance resets",
      covers: ["web.scheduled.badge-status-badge-props-status-tone"],
      settle: text("Waits until tomorrow: today's runs are used up"),
    },
    waiting,
  );
}

export function historyItem() {
  return item(
    {
      id: "item-runs-at-limit",
      title: "Five recent runs, the allowed maximum, with all four outcomes",
      covers: ["phone.scheduled-item.runs-many"],
      settle: text("Handed to agent"),
      proof: {
        visible: ["Nothing new to report", "Posted", `Couldn't run: ${failure}`],
        scroll: "text:Handed to agent",
      },
    },
    { ...row, lastRun: runs[0]! },
    runs,
  );
}

export function readOnlyItem() {
  const readOnly: KinScheduledRow = {
    ...row,
    completed: true,
    nextAt: null,
    can: { pause: false, resume: false, delete: false, runNow: false, edit: false },
  };
  return item(
    {
      id: "item-read-only",
      title: "A sealed run displays its words and history without action grants",
      covers: [],
      settle: text("No runs yet."),
      proof: {
        roles: ["owner", "co-owner"],
        hidden: ["Run now", "Edit", "Pause", "Delete", "Resume"],
      },
    },
    readOnly,
  );
}

export function confirmItem(mode: "pause" | "delete") {
  const action = mode === "pause" ? "Pause" : "Delete";
  return item({
    id: `item-confirm-${mode}`,
    title: `Confirm ${mode} on a scheduled run`,
    covers:
      mode === "pause"
        ? ["web.scheduled.variant-asking-pause"]
        : ["phone.scheduled-item.delete-confirm"],
    steps: mode === "pause" ? [tap(action), fill("Note (optional)", pauseNote)] : [tap(action)],
    settle: text(`${action} it?`),
    proof: { visible: mode === "pause" ? ["Note (optional)", "Cancel"] : ["Cancel"] },
  });
}

export function editItem(pending: boolean) {
  return item(
    {
      id: pending ? "item-saving-edit" : "item-edit",
      title: pending
        ? "Save is disabled while the edit awaits an answer"
        : "Edit the title, words, time and days",
      covers: pending ? [] : ["web.scheduled.variant-asking-edit-draft-null-item-null"],
      open: { web: openItem.web },
      steps: pending ? [tap("Edit"), tap("Save")] : [tap("Edit")],
      settle: text("Words"),
      proof: pending
        ? { disabled: ["Saving…"], ruleHit: "kin.scheduled.edit" }
        : { visible: ["Time", "Days", "Save"] },
    },
    row,
    [],
    pending ? [hang("kin.scheduled.edit")] : [],
  );
}

const commandNames = { pause: "Pause", resume: "Resume", runNow: "Run now", delete: "Delete" };
type Command = keyof typeof commandNames;

function commandSteps(command: Command) {
  const name = commandNames[command];
  return command === "pause" || command === "delete"
    ? [tap(name), tap(`dialog-button:${name}`)]
    : [tap(name)];
}

export function pendingItem(command: Command) {
  const commandName = commandNames[command];
  const resumable = command === "resume";
  const method = `kin.scheduled.${command}`;
  return item(
    {
      id: `item-pending-${command.toLowerCase()}`,
      title: `${commandName} is in flight and the item actions are disabled`,
      covers: [
        `web.scheduled.pending-kin-scheduled-${command.toLowerCase()}`,
        ...(!resumable ? ["web.scheduled.pending-kin-scheduled-edit"] : []),
        "phone.scheduled-item.busy",
      ],
      steps: commandSteps(command),
      open: {
        ...openItem,
        phone: `${openItem.phone} → ${commandName}${command === "pause" || command === "delete" ? ` → confirm ${commandName}` : ""}`,
      },
      settle: moment,
      proof: {
        visible: [title],
        disabled: resumable ? ["Resume", "Edit", "Delete"] : ["Run now", "Pause", "Edit", "Delete"],
        ruleHit: method,
      },
    },
    resumable ? paused : row,
    [],
    [hang(method)],
  );
}

export function actionFailed() {
  const problem = "The studio has already used its runs for today.";
  return item(
    {
      id: "item-command-refused",
      title: "The run command is refused and the item displays the host's reason",
      covers: ["web.scheduled.banner-error", "phone.scheduled-item.problem"],
      steps: [tap("Run now")],
      settle: text(problem),
      proof: { ruleHit: "kin.scheduled.runNow" },
    },
    row,
    [],
    [fail("kin.scheduled.runNow", "limit", problem)],
  );
}

export function actionDeleted() {
  return scene({
    id: "item-deleted",
    title: "Delete closes the sheet and shows a success toast",
    covers: ["web.scheduled.toast-success-done"],
    open: { web: openItem.web },
    rules: [...list([]), detail(), replace("kin.scheduled.delete", null)],
    steps: commandSteps("delete"),
    settle: text("Deleted"),
    proof: { visible: ["Nothing scheduled yet"], ruleHit: "kin.scheduled.delete" },
  });
}
