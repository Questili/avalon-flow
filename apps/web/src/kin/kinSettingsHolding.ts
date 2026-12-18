import type { KinSettingsPage } from "@t3tools/client-runtime/kin/kinNavigation";

// A whole page found by name: it opens with no row to land on.
const KIN_SETTING_PAGES: Readonly<Record<string, KinSettingsPage>> = {
  "kin-sections": "sections",
  "kin-watch-log": "watches",
  "kin-memory": "memory",
  "kin-rules": "rules",
  "kin-host": "host",
  "kin-recommendations": "recommendations",
};

// A found Kin setting that Kin's Settings keeps on another page than its app address names.
const KIN_SETTING_ELSEWHERE: Readonly<Record<string, KinSettingsPage>> = {
  "kin-agents": "agents",
  "kin-clear-updates": "agents",
  "kin-stop": "agents",
  "kin-who-can-message": "team",
  "thread-notifications": "notifications",
  "kin-settle-read-chats": "notifications",
  "kin-chat-opens-in": "appearance",
  ...KIN_SETTING_PAGES,
};

/** The page of Kin's Settings that holds the setting `target`, reached from an address for `page`. */
export const kinSettingsPageHolding = (page: KinSettingsPage, target: string): KinSettingsPage =>
  KIN_SETTING_ELSEWHERE[target] ?? page;

/** The row Settings lands on for the setting `target`: none for a page found by its own name. */
export const kinSettingsRowHolding = (target: string): string | undefined =>
  target === "" || Object.hasOwn(KIN_SETTING_PAGES, target) ? undefined : target;
