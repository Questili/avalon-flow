import { KinAgentPage, KinLeadsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { hang, reject, replace, seedFor } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimRule, SimScenario } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  accessMethod,
  agent,
  agents,
  failures,
  finance,
  memberView,
  refuseOwnerControls,
  recipe,
  scrollTo,
  steps,
  tap,
  tapLabel,
  tapWithin,
  type,
  waitFor,
} from "./recipe.ts";

const leads = "kin.leads.list";
const pageMethod = "kin.lead.page";
const decodePage = Schema.decodeUnknownSync(KinAgentPage);
const demoChanges = [
  {
    seq: 1,
    at: "2026-12-05T09:00:00.000Z",
    key: "W-1",
    title: "Check the print proofs",
    registerId: "tasks",
    kind: "created",
    fields: [],
    undo: true,
    since: false,
  },
  {
    seq: 2,
    at: "2026-12-05T09:10:00.000Z",
    key: "W-2",
    title: "Review the bindery samples",
    registerId: "tasks",
    kind: "created",
    fields: [],
    undo: false,
    since: true,
  },
] as const;
const shapePage =
  (
    kind: "changes" | "sections" | "no-connections" | "no-playbooks",
    ...extra: ReadonlyArray<SimRule>
  ) =>
  async (sim: Parameters<NonNullable<SimScenario["setup"]>>[0]) => {
    const seed = await seedFor(sim);
    const agentId = (kind === "no-playbooks" ? seed.agents.finance : seed.agents.chief)!.agentId;
    const page = decodePage(await sim.rpc("owner", pageMethod, { agentId }));
    await sim.setRules([
      replace(pageMethod, {
        ...page,
        ...(kind === "changes" ? { changed: demoChanges } : {}),
        ...(kind === "sections"
          ? {
              connections: [{ label: "Ambermill order mailbox", account: null, paused: false }],
              playbooks: [{ key: "D-1", title: "How we check print proofs" }],
            }
          : {}),
        ...(kind === "no-connections" ? { connections: [] } : {}),
        ...(kind === "no-playbooks" ? { playbooks: [] } : {}),
      }),
      ...extra,
    ]);
  };
const decodeLeads = Schema.decodeUnknownSync(KinLeadsListResult);
const list =
  (
    kind: "one" | "two" | "retired" | "contact" | "single-team" | "tracking",
    ...extra: ReadonlyArray<SimRule>
  ): NonNullable<SimScenario["setup"]> =>
  async (sim) => {
    const seed = await seedFor(sim);
    const data = decodeLeads(
      await sim.rpc("owner", leads, { orgId: "kin-default", includeRetired: true }),
    );
    const chief = data.leads.find(({ agentId }) => agentId === seed.agents.chief?.agentId);
    const finance = data.leads.find(({ agentId }) => agentId === seed.agents.finance?.agentId);
    if (!chief || !finance)
      throw new Error("The lifecycle seed did not return Chief of staff and Finance");
    const left =
      kind === "retired"
        ? { ...finance, retired: { at: "2026-12-05T09:00:00.000Z", byPersonId: null } }
        : kind === "tracking"
          ? {
              ...finance,
              tracking: [
                { kind: "work", title: "Check the print proofs", chatId: null },
                { kind: "follow_up", title: "Follow up with the bindery", chatId: null },
              ],
            }
          : finance;
    const shaped =
      kind === "contact"
        ? {
            ...data,
            leads: [chief],
            contacts: [
              {
                agentId: finance.agentId,
                orgId: finance.orgId,
                name: finance.name,
                chatId: finance.ownerChatId,
                intro: "Ask Finance about invoices for Ambermill.",
                ownerName: "Meera Iyer",
              },
            ],
          }
        : {
            ...data,
            leads: kind === "one" || kind === "single-team" ? [chief] : [chief, left],
            teamAgentId: kind === "single-team" || kind === "two" ? chief.agentId : null,
          };
    if (kind === "retired") {
      const page = decodePage(await sim.rpc("owner", pageMethod, { agentId: finance.agentId }));
      await sim.setRules([
        replace(leads, shaped),
        replace(pageMethod, { ...page, profile: left }),
        ...extra,
      ]);
      return;
    }
    await sim.setRules([replace(leads, shaped), ...extra]);
  };

const editRead =
  (failed: boolean): NonNullable<SimScenario["setup"]> =>
  async (sim) => {
    const data = decodeLeads(await sim.rpc("owner", leads, { includeRetired: true }));
    await sim.setRules([
      {
        ...replace(leads, data),
        id: "phone-agent-edit-list",
        match: { method: leads, payloadContains: { includeRetired: true } },
      },
      failed ? reject(leads, "unavailable", "The host is busy.") : hang(leads),
    ]);
  };
