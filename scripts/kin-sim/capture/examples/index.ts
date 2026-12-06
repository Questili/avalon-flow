import type { SimScenario } from "../types.local.ts";

const example = (
  id: string,
  title: string,
  web: string,
  text: string,
  as: SimScenario["as"] = "owner",
  covers: ReadonlyArray<string> = [],
): SimScenario => ({ id, title, covers, as, open: { web }, settle: { text } });

export default [
  example("chats-list", "Chats list", "home", "Chief of staff"),
  example("chat-reply", "Chat with a reply", "{chiefChat}", "Wrote the brief.", "owner", [
    "web.kin-chat.card.doc.shown",
  ]),
  example("tasks", "Tasks as a teammate", "tasks", "Design the booking flow screens", "teammate"),
  example("money", "Money as owner", "money", "Statements, bank alerts, rates and more"),
  example("clients", "Clients as owner", "clients", "Harbourline Logistics"),
  example("docs", "Documents", "docs", "Lumen Grove booking app: brief"),
  example(
    "scheduled",
    "Scheduled as a teammate",
    "scheduled",
    "Nothing scheduled yet",
    "teammate",
    ["web.scheduled.empty"],
  ),
  example(
    "settings",
    "Profile settings as a teammate",
    "/kin?settings=profile",
    "Zoya Sheikh",
    "teammate",
    ["web.settings-profile.role-ischatonlysession"],
  ),
  example("team", "Team settings", "/kin?settings=team", "Zoya Sheikh"),
  {
    ...example(
      "developer-panel",
      "Developer panel",
      "/kin?settings=host",
      "What Avalon Flow's rules stopped",
      "owner",
      ["web.developer-panel.sheet-kin-developer-copy-title"],
    ),
    motion: true,
    steps: [
      { do: "tap", target: "label=Developer mode" },
      { do: "tap", target: 'css=button[aria-label="Close"]:visible' },
      {
        do: "tap",
        target:
          'css=button[aria-label="Open developer panel"], button[aria-label$="in the last 24 hours"]',
      },
    ],
  },
] satisfies ReadonlyArray<SimScenario>;
