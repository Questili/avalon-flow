import { otherWebProof } from "./proof-expectations.ts";
import editing from "./agent-character-edit.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.lead.character.set";
export const saveCharacterPending = {
  ...editing,
  id: "other.agent-page.character-save-pending",
  webProof: otherWebProof("other.agent-page.character-save-pending"),
  title: "Agent character: saving the owner's instructions",
  covers: [
    "web.agent-page.variant-canshare",
    "web.agent-page.pending-2",
    "web.agent-page.pending-3",
    "web.agent-page.pending-save-character",
  ],
  rules: [hang(method)],
  steps: [
    ...editing.steps,
    {
      do: "type",
      target: "Your part of Finance's character",
      value: "Explain cost changes in words before giving the numbers.",
    },
    { do: "tap", target: "Save character" },
  ],
} satisfies SimScenario;

export const saveCharacterRefused = {
  ...saveCharacterPending,
  id: "other.agent-page.character-save-refused",
  webProof: otherWebProof("other.agent-page.character-save-refused"),
  title: "Agent character: the host refuses the edit",
  covers: ["web.agent-page.failed-asyncresult-isfailure-outcome-3"],
  rules: [readFault(method, "refused")],
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;
