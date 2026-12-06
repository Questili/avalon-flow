import { otherWebProof } from "./proof-expectations.ts";
import { newMenu, phoneNew } from "./new-menu.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = { web: "/kin", phone: `${phoneNew}, then New group` };
const entrySteps = [
  { do: "tap", target: newMenu },
  { do: "tap", target: "New group" },
] as const;
const submitSteps = [
  ...entrySteps,
  { do: "type", target: "Name", value: "Winter catalogue handoff" },
  { do: "tap", target: "Create group" },
] as const;

export const groupDialog = {
  id: "other.new-group.dialog",
  title: "New group: seeded agents and people available",
  covers: [
    "web.new-group-add-to-group-dialog.dialog",
    "web.new-group-add-to-group-dialog.dialog-kin-group-form-newgroup",
    "web.new-group-add-to-group-dialog.variant-creating",
    "web.new-group-add-to-group-dialog.variant-creating-2",
  ],
  as: "owner",
  open,
  steps: entrySteps,
  settle: {
    text: "The first agent you pick answers when a message names no one. Name another with @ to ask it instead.",
  },
} satisfies SimScenario;

export const groupLoading = {
  id: "other.new-group.loading",
  title: "New group: people have not arrived",
  covers: ["web.new-group-add-to-group-dialog.loading-loading"],
  as: "owner",
  open,
  rules: [hang("kin.people.list")],
  steps: entrySteps,
  settle: { text: "Loading your agents and people…" },
} satisfies SimScenario;

export const groupFailure = {
  id: "other.new-group.refused",
  title: "New group: create is refused after naming it",
  covers: ["web.new-group-add-to-group-dialog.banner-error"],
  as: "owner",
  open,
  rules: [readFault("kin.groups.create", "refused")],
  steps: submitSteps,
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;

export const groupPending = {
  id: "other.new-group.pending",
  webProof: otherWebProof("other.new-group.pending"),
  title: "New group: Submit and Cancel are held while creating",
  covers: [
    "web.new-group-add-to-group-dialog.pending",
    "web.new-group-add-to-group-dialog.pending-2",
    "web.new-group-add-to-group-dialog.pending-cancel",
  ],
  as: "owner",
  open,
  rules: [hang("kin.groups.create")],
  steps: [
    ...entrySteps,
    { do: "wait", target: "Finance" },
    { do: "type", target: "Name", value: "Winter catalogue handoff" },
    { do: "tap", target: "Create group" },
  ],
  settle: { text: "Create group" },
} satisfies SimScenario;
