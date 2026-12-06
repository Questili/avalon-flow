import type { SimScenario } from "../../types.ts";

// Records a product bug: offline, giving keyboard focus to a navigation link makes the app
// reload onto the browser's no-internet page, losing the readable chat. When the app is fixed
// this witness must flip to "the chat survives", so the scenario stops navigating.
export default {
  id: "faults.chat-device-offline-nav-reload",
  title: "Offline, focusing a navigation link reloads the app onto the browser's no-internet page",
  covers: [],
  as: "owner",
  open: { web: "chat:chief" },
  settle: "idle",
  webProof: {
    before: [{ do: "check", anchor: { target: "text:Wrote the brief." } }],
    exactPath: true,
    offlineReload: { focus: "link:Tasks", narrowFocus: "role:link:Back to chats" },
    witness: [{ target: "text:ERR_INTERNET_DISCONNECTED" }],
  },
} satisfies SimScenario;
