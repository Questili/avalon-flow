import { isElectron } from "../env";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export { avalonCodingLanding, redirectCodingToAvalon } from "./avalonRootLanding";

/** T3 Code's Settings pages that only serve coding threads; the Avalon web app shows none of them. */
export const AVALON_CODING_SETTINGS: ReadonlySet<string> = new Set([
  "/settings/chat",
  "/settings/diffs",
  "/settings/voice",
  "/settings/snap-shot",
  "/settings/threads",
  "/settings/browser",
  "/settings/devices",
  "/settings/scheduled-tasks",
  "/settings/projects",
  "/settings/source-control",
  "/settings/worktrees",
  "/settings/archived",
  // Avalon keeps nothing in Labs once linking to other machines is off
  "/settings/labs",
  // MCP servers for coding agents
  "/settings/tools",
]);

/**
 * Rows and sections on the Settings pages Avalon keeps that only serve coding threads, by their
 * search anchor. Search leaves them out and the pages don't draw them; a section is named here
 * when nothing Avalon keeps is left in it.
 */
export const AVALON_CODING_SETTING_ROWS: ReadonlySet<string> = new Set([
  // General
  "navigation-entries",
  "notifications",
  "thread-notifications",
  "in-app-notifications",
  "notifications-only-when-needed",
  "host-request-notifications",
  "sidebar",
  "project-grouping",
  "project-order",
  "working-shelf",
  "unpin-confirmation",
  "archive-confirmation",
  "delete-confirmation",
  "terminal-close-confirmation",
  // Appearance
  "chat-width",
  "thread-details-items",
  "effort-display",
  "composer-context",
  "prompt-font",
  "terminal-font",
  "separate-fonts",
  "html-preview-width",
  "shared-panel-width",
  "sidebar-row-layout",
  // Providers: its page in the Avalon web app is account sign-in alone (`AvalonProvidersPage`)
  "text-generators",
  "compact-idle-threads",
  "provider-auto-update",
  "provider-health-check-interval",
  // Environments
  "load-balancing",
  "pull-request-routing",
  // Sharing & access: guest links to coding threads
  "shared-threads",
  // Connections: the browser preview's tunnel, for the Browser page Avalon hides
  "preview-tunnel",
  // Connections: the address outside agents use to reach T3 Code's coding tools
  "mcp-url",
  // Connections and Labs: linking to other machines, which stays off on Avalon
  "linked-environments",
  "linked-environments-beta",
  // Maintenance
  "git-fetch-interval",
  // Labs
  "boring-sidebar",
  "boring-sidebar-multiline",
  "guest-links",
  "prompt-suggestions-beta",
  "simlock-hosts",
  "worktree-fast-checkout",
  "workflows-beta",
  "workflow-skipped-runs",
  "agent-feedback",
  // About: T3 Code's CLI, and T3 Code's phone app in the stores
  "cli-command",
  "mobile-app",
]);

/** Keys that work over Avalon's own pages; Keybindings lists no other command in the Avalon web app. */
const AVALON_APP_KEYS: ReadonlySet<string> = new Set([
  "commandPalette.toggle",
  "avalon.switchList",
  "sidebar.toggle",
  "navigation.back",
  "navigation.forward",
  "workspace.focusNext",
  "workspace.focusPrevious",
  "theme.select",
  "appearance.cycle",
  "themeEditor.toggle",
  "usage.open",
  "usage.cost",
  "usage.tokens",
  "usage.limits",
  "usage.period.day",
  "usage.period.week",
  "usage.period.month",
  "usage.period.quarter",
]);

const KEYBINDING_ANCHOR = "keybinding-";

/** Whether the Avalon web app leaves out the Settings row or section with this anchor. */
export function avalonSettingHidden(id: string | undefined, avalonOnly = AVALON_WEB_ONLY): boolean {
  if (!avalonOnly || id === undefined) return false;
  // Desktop keeps its quit shortcut there; on the web nothing in Confirmations is left.
  if (id === "confirmations") return !isElectron;
  if (id.startsWith(KEYBINDING_ANCHOR))
    return !AVALON_APP_KEYS.has(id.slice(KEYBINDING_ANCHOR.length));
  return AVALON_CODING_SETTING_ROWS.has(id);
}

/** Whether Keybindings lists this command in the app; the Avalon web app lists only `AVALON_APP_KEYS`. */
export const avalonKeyShown = (command: string, avalonOnly = AVALON_WEB_ONLY): boolean =>
  !avalonSettingHidden(`${KEYBINDING_ANCHOR}${command}`, avalonOnly);

const codingSetting = (item: { readonly id?: string; readonly to: string }) =>
  AVALON_CODING_SETTINGS.has(item.to) || avalonSettingHidden(item.id, true);

/** The settings pages and search rows the app offers, less the coding ones in the Avalon web app. */
export function avalonSettingsShown<Item extends { readonly id?: string; readonly to: string }>(
  items: ReadonlyArray<Item>,
  avalonOnly = AVALON_WEB_ONLY,
): ReadonlyArray<Item> {
  return avalonOnly ? items.filter((item) => !codingSetting(item)) : items;
}
