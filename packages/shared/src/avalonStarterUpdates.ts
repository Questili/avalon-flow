import { msg } from "gt-i18n";

type Update = readonly [revision: string, line: string | null];

const MORE_CATEGORIES = msg("There are more categories, such as groceries, health and education.");

/** Newest first. Prepend the definition's hash and what changed for people, or null for no visible change. */
export const avalonStarterUpdates: Readonly<Record<string, ReadonlyArray<Update>>> = {
  bank: [
    ["75bf576828a61791", null],
    ["a9054ddc66292699", null],
    ["4a36cc0b31d7715a", msg("Your balance can now stay up to date from your bank's emails.")],
    ["a893c65e5c739d83", null],
  ],
  clients: [["09f7154a6b45dde5", null]],
  deals: [["24ff3d4483e3279d", null]],
  invoices: [["ad01c801dabc485a", null]],
  overview: [["c69c2147ed45d766", null]],
  plans: [
    ["b413a14ce0880091", MORE_CATEGORIES],
    [
      "b2a0f0aff5ac5d88",
      msg("Adding a date asks only what, when and who. What was filed now says done."),
    ],
    ["92b2249d3d1f108e", msg("What you filed, reached or stopped watching now has its own list.")],
    ["0dec51f66fa565fc", null],
  ],
  projects: [["71058b238bd628cb", null]],
  spending: [
    ["333335b6fd37b643", MORE_CATEGORIES],
    [
      "8c82a4c425311b73",
      msg("Your team can add what they paid themselves, and you're asked to pay them back."),
    ],
    ["1cbf8ba7ee038f02", null],
  ],
  tasks: [["76791379e84acec4", null]],
};

export function avalonStarterNews(updates: ReadonlyArray<Update>, since: string) {
  const lines: string[] = [];
  for (const [revision, line] of updates) {
    if (revision === since || lines.length === 3) break;
    if (line !== null) lines.push(line);
  }
  return lines;
}
