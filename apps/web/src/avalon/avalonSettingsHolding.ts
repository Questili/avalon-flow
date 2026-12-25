import type { AvalonSettingsPage } from "@t3tools/client-runtime/avalon/avalonNavigation";

// A whole page found by name: it opens with no row to land on.
const AVALON_SETTING_PAGES: Readonly<Record<string, AvalonSettingsPage>> = {
  "avalon-profile": "profile",
  "avalon-team": "team",
  "avalon-connections": "connections",
  "avalon-agents": "agents",
  "avalon-rules": "rules",
  "avalon-memory": "memory",
  "avalon-host": "host",
  "avalon-guides": "guides",
};

// A found Avalon setting that Avalon's Settings keeps on another page than its app address names.
const AVALON_SETTING_ELSEWHERE: Readonly<Record<string, AvalonSettingsPage>> = {
  "avalon-agent-model": "agents",
  "avalon-talk-to": "agents",
  "avalon-other-agents": "agents",
  "avalon-stop": "agents",
  "avalon-invite": "team",
  "avalon-who-can-message": "team",
  "thread-notifications": "notifications",
  "avalon-settle-read-chats": "appearance",
  "avalon-my-check-ins": "notifications",
  "avalon-quiet-hours": "notifications",
  "avalon-devices": "devices",
  "avalon-recovery": "devices",
  "avalon-coding-agent-keys": "devices",
  "avalon-sign-out": "devices",
  "avalon-leave-team": "devices",
  "avalon-chat-opens-in": "appearance",
  "avalon-theme": "appearance",
  "avalon-backups": "host",
  "avalon-host-space": "host",
  ...AVALON_SETTING_PAGES,
};

/** The page of Avalon's Settings that holds the setting `target`, reached from an address for `page`. */
export const avalonSettingsPageHolding = (
  page: AvalonSettingsPage,
  target: string,
): AvalonSettingsPage => AVALON_SETTING_ELSEWHERE[target] ?? page;

/** The row Settings lands on for the setting `target`: none for a page found by its own name. */
export const avalonSettingsRowHolding = (target: string): string | undefined =>
  target === "" || Object.hasOwn(AVALON_SETTING_PAGES, target) ? undefined : target;

/** The subpages of Connections that hold every mailbox's rules, and the senders whose bills are read. */
export const AVALON_MAIL_RULES_SUBPAGE = "mail-rules";
export const AVALON_BILLS_SUBPAGE = "billing-senders";

const AVALON_SETTING_SUBPAGES: Readonly<Record<string, string>> = {
  "avalon-mail-rules": AVALON_MAIL_RULES_SUBPAGE,
  "avalon-bill-senders": AVALON_BILLS_SUBPAGE,
};

/** The subpage, inside its page, that holds the setting `target`; none for one on the page itself. */
export const avalonSettingsSubpageHolding = (target: string): string | undefined =>
  Object.hasOwn(AVALON_SETTING_SUBPAGES, target) ? AVALON_SETTING_SUBPAGES[target] : undefined;
