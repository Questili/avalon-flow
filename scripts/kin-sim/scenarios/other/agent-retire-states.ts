import { KinLeadsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import confirm from "./agent-retire-dialog.ts";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const method = "kin.lead.retire";
const retireSteps = [
  ...confirm.steps,
  { do: "tap", target: "Retire Finance? › Retire agent" },
] as const;

export const agentRetirePending = {
  ...confirm,
  id: "other.agent-retire.pending",
  title: "Agent page: retirement still in flight",
  covers: ["web.agent-retire-restore.pending"],
  rules: [hang(method)],
  steps: retireSteps,
  settle: { text: "Retiring…" },
} satisfies SimScenario;

export const agentRetireRefused = {
  ...agentRetirePending,
  id: "other.agent-retire.refused",
  title: "Agent page: retirement was refused",
  covers: [
    "web.agent-retire-restore.failed-asyncresult-isfailure-result-squashatomcommandfailure-2",
  ],
  rules: [readFault(method, "refused")],
  settle: { text: "Only the person who set up this agent can retire it." },
} satisfies SimScenario;

export const agentRetireTeamPicker = {
  ...confirm,
  id: "other.agent-retire.team-picker",
  title: "Agent page: choose who answers the team after retirement",
  covers: ["web.agent-retire-restore.menu"],
  open: {
    ...confirm.open,
    web: "/kin?agent=$chiefAgentId",
    phone: "Open Chief of staff's agent settings; tap Retire agent, then Choose an agent",
  },
  steps: [...confirm.steps, { do: "tap", target: "Choose an agent" }],
  settle: { text: "Who should the team talk to instead?" },
} satisfies SimScenario;

const list = "kin.leads.list";
const decode = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
export const agentRetireOnly = {
  ...confirm,
  id: "other.agent-retire.only-agent",
  title: "Agent page: the last active agent cannot be retired",
  covers: [
    "web.agent-retire-restore.variant-offer-offered",
    "web.agent-page.variant-canretire-retired",
  ],
  async setup(sim) {
    const result = decode(await sim.rpc("owner", list));
    await sim.setRules([
      replace(list, { ...result, leads: result.leads.filter(({ name }) => name === "Finance") }),
    ]);
  },
  steps: [],
  settle: {
    text: "Finance is your only active agent, so it can't be retired. Add another agent first.",
  },
} satisfies SimScenario;
