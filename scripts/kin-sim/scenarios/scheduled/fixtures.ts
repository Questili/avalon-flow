import type {
  KinScheduledDetail,
  KinScheduledList,
  KinScheduledRow,
  KinScheduledRun,
} from "@t3tools/contracts";
import { itemId, people, replace, roles } from "./shared.ts";

const owner = {
  personId: "sim-paper-steward" as KinScheduledRow["owner"]["personId"],
  name: "Avery Finch",
};
const agent = {
  agentId: "sim-paper-agent" as NonNullable<KinScheduledRow["agent"]>["agentId"],
  name: "Studio desk",
};
const destination = {
  chatId: "sim-paper-chat" as NonNullable<KinScheduledRow["destination"]>["chatId"],
  name: "Press room",
};
export const title = "Review the proof sheets";
export const pauseNote = "Wait for the second box of paper.";
export const failure = "The press room was archived before the run.";
const actions = { pause: true, resume: false, delete: true, runNow: true, edit: true };
const noActions = { pause: false, resume: false, delete: false, runNow: false, edit: false };

export const row: KinScheduledRow = {
  id: itemId as KinScheduledRow["id"],
  owner,
  title,
  agentRuns: true,
  completed: false,
  agent,
  destination,
  createdAt: "2026-12-01T08:00:00.000Z",
  schedule: { type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 3, 5] },
  timeZone: "Etc/UTC",
  nextAt: "2026-12-07T09:30:00.000Z",
  waitsUntil: null,
  pause: null,
  lastRun: null,
  can: actions,
};

export const paused: KinScheduledRow = {
  ...row,
  pause: { by: owner, note: pauseNote },
  nextAt: null,
  can: { ...actions, pause: false, resume: true, runNow: false },
};

export const waiting: KinScheduledRow = {
  ...row,
  waitsUntil: "2026-12-06T18:00:00.000Z",
};

export const failed: KinScheduledRow = {
  ...row,
  lastRun: { at: "2026-12-04T09:30:00.000Z", outcome: "could_not_run", reason: failure },
};

export const reminder: KinScheduledRow = {
  ...row,
  id: "sim-scheduled-paper-reminder" as KinScheduledRow["id"],
  title: "Bring the blue paper sample",
  agentRuns: false,
  schedule: { type: "once", runAt: "2026-12-06T17:00:00.000Z" },
  nextAt: "2026-12-06T17:00:00.000Z",
  can: { ...actions, edit: false, runNow: false },
};

export const finished: KinScheduledRow = {
  ...reminder,
  id: "sim-scheduled-paper-finished" as KinScheduledRow["id"],
  title: "Send the paper order",
  completed: true,
  nextAt: null,
  lastRun: { at: "2026-12-04T09:30:00.000Z", outcome: "posted" },
  can: noActions,
};

export const longTitle =
  "Verify every binding sample, edge finish, backing thickness and folded corner before marking the oversized winter catalogue proofs ready for the press and mailing the final comparison sheets to the studio.";
export const manyItems = Array.from({ length: 240 }, (_, i): KinScheduledRow => ({
  ...(i % 5 === 0 ? paused : row),
  id: `sim-scheduled-paper-${i + 1}` as KinScheduledRow["id"],
  title: `${String(i + 1).padStart(3, "0")} · ${longTitle}`,
}));

export const runs: ReadonlyArray<KinScheduledRun> = [
  { at: "2026-12-04T09:30:00.000Z", outcome: "posted" },
  { at: "2026-12-02T09:30:00.000Z", outcome: "nothing_new" },
  { at: "2026-11-30T09:30:00.000Z", outcome: "handed_off" },
  { at: "2026-11-27T09:30:00.000Z", outcome: "could_not_run", reason: failure },
  { at: "2026-11-25T09:30:00.000Z", outcome: "posted" },
];

export function list(items: ReadonlyArray<KinScheduledRow>, usedToday = 3, cap = 12) {
  const allowance = { usedToday, cap, resetsAt: "2026-12-07T00:00:00.000Z" };
  return [
    ...roles.map((role) => {
      const value: KinScheduledList = {
        items,
        canListEveryone: role === "owner" || role === "co-owner",
        allowance,
      };
      return {
        ...replace("kin.scheduled.list", value, `scheduled-list-${role}`),
        match: { method: "kin.scheduled.list", person: people[role] },
      };
    }),
    replace("kin.scheduled.list", { items, canListEveryone: false, allowance }),
  ];
}

export function detail(item = row, history: ReadonlyArray<KinScheduledRun> = []) {
  const value: KinScheduledDetail = {
    item,
    words: "Compare the three paper samples and post the preferred finish to the Press room.",
    runs: history,
  };
  return replace("kin.scheduled.get", value);
}
