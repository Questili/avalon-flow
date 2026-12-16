import { isElectron } from "../env";
import type { SettingsSearchItem } from "../components/settings/settingsSearch";
import { KIN_CODING_SETTINGS } from "./kinRootLanding";
import { KIN_SETTINGS_SEARCH_ITEMS } from "./kinSettingsSearch";
import { KIN_WEB_ONLY } from "./kinWebOnly";

export {
  KIN_CODING_SETTINGS,
  kinCodingLanding,
  kinRootLanding,
  redirectCodingToKin,
} from "./kinRootLanding";

/**
 * Rows and sections on the Settings pages Kin keeps that only serve coding threads, by their
 * search anchor. Search leaves them out and the pages don't draw them; a section is named here
 * when nothing Kin keeps is left in it.
 */
export const KIN_CODING_SETTING_ROWS: ReadonlySet<string> = new Set([
  // General
  "navigation-entries",
  "notifications",
  "thread-notifications",
  "in-app-notifications",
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
  "sidebar-row-layout",
  // Providers
  "text-generators",
  // Environments
  "load-balancing",
  "pull-request-routing",
  // Connections: the browser preview's tunnel, for the Browser page Kin hides
  "preview-tunnel",
  // Connections: the address outside agents use to reach T3 Code's coding tools
  "mcp-url",
  // Connections and Labs: linking to other machines, which stays off on Kin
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

/** Keys that work over Kin's own pages; Keybindings lists no other command in the Kin web app. */
const KIN_APP_KEYS: ReadonlySet<string> = new Set([
  "commandPalette.toggle",
  "kin.switchList",
  "kin.developer",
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

/** Whether the Kin web app leaves out the Settings row or section with this anchor. */
export function kinSettingHidden(id: string | undefined, kinOnly = KIN_WEB_ONLY): boolean {
  if (!kinOnly || id === undefined) return false;
  // Desktop keeps its quit shortcut there; on the web nothing in Confirmations is left.
  if (id === "confirmations") return !isElectron;
  if (id.startsWith(KEYBINDING_ANCHOR))
    return !KIN_APP_KEYS.has(id.slice(KEYBINDING_ANCHOR.length));
  return KIN_CODING_SETTING_ROWS.has(id);
}

/** Whether Keybindings lists this command in the app; the Kin web app lists only `KIN_APP_KEYS`. */
export const kinKeyShown = (command: string, kinOnly = KIN_WEB_ONLY): boolean =>
  !kinSettingHidden(`${KEYBINDING_ANCHOR}${command}`, kinOnly);

/** The developer panel's shortcut does nothing for someone who can't open the panel, so it isn't listed. */
export const kinKeyListed = (command: string, developer: boolean, kinOnly = KIN_WEB_ONLY) =>
  kinKeyShown(command, kinOnly) && (developer || command !== "kin.developer");

const codingSetting = (item: { readonly id?: string; readonly to: string }) =>
  KIN_CODING_SETTINGS.has(item.to) || kinSettingHidden(item.id, true);

/** The settings pages and search rows the app offers, less the coding ones in the Kin web app. */
export function kinSettingsShown<Item extends { readonly id?: string; readonly to: string }>(
  items: ReadonlyArray<Item>,
  kinOnly = KIN_WEB_ONLY,
): ReadonlyArray<Item> {
  return kinOnly ? items.filter((item) => !codingSetting(item)) : items;
}

const KIN_SEARCH_IDS: ReadonlySet<string> = new Set(
  KIN_SETTINGS_SEARCH_ITEMS.map((item) => item.id),
);

/**
 * What the app's settings search leaves out for Kin: Kin's own settings without a host running
 * Kin, Deal stages while Deals is off, in the Kin web app the coding settings, and over Kin the
 * coding pages the sidebar leaves out until Developer mode (`codingPagesHidden`).
 */
export const kinSettingsSearchHidden =
  (
    kin: {
      readonly host: boolean;
      readonly dealsOn: boolean;
      readonly codingPagesHidden?: boolean;
    },
    kinOnly = KIN_WEB_ONLY,
  ) =>
  (item: SettingsSearchItem): boolean =>
    (KIN_SEARCH_IDS.has(item.id) && !kin.host) ||
    (item.id === "kin-deals" && !kin.dealsOn) ||
    (kinOnly && codingSetting(item)) ||
    (kin.codingPagesHidden === true && KIN_CODING_SETTINGS.has(item.to));
