import { readAliases, resolveCover, type LoadedEntry } from "../catalogue/index.ts";
import type { SimScenario, Theme } from "../types.ts";

export const webTiers = ["owner", "role-views", "remaining"] as const;
export type WebTier = (typeof webTiers)[number];

export const recipeRoleKey = (id: string, role: SimScenario["as"]) => `${id}\t${role}`;

function roleSpecific(entry: LoadedEntry) {
  return (
    !entry.roles.includes("owner") ||
    /^role(?::|$)/i.test(entry.state) ||
    /\b(?:co-owner|teammate|lead|owner-only|owner-read-only)\b/i.test(
      `${entry.id.slice(4)} ${entry.state}`,
    )
  );
}

export function webPriority(
  scenarios: ReadonlyArray<SimScenario>,
  catalogue: ReadonlyArray<LoadedEntry>,
  accepted: ReadonlySet<string>,
) {
  const entries = new Map(
    catalogue.filter(({ surface }) => surface === "web").map((entry) => [entry.id, entry]),
  );
  const ids = new Set(entries.keys());
  const aliases = readAliases();
  const claims = (scenario: SimScenario) =>
    [...new Set(scenario.covers.map((id) => resolveCover(id, ids, aliases).id))]
      .map((id) => entries.get(id))
      .filter(
        (entry): entry is LoadedEntry => entry !== undefined && entry.roles.includes(scenario.as),
      );
  const singleClaim = (scenario: SimScenario) => claims(scenario).length === 1;
  const ranked = scenarios
    .filter(({ open, webProof }) => open.web && !webProof?.public)
    .toSorted(
      (a, b) =>
        Number(accepted.has(recipeRoleKey(b.id, b.as))) -
          Number(accepted.has(recipeRoleKey(a.id, a.as))) ||
        Number(singleClaim(b)) - Number(singleClaim(a)) ||
        a.id.localeCompare(b.id),
    );
  const owner = new Map<string, string>();
  const roleViews = new Map<string, string>();
  for (const scenario of ranked) {
    for (const entry of claims(scenario)) {
      const { id } = entry;
      if (entry.product === "t3-coding" || (entry.builds && !entry.builds.includes("web-kin-only")))
        continue;
      if (scenario.as === "owner") {
        if (!owner.has(id)) owner.set(id, scenario.id);
      } else if (roleSpecific(entry)) {
        const key = recipeRoleKey(id, scenario.as);
        if (!roleViews.has(key)) roleViews.set(key, scenario.id);
      }
    }
  }
  const ownerRecipes = new Set(owner.values());
  const roleRecipes = new Set(roleViews.values());
  return {
    owner,
    roleViews,
    tier(scenario: string, theme: Theme): WebTier {
      if (ownerRecipes.has(scenario)) return "owner";
      if (theme === "light" && roleRecipes.has(scenario)) return "role-views";
      return "remaining";
    },
  };
}
