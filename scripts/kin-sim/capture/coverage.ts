import type { CatalogueEntry, Role, SimScenario, Surface } from "../types.ts";
import { fullOnlyReason, type WebVariant } from "./web-variant.ts";

interface Claim {
  readonly as: Role;
  readonly surface: Surface;
  readonly covers: ReadonlyArray<string>;
}

const pairKey = (id: string, role: Role) => `${id}\t${role}`;

function claimCounts(claims: ReadonlyArray<Claim>) {
  const counts = new Map<string, number>();
  for (const claim of claims) {
    for (const id of new Set(claim.covers)) {
      if (!id.startsWith(claim.surface + ".")) continue;
      const key = pairKey(id, claim.as);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

export function authoredClaims(scenarios: ReadonlyArray<SimScenario>, webVariant?: WebVariant) {
  return scenarios.flatMap((scenario) =>
    (["web", "phone"] as const).flatMap((surface) =>
      scenario.open[surface] &&
      (surface !== "web" || webVariant !== "hosted" || fullOnlyReason(scenario) === undefined)
        ? [{ as: scenario.as, covers: scenario.covers, surface }]
        : [],
    ),
  );
}

export function coveragePairs(
  catalogue: ReadonlyArray<CatalogueEntry>,
  authored: ReadonlyArray<Claim>,
  captured: ReadonlyArray<Claim>,
) {
  const authoredCounts = claimCounts(authored);
  const capturedCounts = claimCounts(captured);
  return catalogue.flatMap((entry) =>
    [...new Set(entry.roles)].map((role) => {
      const key = pairKey(entry.id, role);
      return {
        entry,
        role,
        authored: authoredCounts.get(key) ?? 0,
        captures: capturedCounts.get(key) ?? 0,
      };
    }),
  );
}

export function coverageByRole(pairs: ReturnType<typeof coveragePairs>) {
  const groups = new Map<
    string,
    {
      area: string;
      state: string;
      role: Role;
      catalogue: number;
      authored: number;
      captured: number;
    }
  >();
  for (const { entry, role, authored, captures } of pairs) {
    const area = `${entry.surface}.${entry.id.split(".")[1] ?? "other"}`;
    const state = entry.state.split(":")[0]?.trim() || "unknown";
    const key = `${area}\t${state}\t${role}`;
    const group = groups.get(key) ?? { area, state, role, catalogue: 0, authored: 0, captured: 0 };
    group.catalogue++;
    group.authored += Number(authored > 0);
    group.captured += Number(captures > 0);
    groups.set(key, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
}
