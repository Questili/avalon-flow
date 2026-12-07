import { otherWebProof } from "./proof-expectations.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const name = "Chief of staff";
const mute = "kin.chats.mute";
const clear = "kin.chats.clear";

export const agentSheetReady = {
  id: "other.agent-sheet.ready",
  title: "Agent chat details: owner controls",
  covers: [
    "web.agent-sheet.sheet",
    "web.agent-sheet.variant-about-kind-own",
    "web.agent-sheet.variant-about-kind-own-2",
    "web.agent-sheet.variant-canclear",
    "web.agent-sheet.variant-canmute",
  ],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chief of staff in Chats, then its details",
  },
  steps: [
    { do: "tap", target: name },
    { do: "tap", target: `${name}: open details` },
  ],
  settle: { text: "Clear chat" },
} satisfies SimScenario;

const muteSteps = [...agentSheetReady.steps, { do: "tap", target: "Mute notifications" }] as const;
export const agentSheetMutePending = {
  ...agentSheetReady,
  id: "other.agent-sheet.mute-pending",
  webProof: otherWebProof("other.agent-sheet.mute-pending"),
  title: "Agent chat details: the mute change is in flight",
  covers: ["web.agent-sheet.pending"],
  rules: [hang(mute)],
  steps: muteSteps,
  settle: { text: "Clear chat" },
} satisfies SimScenario;

export const agentSheetMuteRefused = {
  ...agentSheetReady,
  id: "other.agent-sheet.mute-refused",
  title: "Agent chat details: the mute change is refused",
  covers: [
    "web.agent-sheet.failed-asyncresult-isfailure-result",
    "web.agent-sheet.failed-setmutestate-asyncresult-isfailure-result-failed-idle",
    "web.agent-sheet.failed-mutestate-failed",
  ],
  rules: [readFault(mute, "busy")],
  steps: muteSteps,
  settle: {
    text: "Couldn't change that. Avalon Flow isn't answering right now. Try again in a moment.",
  },
} satisfies SimScenario;

const confirmTitle = "Clear this chat?";
export const agentSheetClearConfirm = {
  ...agentSheetReady,
  id: "other.agent-sheet.clear-confirm",
  title: "Agent chat details: confirmation before clearing the chat",
  covers: ["web.agent-sheet.dialog-kin-clear-chat-title"],
  steps: [...agentSheetReady.steps, { do: "tap", target: "Clear chat" }],
  settle: { text: confirmTitle },
} satisfies SimScenario;

export const agentSheetClearRefused = {
  ...agentSheetClearConfirm,
  id: "other.agent-sheet.clear-refused",
  title: "Agent chat details: clearing the chat is refused",
  covers: ["web.agent-sheet.failed-clearstate-failed"],
  rules: [readFault(clear, "busy")],
  steps: [...agentSheetClearConfirm.steps, { do: "tap", target: `${confirmTitle} › Clear chat` }],
  settle: {
    text: "Couldn't clear this chat. Avalon Flow isn't answering right now. Try again in a moment.",
  },
} satisfies SimScenario;
