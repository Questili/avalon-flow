import { otherWebProof } from "./proof-expectations.ts";
import { replace } from "./list-variants.ts";
import { moreMoney, plainMoney } from "./money-plain.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario, SimRule } from "./types.local.ts";

const open = { ...moreMoney, phone: "Open Money, then More, then Goals" };
const title = "Bind the winter catalogue";
const fold = "Goals 1 behind";

const goal = (index: number) =>
  ({
    recordId: `sim-goal-${index}`,
    key: `G-${index}`,
    title:
      index === 1
        ? title
        : `Prepare the winter catalogue review packet for partner studio ${index}`,
    rev: 1,
    state: "open",
    measure: "manual",
    unit: "copies",
    target: 100,
    current: 15,
    expected: 59,
    startsOn: "2026-11-01",
    dueOn: "2027-01-31",
    behind: true,
  }) as const;

const goalRead = (count: number): SimRule => ({
  id: "other.goal-fixture",
  match: { method: "kin.goals.list" },
  action: {
    kind: "replace",
    value: {
      asOf: "2026-12-06T09:00:00.000Z",
      goals: Array.from({ length: count }, (_, i) => goal(i + 1)),
    },
  },
});

export function goalsCount(count: 0 | 1 | 150): SimScenario {
  const kind = count === 0 ? "empty" : count === 1 ? "one" : "huge";
  return {
    id: `other.goals.${kind}`,
    title: `Goals: ${count} on record`,
    covers: [
      `web.goals.empty-list-length-0${count === 0 ? "" : "." + kind}`,
      ...(count === 1
        ? [
            "web.goals.variant-goals-cansave",
            "web.goals.variant-goals-cansave-2",
            "web.goals.variant-props-pace-0-props-pace-1",
          ]
        : []),
    ],
    as: "owner",
    open,
    rules: [plainMoney, goalRead(count)],
    steps: count === 0 ? [] : [{ do: "tap", target: `Goals ${count} behind` }],
    settle: { text: count === 0 ? "Set-up" : title },
  };
}

const editSteps = [
  { do: "tap", target: fold },
  { do: "tap", target: title },
] as const;

export const goalEditing = {
  id: "other.goals.edit-manual",
  title: "Goals: edit a manual goal",
  covers: [
    "web.goals.variant-goal-state-open",
    "web.goals.variant-manual",
    "web.goals.variant-manual-2",
  ],
  as: "owner",
  open,
  rules: [plainMoney, goalRead(1)],
  steps: editSteps,
  settle: { text: "Now at" },
} satisfies SimScenario;

export const goalPending = {
  id: "other.goals.mark-reached-pending",
  webProof: otherWebProof("other.goals.mark-reached-pending"),
  title: "Goals: reached write remains pending",
  covers: ["web.goals.pending-kin-goals-reached", "web.goals.pending-kin-goals-remove"],
  as: "owner",
  open,
  rules: [plainMoney, goalRead(1), hang("kin.goals.save")],
  steps: [...editSteps, { do: "tap", target: "Mark reached" }],
  settle: { text: "Mark reached" },
} satisfies SimScenario;

export const goalMeasurePicker = {
  ...goalEditing,
  id: "other.goals.measure-picker",
  title: "Goals: choose how a goal is measured",
  covers: ["web.goals.popover-kin-goal-measures-map"],
  steps: [...goalEditing.steps, { do: "tap", target: "Measures" }],
  settle: { text: "Money received" },
} satisfies SimScenario;

export const goalPinPicker = {
  ...goalEditing,
  id: "other.goals.pin-picker",
  title: "Goals: choose the chat to pin a goal in",
  covers: ["web.goals.variant-pinning-props-orgid-undefined-goal-null"],
  rules: [replace("kin.refreshes.subscribe", { streams: ["open", "pulse"], pins: 0 }), goalRead(1)],
  steps: [...goalEditing.steps, { do: "tap", target: "Pin to a chat" }],
  settle: { text: "Pin to a chat › Bind the winter catalogue" },
} satisfies SimScenario;

const pinRules = [
  replace("kin.refreshes.subscribe", { streams: ["open", "pulse"], pins: 0 }),
  goalRead(1),
];
export const goalRowPin = {
  ...goalsCount(1),
  id: "other.goals.row-pin",
  title: "Goals: a row offers to pin the goal in a chat",
  covers: ["web.goals.variant-canpingoal"],
  rules: pinRules,
  settle: { text: "Pin to a chat" },
} satisfies SimScenario;

export const goalEditPin = {
  ...goalEditing,
  id: "other.goals.edit-pin",
  title: "Goals: the editor also offers to pin the goal",
  covers: ["web.goals.variant-canpinhere"],
  rules: pinRules,
  settle: { text: "Edit goal › Pin to a chat" },
} satisfies SimScenario;

export const goalEditPinPending = {
  ...goalPending,
  id: "other.goals.edit-pin-pending",
  webProof: otherWebProof("other.goals.edit-pin-pending"),
  title: "Goals: Pin to a chat is disabled until the current edit saves",
  covers: ["web.goals.pending-kin-pins-copy-pintochat"],
  rules: [...pinRules, hang("kin.goals.save")],
  settle: { text: "Edit goal › Pin to a chat" },
} satisfies SimScenario;
