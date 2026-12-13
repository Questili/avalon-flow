import { otherWebProof } from "./proof-expectations.ts";
import {
  KinChat,
  KinChatListEvent,
  KinLeadsListResult,
  KinPeopleListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimScenario } from "./types.local.ts";

const decodeChat = Schema.decodeUnknownSync(Schema.toCodecJson(KinChat));
const decodeChats = Schema.decodeUnknownSync(Schema.Array(Schema.toCodecJson(KinChatListEvent)));
const decodePeople = Schema.decodeUnknownSync(Schema.toCodecJson(KinPeopleListResult));
const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
const rename = "kin.groups.rename";
const pin = "kin.chats.pin";
const mute = "kin.chats.mute";
const studioGroup = "Winter catalogue workshop";

function seedGroup(title: string, count: 0 | 1 | 2) {
  return async (sim: SimHandle) => {
    const events = decodeChats(await sim.rpc("owner", "kin.chats.subscribe", { resumeFrom: null }));
    const snapshot = events.find((item) => item._tag === "snapshot");
    if (snapshot === undefined) throw new Error("The chat subscription did not send its snapshot");
    const group = snapshot.chats.find((chat) => chat.kind === "team_group" && chat.title === title);
    if (group === undefined) {
      const [{ people }, { leads }] = await Promise.all([
        sim.rpc("owner", "kin.people.list").then(decodePeople),
        sim.rpc("owner", "kin.leads.list").then(decodeLeads),
      ]);
      const member = people.find(({ displayName }) => displayName === "Zoya Sheikh");
      const agentIds = leads
        .filter(({ name }) => name === "Finance" || name === "Chief of staff")
        .map(({ agentId }) => agentId)
        .slice(0, count);
      if (member === undefined || agentIds.length !== count)
        throw new Error("The lifecycle people and agents are required");
      const created = decodeChat(
        await sim.rpc("owner", "kin.groups.create", {
          title,
          agentIds,
          personIds: [member.personId],
        }),
      );
      await sim.rpc("owner", pin, { chatId: created.chatId, pinned: true });
    } else {
      await sim.rpc("owner", pin, { chatId: group.chatId, pinned: true });
    }
  };
}

const open = (title: string) => ({
  web: "/kin",
  phone: `Open Chats, then ${title} and its group details`,
});
const steps = (title: string) =>
  [
    { do: "tap", target: title },
    { do: "tap", target: `${title}: open details` },
  ] as const;

export const groupReady = {
  id: "other.group-sheet.ready",
  title: "Group details: people, agents and the default answerer",
  covers: [
    "web.group-sheet.sheet",
    "web.group-sheet.loading-name-null",
    "web.group-sheet.role-canchange",
    "web.group-sheet.role-canchange-kingrouptakesadds-group-chat",
    "web.group-sheet.role-canchange-member-kind-owner-member-you",
    "web.group-sheet.variant-canclear",
    "web.group-sheet.variant-canmute",
    "web.group-sheet.variant-choosesanswerer",
  ],
  as: "owner",
  setup: seedGroup(studioGroup, 2),
  open: open(studioGroup),
  steps: steps(studioGroup),
  settle: { text: "Mute notifications" },
} satisfies SimScenario;

export function groupAgents(count: 0 | 1): SimScenario {
  const title = count === 0 ? "Winter catalogue crew" : "Winter proofing crew";
  return {
    ...groupReady,
    id: `other.group-sheet.agents-${count === 0 ? "empty" : "one"}`,
    title: `Group details: ${count} agents in the group`,
    covers: [`web.group-sheet.empty-leads-length-0${count === 1 ? ".one" : ""}`],
    setup: seedGroup(title, count),
    open: open(title),
    steps: steps(title),
    settle: {
      text:
        count === 0
          ? "No agent is in this group, so messages here get no answer from one."
          : "Who can read new messages",
    },
  };
}

const renameSteps = [
  ...steps(studioGroup),
  { do: "tap", target: "Rename group" },
  { do: "type", target: "Name", value: "Winter catalogue workshop review" },
  { do: "tap", target: "Save name" },
] as const;

export const groupRenamePending = {
  ...groupReady,
  id: "other.group-sheet.rename-pending",
  webProof: otherWebProof("other.group-sheet.rename-pending"),
  title: "Group details: rename remains in progress",
  covers: ["web.group-sheet.pending-save-name", "web.group-sheet.pending-cancel"],
  rules: [hang(rename)],
  steps: renameSteps,
  settle: { text: "Save name" },
} satisfies SimScenario;

export const groupRenameFailure = {
  ...groupReady,
  id: "other.group-sheet.rename-failed",
  title: "Group details: rename is rejected",
  covers: [
    "web.group-sheet.banner-error-members",
    "web.group-sheet.failed-asyncresult-isfailure-result-squashatomcommandfailure",
  ],
  rules: [readFault(rename, "busy")],
  steps: renameSteps,
  settle: {
    text: "Couldn't rename this group. Avalon Flow isn't answering right now. Try again in a moment.",
  },
} satisfies SimScenario;

export const groupRemoveConfirm = {
  ...groupReady,
  id: "other.group-sheet.remove-confirm",
  title: "Group details: confirm removing a teammate",
  covers: ["web.group-sheet.dialog"],
  steps: [...steps(studioGroup), { do: "tap", target: "Remove Zoya Sheikh" }],
  settle: { text: "Remove Zoya Sheikh?" },
} satisfies SimScenario;

export const groupMutePending = {
  ...groupReady,
  id: "other.group-sheet.mute-pending",
  title: "Group details: saving notification preference",
  covers: [
    "web.group-sheet.pending",
    "web.group-sheet.pending-2",
    "web.group-sheet.pending-3",
    "web.group-sheet.pending-4",
    "web.group-sheet.pending-5",
    "web.group-sheet.pending-rename-group",
    "web.group-sheet.pending-delete-group",
  ],
  rules: [hang(mute)],
  steps: [...steps(studioGroup), { do: "tap", target: "Mute notifications" }],
  settle: { text: "Mute notifications" },
} satisfies SimScenario;

export const pinPending = {
  ...groupReady,
  id: "other.pin.unpin-pending",
  title: "Group details: unpin is still in progress",
  covers: ["web.pin-switch.pending"],
  rules: [hang(pin)],
  steps: [...steps(studioGroup), { do: "tap", target: "Pin to top" }],
  settle: { text: "Pin to top" },
} satisfies SimScenario;

export const pinFailure = {
  ...pinPending,
  id: "other.pin.unpin-failed",
  title: "Group details: unpin fails and the previous value is retained",
  covers: ["web.pin-switch.failed-asyncresult-isfailure-result"],
  rules: [readFault(pin, "busy")],
  settle: {
    text: "Couldn't change that. Avalon Flow isn't answering right now. Try again in a moment.",
  },
} satisfies SimScenario;
