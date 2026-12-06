import { otherWebProof } from "./proof-expectations.ts";
import {
  KinAgentPage,
  KinLeadsListResult,
  KinRecordKey,
  ServerConfig,
  kinAgentDriverAllowed,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { agentOpen } from "./agent-page.ts";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
const decodePage = Schema.decodeUnknownSync(Schema.toCodecJson(KinAgentPage));
const encodePage = Schema.encodeSync(Schema.toCodecJson(KinAgentPage));
const method = "kin.lead.page";

function withPage(
  change: (page: KinAgentPage) => KinAgentPage,
  extra: ReadonlyArray<SimRule> = [],
): NonNullable<SimScenario["setup"]> {
  return async (sim: SimHandle) => {
    const { leads } = decodeLeads(await sim.rpc("owner", "kin.leads.list"));
    const finance = leads.find((one) => one.name === "Finance");
    if (finance === undefined) throw new Error("The lifecycle seed's Finance agent is required");
    const page = decodePage(await sim.rpc("owner", method, { agentId: finance.agentId }));
    const rule = replace(method, encodePage(change(page)));
    await sim.setRules([
      { ...rule, match: { method, payloadContains: { agentId: finance.agentId } } },
      ...extra,
    ]);
  };
}

const scene = (id: string, title: string, covers: ReadonlyArray<string>, text: string) =>
  ({
    id: `other.agent-page.${id}`,
    webProof: otherWebProof(`other.agent-page.${id}`),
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

const notice = "The former model is no longer available on this computer.";
export const agentModelWarning = {
  ...scene(
    "model-warning",
    "a model choice has fallen back",
    ["banner-warning", "role-canedit-2", "loading-character-null-draft-null"],
    `${notice} Now: Script (kin-verify).`,
  ),
  setup: withPage((page) => ({ ...page, modelNote: notice })),
};

const changedRows =
  (count: number) =>
  (page: KinAgentPage): KinAgentPage => ({
    ...page,
    changed: Array.from({ length: count }, (_, i) => ({
      seq: 4200 - i,
      at: "2026-12-06T09:00:00.000Z",
      key: KinRecordKey.make(`W-${i + 1}`),
      title: `Print proof for partner studio ${i + 1}`,
      registerId: "work",
      kind: "updated",
      fields: [{ field: "category", from: "Ready", to: "Needs proof" }],
      since: false,
      undo: true,
    })),
  });
const undoMethod = "kin.lead.undoChange";
export const agentUndoReady = {
  ...scene(
    "undo-offered",
    "one change can be put back",
    ["empty-props-changed-length-0.one", "variant-offer-kind-undo-canundo"],
    "Undo",
  ),
  setup: withPage(changedRows(1)),
};
export const agentUndoPending = {
  ...scene(
    "undo-pending",
    "undoing the last change",
    ["pending-kin-agent-changes-undoing"],
    "Undoing…",
  ),
  setup: withPage(changedRows(1), [hang(undoMethod)]),
  steps: [{ do: "tap", target: "Undo" }],
} satisfies SimScenario;
export const agentUndoRefused = {
  ...scene(
    "undo-refused",
    "undo refused without replacing the change",
    [
      "failed-const-ok-asyncresult-isfailure-outcome",
      "status-said-seq-change-seq-offer-kind-undone",
    ],
    "You cannot read this part of the studio.",
  ),
  setup: withPage(changedRows(1), [readFault(undoMethod, "refused")]),
  steps: [{ do: "tap", target: "Undo" }],
} satisfies SimScenario;
export const agentChangeHistoryHuge = {
  ...scene(
    "changes-huge",
    "many long activity rows",
    ["empty-props-changed-length-0.huge"],
    "Changed lately",
  ),
  setup: withPage(changedRows(150)),
};

const decodeConfig = Schema.decodeUnknownSync(Schema.toCodecJson(ServerConfig));
const update = "kin.lead.update";
const effortSteps = [
  { do: "tap", target: "Finance › Medium" },
  { do: "tap", target: "High" },
] as const;

function effortFixture(rule: SimRule): NonNullable<SimScenario["setup"]> {
  return async (sim) => {
    const { providers, settings } = decodeConfig(await sim.rpc("owner", "server.getConfig"));
    for (const provider of providers) {
      if (!provider.enabled || !kinAgentDriverAllowed(provider.driver, settings.kinNonClaudeAgents))
        continue;
      const choice = provider.models.flatMap((model) => {
        const effort = model.capabilities?.optionDescriptors?.find(
          (option) =>
            option.type === "select" &&
            ["medium", "high"].every((level) => option.options.some(({ id }) => id === level)),
        );
        return effort === undefined ? [] : [{ model, effort }];
      })[0];
      if (choice === undefined) continue;
      const selection = {
        instanceId: provider.instanceId,
        model: choice.model.slug,
        options: [{ id: choice.effort.id, value: "medium" }],
      };
      await withPage((page) => ({ ...page, model: selection, runsOn: selection }), [rule])(sim);
      return;
    }
    throw new Error("Expected an offered model with Medium and High effort options");
  };
}

export const agentModelPending = {
  ...scene("model-pending", "an effort change remains pending", ["pending"], "Finance › Medium"),
  setup: effortFixture(hang(update)),
  steps: effortSteps,
} satisfies SimScenario;

export const agentModelRefused = {
  ...scene(
    "model-refused",
    "an effort change is refused",
    ["failed-asyncresult-isfailure-outcome-2"],
    "You cannot read this part of the studio.",
  ),
  setup: effortFixture(readFault(update, "refused")),
  steps: effortSteps,
} satisfies SimScenario;
