import { newMenu } from "./new-menu.ts";
import type { SimScenario } from "./types.local.ts";

export const profileSheet = {
  id: "other.profile.chat-sheet",
  title: "Teammate profile: sheet over a direct chat",
  covers: ["web.kin-overlay-parts.sheet", "web.avatar.variant-avatar-kind-person"],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open a chat with Zoya Sheikh, then tap her profile in the header",
  },
  steps: [
    { do: "tap", target: newMenu },
    { do: "tap", target: "Message someone" },
    { do: "tap", target: "Message Zoya Sheikh" },
    { do: "tap", target: "Zoya Sheikh: open details" },
  ],
  settle: { text: "Zoya Sheikh › Message" },
} satisfies SimScenario;

export const profileDialog = {
  ...profileSheet,
  id: "other.profile.settings-dialog",
  title: "Teammate profile: a dialog above the Settings modal",
  covers: ["web.kin-overlay-parts.dialog"],
  open: { web: "/kin?settings=team", phone: "Open Settings, then Team and your own profile" },
  steps: [{ do: "tap", target: "Open Rhea Kapoor" }],
  settle: { text: "Your profile" },
} satisfies SimScenario;
