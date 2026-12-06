import type { CatalogueEntry, Role, SimScenario, Surface } from "../types.ts";
import { planPhone } from "../phone/plan.ts";
import type { CaptureEntry } from "./manifest.ts";
import { fullOnlyReason, type WebVariant } from "./web-variant.ts";

interface Claim extends Pick<CaptureEntry, "witnessKind" | "expectedRules" | "ruleHits"> {
  readonly as: Role;
  readonly surface: Surface;
  readonly covers: ReadonlyArray<string>;
  readonly publicWeb?: boolean;
}

const pairKey = (id: string, role: Role) => `${id}\t${role}`;

const emptyCounts = () => ({ poses: 0, stateSpecific: 0, settleText: 0, requiredRuleHits: 0 });

function claimCounts(claims: ReadonlyArray<Claim>) {
  const counts = new Map<string, ReturnType<typeof emptyCounts>>();
  for (const claim of claims) {
    if (claim.publicWeb) continue;
    const requiredRules = claim.expectedRules ?? [];
    const hit =
      requiredRules.length > 0 && requiredRules.every((rule) => (claim.ruleHits?.[rule] ?? 0) > 0);
    for (const id of new Set(claim.covers)) {
      if (!id.startsWith(claim.surface + ".")) continue;
      const key = pairKey(id, claim.as);
      const row = counts.get(key) ?? emptyCounts();
      row.poses++;
      row.stateSpecific += Number(claim.witnessKind === "state-specific");
      row.settleText += Number(claim.witnessKind === "settle-text");
      row.requiredRuleHits += Number(hit);
      counts.set(key, row);
    }
  }
  return counts;
}

export function authoredClaims(scenarios: ReadonlyArray<SimScenario>, webVariant?: WebVariant) {
  const result: Claim[] = [];
  for (const scenario of scenarios) {
    if (scenario.open.web && (webVariant !== "hosted" || fullOnlyReason(scenario) === undefined))
      result.push({
        as: scenario.as,
        covers: scenario.covers,
        surface: "web",
        ...(scenario.webProof?.public ? { publicWeb: true } : {}),
      });
    if (scenario.open.phone) {
      try {
        const scheme =
          /^([a-z][a-z0-9+.-]*):\/\//i.exec(scenario.open.phone)?.[1] ?? "avalonflow-dev";
        const plan = planPhone(scenario, scheme);
        result.push({ as: plan.scenario.as, covers: scenario.covers, surface: "phone" });
      } catch {
        // Recipes whose route or witness cannot run do not contribute authored coverage.
      }
    }
  }
  return result;
}

export function completePoseClaims(entries: ReadonlyArray<CaptureEntry>) {
  const groups = new Map<string, Map<string, CaptureEntry>>();
  for (const entry of entries) {
    if (entry.note || entry.kitSummary.pending || !entry.commit) continue;
    if (entry.surface === "web") {
      if (
        entry.publicWeb ||
        entry.baseline !== "absent" ||
        !entry.witness?.length ||
        !entry.witnessKind ||
        !entry.expectedRules?.every((rule) => (entry.ruleHits?.[rule] ?? 0) > 0)
      )
        continue;
    } else if (entry.surface !== "phone" || !entry.nativeWitness) continue;
    const key = JSON.stringify([
      entry.surface,
      entry.scenario,
      entry.as,
      entry.commit,
      entry.webVariant,
      entry.webBrand,
    ]);
    const group = groups.get(key) ?? new Map();
    group.set(`${entry.theme}-${entry.size}`, entry);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((group) => {
    const pose = group.values().next().value;
    if (!pose) return [];
    const sizes = pose.surface === "web" ? [1440, 390] : ["normal", "largest"];
    if (!sizes.every((size) => group.has(`light-${size}`) && group.has(`dark-${size}`))) return [];
    const proven = (item: CaptureEntry) =>
      item.surface === "web" ? (item.proofCovers ?? []) : item.covers;
    const covers = proven(pose).filter((id) =>
      [...group.values()].every((item) => proven(item).includes(id)),
    );
    return [{ surface: pose.surface, as: pose.as, covers }];
  });
}

export function coveragePairs(
  catalogue: ReadonlyArray<CatalogueEntry>,
  authored: ReadonlyArray<Claim>,
  captured: ReadonlyArray<Claim>,
  completed: ReadonlyArray<Claim> = [],
) {
  const authoredCounts = claimCounts(authored);
  const capturedCounts = claimCounts(captured);
  const completedCounts = claimCounts(completed);
  return catalogue.flatMap((entry) =>
    [...new Set(entry.roles)].map((role) => {
      const key = pairKey(entry.id, role);
      const { poses, ...evidence } = capturedCounts.get(key) ?? emptyCounts();
      return {
        entry,
        role,
        authored: authoredCounts.get(key)?.poses ?? 0,
        captures: poses,
        complete: completedCounts.get(key)?.poses ?? 0,
        ...evidence,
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
      complete: number;
    }
  >();
  for (const { entry, role, authored, captures, complete } of pairs) {
    const area = `${entry.surface}.${entry.id.split(".")[1] ?? "other"}`;
    const state = entry.state.split(":")[0]?.trim() || "unknown";
    const key = `${area}\t${state}\t${role}`;
    const group = groups.get(key) ?? {
      area,
      state,
      role,
      catalogue: 0,
      authored: 0,
      captured: 0,
      complete: 0,
    };
    group.catalogue++;
    group.authored += Number(authored > 0);
    group.captured += Number(captures > 0);
    group.complete += Number(complete > 0);
    groups.set(key, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
}
