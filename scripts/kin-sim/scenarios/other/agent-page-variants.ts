import { KinAgentPage, KinLeadsListResult, KinRecordKey } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { agentOpen } from "./agent-page.ts";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimScenario } from "./types.local.ts";

const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
const decodePage = Schema.decodeUnknownSync(Schema.toCodecJson(KinAgentPage));
const encodePage = Schema.encodeSync(Schema.toCodecJson(KinAgentPage));
const method = "kin.lead.page";

function withPage(change: (page: KinAgentPage) => KinAgentPage): NonNullable<SimScenario["setup"]> {
  return async (sim: SimHandle) => {
    const { leads } = decodeLeads(await sim.rpc("owner", "kin.leads.list"));
    const finance = leads.find((one) => one.name === "Finance");
    if (finance === undefined) throw new Error("The lifecycle seed's Finance agent is required");
    const page = decodePage(await sim.rpc("owner", method, { agentId: finance.agentId }));
    const rule = replace(method, encodePage(change(page)));
    await sim.addRule({
      ...rule,
      match: { method, payloadContains: { agentId: finance.agentId } },
    });
  };
}

const scene = (id: string, title: string, covers: ReadonlyArray<string>, text: string) =>
  ({
    id: `other.agent-page.${id}`,
    title: `Finance's agent page: ${title}`,
    covers: covers.map((part) => `web.agent-page.${part}`),
    as: "owner",
    open: agentOpen,
    settle: { text },
  }) satisfies SimScenario;

export const agentReady = {
  ...scene(
    "ready",
    "owner controls",
    ["sheet", "variant-can-card-full", "role-canedit"],
    "Responsible for",
  ),
};

export const agentCheckinsEmpty = scene(
  "check-ins-empty",
  "no check-ins",
  ["empty-checkins-length-0", "variant-parts-own-trim"],
  "No check-ins.",
);

export const agentActivityEmpty = scene(
  "activity-empty",
  "no recent activity",
  ["empty-inhand-length-0", "empty-props-changed-length-0"],
  "It hasn't changed anything yet.",
);

export const agentReachEmpty = {
  ...scene(
    "reach-empty",
    "no outside accounts or playbooks",
    ["empty-page-connections-length-0", "empty-page-playbooks-length-0"],
    "No playbooks yet.",
  ),
  setup: withPage((page) => ({ ...page, connections: [], playbooks: [] })),
};

export const agentReachOne = {
  ...scene(
    "reach-one",
    "one outside account and one playbook",
    ["empty-page-connections-length-0.one", "empty-page-playbooks-length-0.one"],
    "Winter catalogue handoff",
  ),
  setup: withPage((page) => ({
    ...page,
    connections: [{ label: "Studio mail", account: "catalogue@ambermill.example", paused: false }],
    playbooks: [
      {
        key: page.playbooks[0]?.key ?? KinRecordKey.make("D-1"),
        title: "Winter catalogue handoff",
      },
    ],
  })),
};

export const agentCharacterNone = {
  ...scene(
    "character-none",
    "character has not been written",
    ["loading-character-null"],
    "Avalon Flow gives it a character on its next start.",
  ),
  setup: withPage((page) => ({ ...page, character: null, kinCharacter: null, ownCharacter: "" })),
};

export const agentInHandOne = {
  ...scene(
    "in-hand-one",
    "one reminder in hand",
    ["empty-inhand-length-0.one", "loading-item-key-undefined"],
    "Check the archive paper order",
  ),
  setup: withPage((page) => ({
    ...page,
    profile: {
      ...page.profile,
      tracking: [
        {
          kind: "reminder",
          title: "Check the archive paper order",
          dueAt: "2027-01-08T10:00:00.000Z",
          chatId: null,
        },
      ],
    },
  })),
};

export const agentPauseFailure = {
  ...scene(
    "pause-refused",
    "pausing is refused",
    ["failed-asyncresult-isfailure-outcome"],
    "You cannot read this part of the studio.",
  ),
  rules: [readFault("kin.lead.pause", "refused")],
  steps: [{ do: "tap", target: "Pause Finance" }],
} satisfies SimScenario;

export const agentPausePending = {
  ...scene(
    "pause-pending",
    "pausing is pending",
    ["pending-kin-agent-page-pause", "variant-canpause"],
    "Pause Finance",
  ),
  rules: [hang("kin.lead.pause")],
  steps: [{ do: "tap", target: "Pause Finance" }],
} satisfies SimScenario;

export const agentPaused = {
  ...scene(
    "paused",
    "the agent is paused",
    ["banner-info-kin-agent-page-pausedline"],
    "Finance is paused. Messages to it wait until you resume it; nothing else wakes it.",
  ),
  setup: withPage((page) => ({
    ...page,
    profile: { ...page.profile, paused: { at: "2026-12-05T09:00:00.000Z" } },
  })),
};

export const agentRetired = {
  ...scene("retired", "the agent is retired", ["variant-retired", "variant-canrestore"], "Restore"),
  setup: withPage((page) => ({
    ...page,
    profile: {
      ...page.profile,
      retired: { at: "2026-12-05T09:00:00.000Z", byPersonId: null },
    },
  })),
};
