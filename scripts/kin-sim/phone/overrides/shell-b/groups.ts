import { KIN_TEAM_ROOM_TEAM_ID } from "@t3tools/contracts";
import {
  inboxRows,
  printableGroup,
  reject,
  replace,
  seedFor,
} from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle } from "../../../types.ts";
import {
  area,
  company,
  scrollTo,
  shot,
  tap,
  type,
  unavailable,
  wait,
  type Recipe,
} from "./shared.ts";

const title = "Print planning desk with agents";
const withoutAgent = "Print discussion without an agent";
const groupLink = company + "/groups/";
const setupGroup = async (sim: SimHandle) => {
  await printableGroup(sim, title, { agents: true });
};
const group = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  shot(company + "/chats", text, {
    setup: setupGroup,
    resolveRoute: async (sim, base) => {
      const id = (await inboxRows(sim)).find((row) => row.title === title)?.chatId;
      if (!id) throw new Error("No seeded print planning group");
      return new URL("groups/" + encodeURIComponent(id), base).href;
    },
    ...extras,
  });
const team = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  group(text, {
    resolveRoute: async (sim, base) => {
      const id = (await inboxRows(sim)).find((row) => row.teamId === KIN_TEAM_ROOM_TEAM_ID)?.chatId;
      if (!id) throw new Error("No seeded Team room");
      return new URL("groups/" + encodeURIComponent(id), base).href;
    },
    ...extras,
  });

const companyAnswerer = async (sim: SimHandle) => {
  const seed = await seedFor(sim);
  await sim.rpc("owner", "kin.groups.setCompany", { leadAgentId: seed.agents.chief!.agentId });
};
const answererRow = "Company chat, Chief of staff";
const clear = [scrollTo("Clear chat"), tap("Clear chat"), wait("Clear this chat?")];
const rename = [
  scrollTo("Rename group"),
  tap("Rename group"),
  wait("Rename group"),
  { do: "type", value: " revised" } as const,
  tap("Save"),
];
const form = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  shot("kin", text, { steps: [tap("New"), tap("New group")], ...extras });
const formEdit = [tap("New"), tap("New group"), type("Group name", "Ambermill Print Planning")];
const formSave = [...formEdit, tap("Create")];

export const groupRecipes = {
  ...area("group", {
    "bad-link": shot(groupLink + "%20", "This link doesn't name a group"),
    loading: group("Loading group"),
    failed: group("Couldn't load this group"),
    members: group("5 members"),
    "no-agent": group("No agent is in this group", {
      setup: async (sim) => {
        await printableGroup(sim, withoutAgent, { agents: false });
      },
      resolveRoute: async (sim, base) => {
        const id = (await inboxRows(sim)).find((row) => row.title === withoutAgent)?.chatId;
        if (!id) throw new Error("No seeded agent-free planning group");
        return new URL("groups/" + encodeURIComponent(id), base).href;
      },
    }),
    manage: group("Deleting closes the group for everyone", { steps: [scrollTo("Rename group")] }),
    "read-only": group("Owner", {
      witness: { text: "Owner", absentText: ["Rename group", "Add agents or people"] },
    }),
    "add-members": group("Add agents or people", { steps: [scrollTo("Add agents or people")] }),
    answerer: group("Name another agent with @ in a message", {
      steps: [scrollTo("Answers when no one is named")],
    }),
    busy: group("Removing…", {
      ruleHits: ["hold-removing-member"],
      steps: [tap("Remove Dev Malhotra"), wait("Remove Dev Malhotra?"), tap("Remove")],
      rules: [
        {
          id: "hold-removing-member",
          match: { method: "kin.groups.removeMember" },
          action: { kind: "hang" },
        },
      ],
    }),
    problem: group("Print planning stays unchanged", {
      steps: rename,
      rules: [reject("kin.groups.rename", "invalid_state", "Print planning stays unchanged.")],
    }),
    "confirm-remove": group("Dev Malhotra stops seeing this group", {
      steps: [scrollTo("Remove Dev Malhotra"), tap("Remove Dev Malhotra")],
    }),
    "confirm-clear": group("2 files stay because documents use them", {
      steps: clear,
      rules: [
        {
          ...replace("kin.chats.clear", { keptFiles: 2 }),
          match: { method: "kin.chats.clear", payloadContains: { preview: true } },
        },
      ],
    }),
    "clear-done": group("Chat cleared", {
      steps: [...clear, tap("Clear chat")],
      rules: [replace("kin.chats.clear", { keptFiles: 2 })],
    }),
    "confirm-delete": group("The group closes for everyone in it", {
      steps: [scrollTo("Delete group"), tap("Delete group")],
    }),
    mute: group("Mute notifications", { steps: [scrollTo("Mute notifications")] }),
    "company-room": team("On, Finance answers", {
      setup: companyAnswerer,
      steps: [scrollTo(answererRow), tap(answererRow)],
      witness: { text: "On, Finance answers", alongside: [{ text: "Off", inViewport: true }] },
    }),
    "company-room-failed": team("Company answering change was refused", {
      setup: companyAnswerer,
      steps: [scrollTo(answererRow), tap(answererRow), tap("On, Finance answers")],
      rules: [
        reject("kin.groups.setCompany", "invalid_state", "Company answering change was refused."),
      ],
    }),
    "company-room-loading": team("Company chat, …", {
      steps: [scrollTo("Company chat, …")],
    }),
  }),
  ...area("group-form", {
    "bad-link": unavailable(
      "KinGroupForm has no registered link. Its only add-members navigation comes from a valid current group ID.",
    ),
    loading: form("Loading your agents and people"),
    "load-failed": unavailable(
      "KinGroupForm computes a loading flag and displays empty arrays for failed reads. It has no read-error banner; its ErrorBanner renders only a failed save.",
    ),
    empty: form("No one to add yet"),
    "agents-and-people": form("Dev Malhotra", {
      steps: [tap("New"), tap("New group"), scrollTo("Dev Malhotra")],
      witness: { text: "Dev Malhotra", alongside: [{ text: "Chief of staff", inViewport: true }] },
    }),
    "not-permitted": unavailable(
      "The New group and Add members controls are both removed before the screen can be opened with denied grants; testing the live permission transition needs a post-navigation grant mutation.",
    ),
    "name-field": form("Group name", { witness: { text: "Group name", type: "TextField" } }),
    "field-error": form("Give the group a name", {
      steps: [tap("New"), tap("New group"), tap("Create")],
    }),
    problem: form("Check the details and try again", { steps: formSave }),
    saving: form("New group", {
      steps: formSave,
      ruleHits: ["kin.groups.create:delay"],
      witness: {
        text: "New group",
        rendered: { host: "ActivityIndicatorView" },
        alongside: [{ text: "Group name", inViewport: true }],
      },
    }),
    discard: form("Discard this group?", { steps: [...formEdit, tap("Close")] }),
  }),
};
