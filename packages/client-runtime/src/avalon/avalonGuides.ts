/**
 * Shared in-app guides for web and phone: plain-language topics, role-filtered deep links,
 * ready prompts for the Chief of staff, and contextual "How this works" mappings.
 */

import { msg } from "gt-i18n";

export type AvalonGuideTopicId =
  | "getting-started"
  | "agents"
  | "work-money"
  | "spaces"
  | "automation"
  | "support";

export type AvalonGuideActionTarget =
  | "settings:company"
  | "settings:agents"
  | "settings:rules"
  | "settings:check-ins"
  | "settings:connections"
  | "settings:sections"
  | "settings:team"
  | "settings:notifications"
  | "settings:providers"
  | "place:tasks"
  | "place:money"
  | "place:clients";

export interface AvalonGuidePrompt {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly ownerOnly?: boolean;
}

export interface AvalonGuideAction {
  readonly label: string;
  readonly target: AvalonGuideActionTarget;
  readonly ownerOnly?: boolean;
}

export interface AvalonGuideTopic {
  readonly id: AvalonGuideTopicId;
  readonly title: string;
  readonly summary: string;
  readonly bullets: readonly string[];
  readonly actions: readonly AvalonGuideAction[];
  readonly prompts: readonly AvalonGuidePrompt[];
}

export const AVALON_GUIDE_COPY = {
  title: msg("Guides"),
  helpAndGuides: msg("Help & guides"),
  subtitle: msg(
    "How Avalon Flow works, with quick links and ready prompts for your Chief of staff.",
  ),
  askChiefHeading: msg("Try asking Chief of staff"),
  howThisWorks: msg("How this works"),
  openGuides: msg("Open Guides"),
  supportHeading: msg("Support & diagnostics"),
  allSpaces: msg("All Spaces"),
  allSpacesHint: msg("Open any Space, or choose which ones stay in your bottom bar."),
  navigationBar: msg("Navigation bar"),
  customizeBar: msg("Customize navigation bar"),
  pinnedInBar: msg("In your bar"),
  moreSpaces: msg("More Spaces"),
  noMoreSpaces: msg("Every Space you can open is already in your bar."),
  aiAccounts: msg("AI accounts"),
  chiefUnavailable: msg("Add a Chief of staff agent first to try this prompt."),
} as const;

