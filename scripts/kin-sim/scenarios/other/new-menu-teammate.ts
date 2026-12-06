import { newMenu, phoneNew } from "./new-menu.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.new-menu.teammate",
  title: "Chats: a teammate's New menu does not expose owner actions",
  covers: ["web.new-agent-button.menu-kin-people-chat-newchat"],
  as: "teammate",
  open: { web: "/kin", phone: phoneNew },
  steps: [{ do: "tap", target: newMenu }],
  settle: { text: "Message someone" },
} satisfies SimScenario;