const create = steps(waitFor("New agent"), tap("New agent"));
const createFirst = steps(waitFor("No agents yet"), tapWithin("New agent", "Agents"));
const edit = steps(waitFor("Edit Chief of staff"), tap("Edit Chief of staff"));
const make = steps(...create, type("Name", "Print desk"), tap("Create"));
const makeFirst = steps(...createFirst, type("Name", "Print desk"), tap("Create"));
const clear = steps(scrollTo("Clear chat"), tap("Clear chat"));
const pause = steps(
  waitFor("Responsible for"),
  scrollTo("Pause Chief of staff"),
  tap("Pause Chief of staff"),
);
const reveal = (label: string) => steps(scrollTo(label), tap(label));
const confirmRestore = steps(waitFor("Restore Finance?"), tapWithin("Restore", "Restore Finance?"));
const confirmClear = steps(
  waitFor("Clear this chat?"),
  tapWithin("Clear chat", "Clear this chat?"),
);

export const agentRecipes: Readonly<Record<string, PhoneOverride>> = {
  "agent.bad-link": recipe("kin/%20/{orgId}/leads/{chiefAgent}", "This link doesn't name an agent"),
  "agent.loading": recipe(agent, "Loading agent", { rules: [hang(leads)] }),
  "agent.failed": recipe(agent, "Couldn't load this agent", {
    rules: [reject(leads, "unavailable", "The host is busy.")],
  }),
  "agent.not-yours": recipe(finance, "Not one of your agents"),
  "agent.contact": recipe(finance, "Ask Finance about invoices for Ambermill.", {
    setup: list("contact"),
  }),
  "agent.own": recipe(agent, "Responsible for"),
  "agent.editable": recipe(agent, { text: "Edit Chief of staff", type: "Button" }),
  "agent.retired": recipe(
    finance,
    { text: "On hold", scroll: "down", absentLabels: ["Restore agent", "Edit Finance"] },
    {
      setup: async (sim) => list("retired", await memberView(sim))(sim),
      rules: null,
      ruleHits: [leads + ":replace", accessMethod + ":replace"],
    },
  ),
  "agent.retired-restore": recipe(
    finance,
    { text: "Restore agent", scroll: "down" },
    { setup: list("retired") },
  ),
  "agent.restoring": recipe(
    finance,
    { text: "Restore agent", exact: true, type: "Button", valueIncludes: "busy", scroll: "down" },
    {
      setup: list("retired", hang("kin.lead.restore")),
      rules: null,
      ruleHits: ["kin.lead.restore:hang"],
      steps: steps(scrollTo("Restore agent"), tap("Restore agent"), ...confirmRestore),
    },
  ),
  "agent.retire-no-choices": recipe(
    agent,
    { text: "is your only active agent, so it can't be retired.", scroll: "down" },
    { setup: list("single-team") },
  ),
  "agent.retire-offer": recipe(
    finance,
    { text: "Retire agent", exact: true, type: "Button", scroll: "down", minimumHeight: 25 },
    { setup: list("two") },
  ),
  "agent.retire-next-team-agent": recipe(agent, "Who should the team talk to instead?", {
    setup: list("two"),
    steps: reveal("Retire agent"),
  }),
  "agent.responsible-empty": recipe(finance, "Nothing right now. Reminders"),
  "agent.responsible-many": recipe(
    finance,
    { text: "Follow up with the bindery", scroll: "down" },
    { setup: list("tracking") },
  ),
  "agent.mute": recipe(agent, "Mute notifications", {
    steps: steps(scrollTo("Mute notifications")),
  }),
  "agent.clear-confirm": recipe(finance, "Clear this chat?", { steps: clear }),
  "agent.clear-done": recipe(
    finance,
    { text: "1 file stays because a document uses it.", alongside: [{ text: "Chat cleared" }] },
    {
      rules: [replace("kin.chats.clear", { keptFiles: 1 })],
      steps: steps(...clear, ...confirmClear, waitFor("Chat cleared")),
    },
  ),
  "agent.clear-failed": recipe(finance, "Clearing this chat", {
    rules: [
      {
        ...replace("kin.chats.clear", { keptFiles: 1 }),
        id: "clear-preview",
        match: { method: "kin.chats.clear", payloadContains: { preview: true } },
      },
      reject("kin.chats.clear", "unavailable", "The host is busy."),
    ],
    steps: steps(...clear, ...confirmClear),
    ruleHits: ["kin.chats.clear:unavailable"],
  }),
  "agent.sections.loading": recipe(agent, "Loading this agent", {
    steps: steps(scrollTo("Loading this agent")),
  }),
  ...failures("agent.sections.sections-failed-", agent),
  "agent.sections.check-ins-empty": recipe(finance, "No check-ins.", {
    steps: reveal("Check-ins. None"),
  }),
  "agent.sections.connections-empty": recipe(
    agent,
    { text: "No outside accounts are connected.", scroll: "down" },
    {
      setup: shapePage("no-connections"),
      rules: null,
      ruleHits: [pageMethod + ":replace"],
      steps: reveal("What it can reach. None"),
    },
  ),
  "agent.sections.playbooks-empty": recipe(
    finance,
    { text: "No playbooks yet.", scroll: "down" },
    {
      setup: shapePage("no-playbooks"),
      rules: null,
      ruleHits: [pageMethod + ":replace"],
      steps: reveal("Playbooks it follows. None"),
    },
  ),
  "agent.sections.pause": recipe(agent, "Pause Chief of staff", {
    steps: steps(scrollTo("Pause Chief of staff")),
  }),
  "agent.sections.pausing": recipe(
    agent,
    {
      text: "Pause Chief of staff",
      exact: true,
      type: "Button",
      valueIncludes: "busy",
      scroll: "down",
    },
    {
      setup: shapePage("sections", hang("kin.lead.pause")),
      rules: null,
      steps: pause,
      ruleHits: ["kin.lead.pause:hang"],
    },
  ),
  "agent.sections.many": recipe(
    agent,
    { text: "Ambermill order mailbox", scroll: "down" },
    {
      setup: shapePage("sections"),
      steps: reveal("What it can reach. 1 account"),
    },
  ),
  "agent.sections.pause-failed": recipe(
    agent,
    { text: "Check the details and try again.", scroll: "down", minimumHeight: 15 },
    { steps: pause },
  ),
  "agent.changed.many": recipe(
    agent,
    { text: "Review the bindery samples", scroll: "down" },
    {
      setup: shapePage("changes"),
      steps: reveal("Changed lately. 2 changes"),
    },
  ),
  "agent.changed.cant-undo": recipe(
    agent,
    {
      text: "Check the print proofs",
      minimumHeight: 18,
      scroll: "down",
      absentLabels: ["Undo"],
    },
    {
      setup: async (sim) => shapePage("changes", await memberView(sim))(sim),
      rules: null,
      ruleHits: [pageMethod + ":replace", accessMethod + ":replace"],
      steps: reveal("Changed lately. 2 changes"),
    },
  ),
  "agent.changed.undoing": recipe(
    agent,
    {
      text: "Undoing…",
      type: "Button",
      exact: true,
      valueIncludes: "busy",
      scroll: "down",
      minimumHeight: 30,
    },
    {
      setup: shapePage("changes", hang("kin.lead.undoChange")),
      rules: null,
      steps: steps(...reveal("Changed lately. 2 changes"), ...reveal("Undo")),
      ruleHits: ["kin.lead.undoChange:hang"],
    },
  ),
  "agent.changed.undo-failed": recipe(
    agent,
    { text: "Check the details and try again.", unobscured: true },
    {
      setup: shapePage(
        "changes",
        reject("kin.lead.undoChange", "invalid_state", "Check the details and try again."),
      ),
      rules: null,
      steps: steps(...reveal("Changed lately. 2 changes"), ...reveal("Undo")),
    },
  ),
  "agent.changed.empty": recipe(
    finance,
    { text: "It hasn't changed anything yet.", scroll: "down" },
    { steps: reveal("Changed lately. None") },
  ),
  "agent-form.create": recipe(agents, "What it's responsible for", { steps: create }),
  "agent-form.discard": recipe(agents, "Discard this agent?", {
    steps: steps(...create, type("Name", "Print desk"), tap("Close")),
  }),
  "agent-form.edit": recipe(agent, "The area is what it looks after", { steps: edit }),
  "agent-form.edit-failed": recipe(agent, "Close this and open the agent again.", {
    setup: editRead(true),
    rules: null,
    steps: edit,
    ruleHits: [leads + ":unavailable"],
  }),
  "agent-form.edit-loading": recipe(
    agent,
    {
      text: "Edit agent",
      exact: true,
      inViewport: false,
      rendered: { host: "ActivityIndicatorView" },
    },
    { setup: editRead(false), rules: null, steps: edit, ruleHits: [leads + ":hang"] },
  ),
  "agent-form.field-error": recipe(agents, "Give the agent a name.", {
    steps: steps(...create, tap("Create")),
  }),
  "agent-form.first-agent": recipe(agents, "What does your company sell, and to whom?", {
    rules: [replace(leads, { leads: [] })],
    steps: createFirst,
  }),
  "agent-form.models": recipe(
    agents,
    {
      text: "Your agents think with this. Agents you add later use the same one.",
      scroll: "down",
    },
    { rules: [replace(leads, { leads: [] })], steps: createFirst },
  ),
  "agent.model.model": recipe(
    agents,
    { text: "Model:", type: "Button", scroll: "down" },
    {
      rules: [replace(leads, { leads: [] })],
      steps: createFirst,
    },
  ),
  "agent.model.effort": recipe(
    agents,
    { text: "Effort:", type: "Button", scroll: "down" },
    {
      rules: [replace(leads, { leads: [] })],
      steps: createFirst,
    },
  ),
  "agent.model.effort-advice": recipe(
    agents,
    {
      text: "Medium or High is recommended.",
      scroll: "down",
    },
    { rules: [replace(leads, { leads: [] })], steps: createFirst },
  ),
  "agent.model.model-disabled": recipe(
    agents,
    { text: "Model:", type: "Button", enabled: false, scroll: "down" },
    {
      rules: [replace(leads, { leads: [] }), hang("kin.lead.create")],
      steps: makeFirst,
      ruleHits: ["kin.lead.create:hang"],
    },
  ),
  "agent-form.saving": recipe(
    agents,
    { text: "Create", exact: true, valueIncludes: "busy", minimumHeight: 20, inViewport: false },
    {
      rules: [hang("kin.lead.create")],
      steps: make,
      ruleHits: ["kin.lead.create:hang"],
    },
  ),
  "agent-form.not-permitted": recipe(
    agents,
    { text: "This phone isn't allowed to add agents on this server.", minimumHeight: 16 },
    {
      rules: null,
      steps: steps(...create, waitFor("What it's responsible for")),
      afterSteps: refuseOwnerControls,
      ruleHits: [accessMethod + ":replace"],
    },
  ),
  "agent-form.problem": recipe(agents, "Check the details and try again.", { steps: make }),
  "agents.add": recipe(agents, { text: "New agent", type: "Button" }),
  "agents.bad-link": recipe("kin/%20/{orgId}/agents", "This link doesn't open anything"),
  "agents.empty": recipe(
    agents,
    { text: "No agents yet", scroll: "down" },
    {
      rules: [replace(leads, { leads: [] })],
    },
  ),
  "agents.loading": recipe(agents, { text: "Loading agents", scroll: "down" }),
  ...failures("agents.list-failed-", agents),
  "agents.many": recipe(
    agents,
    {
      text: "Finance",
      exact: true,
      scroll: "down",
      alongside: [{ text: "Chief of staff", exact: true, inViewport: true }],
    },
    { setup: list("two"), ruleHits: [leads + ":replace"] },
  ),
  "agents.one": recipe(
    agents,
    { text: "Chief of staff", exact: true, scroll: "down", absentText: "Finance" },
    { setup: list("one"), ruleHits: [leads + ":replace"] },
  ),
  "agents.retired": recipe(
    agents,
    { text: "Finance, Retired", scroll: "down" },
    {
      setup: list("retired"),
      steps: reveal("Retired. 1 agent"),
    },
  ),
  "agents.restoring": recipe(
    agents,
    { text: "Restoring…", enabled: false, type: "Button" },
    {
      setup: list("retired", hang("kin.lead.restore")),
      rules: null,
      ruleHits: ["kin.lead.restore:hang"],
      steps: steps(...reveal("Retired. 1 agent"), tapLabel("Finance, Retired"), ...confirmRestore),
    },
  ),
  "agents.team-agent": recipe(
    agents,
    { text: "Off", exact: true, type: "Button" },
    {
      setup: list("two"),
      steps: steps(waitFor("Team agent"), tap("Team agent, Chief of staff")),
    },
  ),
  "agents.team-agent-disabled": recipe(
    agents,
    {
      text: "Team agent, …",
      exact: true,
      alongside: [{ text: "Loading agents" }],
    },
    { rules: [hang(leads)] },
  ),
  "agents.team-agent-failed": recipe(agents, "Check the details and try again.", {
    setup: list("two"),
    steps: steps(waitFor("Team agent"), tap("Team agent, Chief of staff"), tap("Off")),
  }),
};
