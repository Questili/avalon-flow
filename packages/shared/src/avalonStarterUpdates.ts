import { msg } from "gt-i18n";

type Update = readonly [revision: string, line: string | null];

/** Newest first. Prepend the definition's hash and what changed for people, or null for no visible change. */
export const avalonStarterUpdates: Readonly<Record<string, ReadonlyArray<Update>>> = {
  bank: [
    ["75bf576828a61791", msg("Late emails from your bank no longer replace a newer balance.")],
  ],
  clients: [["09f7154a6b45dde5", null]],
  deals: [["24ff3d4483e3279d", null]],
  invoices: [["ad01c801dabc485a", null]],
  overview: [["c69c2147ed45d766", null]],
  plans: [["92b2249d3d1f108e", null]],
  projects: [["71058b238bd628cb", null]],
  spending: [
    [
      "8c82a4c425311b73",
      msg(
        "People with the Team role can add their own expenses. Owners are asked to pay them back.",
      ),
    ],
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
