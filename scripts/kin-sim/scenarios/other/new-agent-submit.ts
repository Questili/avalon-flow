import { otherWebProof } from "./proof-expectations.ts";
import dialog from "./new-agent-dialog.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.lead.create";
const steps = [
  ...dialog.steps,
  { do: "type", target: "Name", value: "Workshop coordinator" },
  { do: "type", target: "Area", value: "Operations" },
  {
    do: "type",
    target: "What it's responsible for",
    value: "Keeps the winter catalogue print handoff organised.",
  },
  { do: "tap", target: "Create agent" },
] as const;

export const agentCreateFailure = {
  ...dialog,
  id: "other.new-agent.failed",
  title: "New agent: the host rejects the create request",
  covers: ["web.new-edit-agent-dialog.banner-error"],
  rules: [readFault(method, "invalid")],
  steps,
  settle: { text: "This studio is missing a required setting." },
} satisfies SimScenario;

export const agentCreatePending = {
  ...dialog,
  id: "other.new-agent.pending",
  webProof: otherWebProof("other.new-agent.pending"),
  title: "New agent: Create is still in progress",
  covers: [
    "web.new-edit-agent-dialog.pending-cancel",
    "web.new-edit-agent-dialog.pending-kin-lead-models-title",
  ],
  rules: [hang(method)],
  steps,
  settle: { text: "Create agent" },
} satisfies SimScenario;
