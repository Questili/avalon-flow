import type { SimScenario } from "./types.local.ts";

export const newMenu = "New chat, group, agent or teammate";
export const phoneNew = "Open Chats, then the New menu";

export default {
  id: "other.new-menu.owner",
  title: "Chats: New shows the four owner actions",
  covers: [
    "web.new-agent-button.menu-kin-people-chat-newchat",
    "web.new-agent-button.role-canaddlead",
    "web.new-agent-button.role-canaddteammate",
    "web.new-agent-button.variant-canaddgroup",
  ],
  as: "owner",
  open: { web: "/kin", phone: phoneNew },
  steps: [{ do: "tap", target: newMenu }],
  settle: { text: "Add teammate" },
} satisfies SimScenario;