export const AVALON_GUIDE_TOPICS: readonly AvalonGuideTopic[] = [
  {
    id: "getting-started",
    title: msg("Getting started"),
    summary: msg(
      "Chats are where you talk to your team and agents. Spaces hold the live records behind them.",
    ),
    bullets: [
      msg(
        "Ask your Chief of staff in plain language to track work, follow up with clients, or draft updates.",
      ),
      msg(
        "Nothing leaves your company without you: outgoing emails, invoices, and key actions pause for your approval.",
      ),
      msg(
        "Invite teammates with just the places they need; everyone else stays focused on their own chats and tasks.",
      ),
    ],
    actions: [
      { label: msg("Company details"), target: "settings:company", ownerOnly: true },
      { label: msg("Team"), target: "settings:team", ownerOnly: true },
      { label: msg("Notifications"), target: "settings:notifications" },
    ],
    prompts: [
      {
        id: "start-overview",
        label: msg("What can you help me run?"),
        prompt: msg(
          "Give me a short overview of what you can help with here, and suggest one first thing we should set up.",
        ),
      },
      {
        id: "start-summary",
        label: msg("Summarize what needs attention"),
        prompt: msg(
          "Look across our open tasks and messages and tell me what needs my attention today.",
        ),
      },
    ],
  },
  {
    id: "agents",
    title: msg("Working with agents"),
    summary: msg(
      "Each agent has a role, standing rules to follow, and shared memory that grows as you work.",
    ),
    bullets: [
      msg(
        "Standing rules apply across every chat and task, so you only have to state company policy once.",
      ),
      msg(
        "Start with your Chief of staff for day-to-day coordination, and add specialist agents like Finance when you need them.",
      ),
      msg("Review and edit what agents remember in Memory at any time."),
    ],
    actions: [
      { label: msg("Agents"), target: "settings:agents", ownerOnly: true },
      { label: msg("Standing rules"), target: "settings:rules", ownerOnly: true },
      { label: msg("AI accounts"), target: "settings:providers", ownerOnly: true },
    ],
    prompts: [
      {
        id: "agents-rules",
        label: msg("Draft 3 standing rules"),
        prompt: msg(
          "Help me write three clear standing rules for how our agents should communicate and handle approvals.",
        ),
        ownerOnly: true,
      },
      {
        id: "agents-delegate",
        label: msg("Turn a note into a task"),
        prompt: msg(
          "Ask me what I need done and turn it into a clear task with steps and a due date.",
        ),
      },
    ],
  },
  {
    id: "work-money",
    title: msg("Tasks, Clients & Money"),
    summary: msg(
      "Every task, client, deal, invoice, and expense stays linked so nothing falls through the cracks.",
    ),
    bullets: [
      msg(
        "Open any task to check off steps, see linked files, or start a focused discussion right beside it.",
      ),
      msg("Clients and Prospects keep contacts, deals, and project history in one place."),
      msg("Money tracks invoices, bills, bank alerts, and approvals with a full audit trail."),
    ],
    actions: [
      { label: msg("Open Tasks"), target: "place:tasks" },
      { label: msg("Open Clients"), target: "place:clients" },
      { label: msg("Open Money"), target: "place:money", ownerOnly: true },
    ],
    prompts: [
      {
        id: "work-overdue",
        label: msg("Check overdue work"),
        prompt: msg(
          "List any overdue tasks or stalled follow-ups and recommend what to unblock first.",
        ),
      },
      {
        id: "work-money",
        label: msg("Review money snapshot"),
        prompt: msg(
          "Give me a quick snapshot of unpaid invoices, upcoming bills, and anything waiting on approval.",
        ),
        ownerOnly: true,
      },
    ],
  },
  {
    id: "spaces",
    title: msg("Spaces & Custom Views"),
    summary: msg(
      "Spaces let your team organize any list (from orders to inventory) with custom fields, views, and actions.",
    ),
    bullets: [
      msg(
        "Pin the Spaces you use every day to your navigation bar, and reach the rest from All Spaces.",
      ),
      msg(
        "Ask an agent to build a new Space or add columns, groupings, and quick actions to an existing one.",
      ),
      msg("Each Space respects team access, so teammates only see the records meant for them."),
    ],
    actions: [{ label: msg("Manage Spaces"), target: "settings:sections", ownerOnly: true }],
    prompts: [
      {
        id: "spaces-create",
        label: msg("Design a new Space"),
        prompt: msg(
          "Help me design a custom Space for my team. Ask what we want to track and propose the fields and views.",
        ),
        ownerOnly: true,
      },
      {
        id: "spaces-views",
        label: msg("Show what Spaces we have"),
        prompt: msg(
          "List the Spaces currently set up in our company and explain what each one tracks.",
        ),
      },
    ],
  },
  {
    id: "automation",
    title: msg("Check-ins, Mail & GitHub"),
    summary: msg(
      "Connect mailboxes and repositories so agents keep up with incoming work on a calm schedule.",
    ),
    bullets: [
      msg("Check-ins send scheduled morning or weekly briefs without you having to ask."),
      msg(
        "Connect your work email so agents can spot bills, track threads, and draft replies for your approval.",
      ),
      msg(
        "Mail rules let you decide automatically what agents should do when specific messages arrive.",
      ),
    ],
    actions: [
      { label: msg("Connections"), target: "settings:connections" },
      { label: msg("Check-ins"), target: "settings:check-ins", ownerOnly: true },
    ],
    prompts: [
      {
        id: "auto-checkin",
        label: msg("Set up a morning brief"),
        prompt: msg(
          "Help me tune our morning check-in so it covers only what matters most to start the day.",
        ),
        ownerOnly: true,
      },
      {
        id: "auto-mail",
        label: msg("Suggest a mail rule"),
        prompt: msg(
          "Walk me through setting up a safe mail rule for incoming client or billing emails.",
        ),
      },
    ],
  },
  {
    id: "support",
    title: msg("Support & diagnostics"),
    summary: msg(
      "Find your host's support contact, legal links, and diagnostic details to share if something looks off.",
    ),
    bullets: [
      msg(
        "Copy diagnostic details in one tap to share app version, connection state, and host status.",
      ),
      msg("Your company's messages and records stay on your own host computer."),
    ],
    actions: [],
    prompts: [],
  },
];

export type AvalonGuideContext = "spaces" | "rules" | "check-ins" | "connections" | "mail-rules";

export const AVALON_GUIDE_CONTEXT_TOPIC: Readonly<Record<AvalonGuideContext, AvalonGuideTopicId>> =
  {
    spaces: "spaces",
    rules: "agents",
    "check-ins": "automation",
    connections: "automation",
    "mail-rules": "automation",
  };

export function avalonGuideTopicById(id: string | null | undefined): AvalonGuideTopic {
  return AVALON_GUIDE_TOPICS.find((topic) => topic.id === id) ?? AVALON_GUIDE_TOPICS[0]!;
}

/** Filters each topic's actions and prompts to what this viewer is allowed to use. */
export function avalonGuideTopicsForRole(input: {
  readonly ownerLevel: boolean;
  readonly computer?: boolean;
  readonly seesClients?: boolean;
}): readonly AvalonGuideTopic[] {
  return AVALON_GUIDE_TOPICS.map((topic) => ({
    ...topic,
    actions: topic.actions.filter((action) => {
      if (action.ownerOnly && !input.ownerLevel) return false;
      if (action.target === "settings:providers" && input.computer === false) return false;
      if (action.target === "place:clients" && input.seesClients === false) return false;
      return true;
    }),
    prompts: topic.prompts.filter((prompt) => !prompt.ownerOnly || input.ownerLevel),
  }));
}
