import { mFallback, msg, type M } from "gt-react-native";

/**
 * The dock's own places in the language on screen, keyed by the native bar's names: left out, the
 * native bar draws its built-in English. Files keeps Docs' old id ("docs") so the installed app
 * draws it without a new build.
 */
const KIN_DOCK_PLACES = {
  threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  tasks: msg({ context: "navigation tab, the team's tasks" })`Tasks`,
  money: msg({ context: "navigation tab, the company's money" })`Money`,
  clients: msg({ context: "navigation tab, the company's clients" })`Clients`,
  docs: msg({ context: "navigation tab, the company's files" })`Files`,
};

export const kinDockNativeTitles = (
  titles: Readonly<Record<string, string>> | undefined,
  resolve: M = mFallback,
): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(
    Object.entries(KIN_DOCK_PLACES).map(([tab, title]) => [tab, resolve(title)]),
  ),
  ...titles,
});
