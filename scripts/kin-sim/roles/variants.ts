import { readAliases, readCatalogue, resolveCover } from "../catalogue/index.ts";
import type { ScenarioModule } from "../core/scenarios.ts";
import { planPhone } from "../phone/plan.ts";
import type { CatalogueEntry, SimScenario, Surface, WebAction } from "../types.ts";
import { nativeRoleScenarios, reverseScenarios } from "./reverse.ts";
import { assertPersona } from "./seed.ts";
import { actionOf, generic, stateWitness } from "./witness.ts";

export const derivedRoles = ["co-owner", "lead", "teammate"] as const;
type DerivedRole = (typeof derivedRoles)[number];
type Pending = {
  readonly id: string;
  readonly base: string;
  readonly as: DerivedRole;
  readonly surface: Surface;
  readonly covers: ReadonlyArray<string>;
  readonly reason: string;
};

const liveSetup =
  (role: DerivedRole) => async (sim: Parameters<NonNullable<SimScenario["setup"]>>[0]) => {
    await assertPersona(sim, role);
  };

type Recipe = { readonly scenario: SimScenario } | { readonly reason: string };

function liveOnly(scenario: SimScenario, claims: readonly CatalogueEntry[]): string | undefined {
  const proof = scenario.webProof;
  if (
    scenario.rules?.length ||
    scenario.tape ||
    scenario.setup ||
    proof?.setupAfter ||
    proof?.afterPaint ||
    proof?.afterSteps ||
    proof?.preparePage ||
    proof?.file ||
    proof?.check
  )
    return "owner fixture, rule, or callback needs a separate live role witness";
  if (claims.some((entry) => /^(?:role|refused)(?::|$)/.test(entry.state)))
    return "role-sensitive state needs a live capability contrast";
}

function webRecipe(
  scenario: SimScenario,
  role: DerivedRole,
  claims: ReadonlyArray<CatalogueEntry>,
  id: string,
): Recipe {
  const route = scenario.open.web
    ?.replaceAll(":environmentId", "$environmentId")
    .replaceAll(":orgId", "$orgId");
  if (
    !route ||
    /^(?:https?:\/\/|\/\/)/.test(route) ||
    scenario.webProof?.public ||
    /(?:chiefChat|financeChat|ownerPerson)/.test(route)
  )
    return { reason: "no viewer-owned, authenticated web route" };
  const blocked = liveOnly(scenario, claims);
  if (blocked) return { reason: blocked };
  const proof = scenario.webProof;
  const actions = (steps: readonly WebAction[] | undefined) =>
    (steps ?? []).map(actionOf).filter((action) => action !== undefined);
  const before = actions(proof?.before);
  const after = actions(proof?.after);
  const main = actions(proof?.steps ?? scenario.steps);
  const narrow = actions(proof?.narrowSteps ?? proof?.steps ?? scenario.steps);
  const original = [
    ...(proof?.before ?? []),
    ...(proof?.after ?? []),
    ...(proof?.steps ?? scenario.steps ?? []),
    ...(proof?.narrowSteps ?? []),
  ];
  if (
    original.some(
      (step) =>
        actionOf(step) === undefined ||
        !["wait", "scroll", "check"].includes(step.do) ||
        ("target" in step && /^(?:sim|browser):/.test(step.target ?? "")),
    )
  )
    return { reason: "viewer interaction must be authored against live role permissions" };
  const primary = claims[0]!;
  const covered = claims.filter(
    ({ source, state }) => source === primary.source && state === primary.state,
  );
  const witness = stateWitness(scenario, covered, [...before, ...main, ...after]);
  const narrowWitness = stateWitness(scenario, covered, [...before, ...narrow, ...after], true);
  if (!witness || !narrowWitness) return { reason: "no state-specific witness for both widths" };
  return {
    scenario: {
      id,
      title: `${scenario.title} (${role})`,
      as: role,
      open: { web: route },
      covers: covered.map(({ id: claim }) => claim),
      setup: liveSetup(role),
      settle: "idle",
      webProof: {
        witness,
        narrowWitness,
        before,
        after,
        steps: main,
        narrowSteps: narrow,
        exactPath: true,
      },
    },
  };
}

function phoneRecipe(
  scenario: SimScenario,
  role: DerivedRole,
  claims: readonly CatalogueEntry[],
  id: string,
): Recipe {
  const route = scenario.open.phone;
  const blocked = liveOnly(scenario, claims);
  if (blocked) return { reason: blocked };
  if (
    !route ||
    /(?:chiefChat|financeChat|ownerPerson)/.test(route) ||
    scenario.steps?.length ||
    typeof scenario.settle !== "object" ||
    !("text" in scenario.settle) ||
    generic.test(scenario.settle.text) ||
    /^(?:role|css|status|button|label|partial)[=:]/.test(scenario.settle.text)
  )
    return { reason: "needs a role-specific native route and witness" };

  const candidate: SimScenario = {
    id: `${id}.phone`,
    title: `${scenario.title} (${role}, phone)`,
    as: role,
    open: { phone: route },
    covers: [claims[0]!.id],
    setup: liveSetup(role),
    settle: scenario.settle,
  };
  try {
    const plan = planPhone(candidate, "kin");
    if (
      /(?:chiefChat|financeChat|ownerPerson)/.test(plan.link) ||
      plan.scenario.as !== role ||
      plan.scenario.setup !== candidate.setup ||
      plan.scenario.rules?.length ||
      plan.freshJoin ||
      plan.withoutPairing ||
      plan.resolveRoute ||
      plan.afterSteps ||
      plan.steps.length ||
      !("text" in plan.witness) ||
      generic.test(plan.witness.text) ||
      /^(?:role|css|status|button|label|partial)[=:]/.test(plan.witness.text)
    )
      return { reason: "native override changes the viewer, fixture, route or witness" };
  } catch {
    return { reason: "native planner rejected the role recipe" };
  }
  return { scenario: candidate };
}

export function roleMatrix(
  modules: ReadonlyArray<ScenarioModule>,
  catalogue: ReadonlyArray<CatalogueEntry>,
  aliases = readAliases(),
) {
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  const ids = new Set(byId.keys());
  const explicit = new Set(modules.map(({ scenario }) => scenario.id));
  const variants: ScenarioModule[] = [];
  const pending: Pending[] = [];
  for (const { scenario, path } of modules) {
    const resolvedIds = new Set(
      scenario.covers.flatMap((claim) => {
        const resolved = resolveCover(claim, ids, aliases);
        return resolved.status === "current" || resolved.status === "alias" ? [resolved.id] : [];
      }),
    );
    for (const role of derivedRoles) {
      if (scenario.as === role) continue;
      const id = `${scenario.id}.as-${role}`;
      if (explicit.has(id)) continue;
      for (const surface of ["web", "phone", "desktop"] as const) {
        const claims = [...resolvedIds].flatMap((id) => {
          const entry = byId.get(id);
          return entry?.surface === surface && entry.roles.includes(role) ? [entry] : [];
        });
        if (!claims.length) continue;
        const record = (reason: string, entries = claims) =>
          pending.push({
            id,
            base: scenario.id,
            as: role,
            surface,
            covers: entries.map((entry) => entry.id),
            reason,
          });
        if (surface === "desktop") {
          record("needs a role-specific desktop witness");
          continue;
        }
        const result =
          surface === "phone"
            ? phoneRecipe(scenario, role, claims, id)
            : webRecipe(scenario, role, claims, id);
        if ("reason" in result) record(result.reason);
        else {
          variants.push({ path, scenario: result.scenario });
          const covers = new Set(result.scenario.covers);
          const unwitnessed = claims.filter((claim) => !covers.has(claim.id));
          if (unwitnessed.length) record("other states need separate witnesses", unwitnessed);
        }
      }
    }
  }
  return { variants, pending };
}

export function withRoleVariants(modules: ReadonlyArray<ScenarioModule>) {
  const catalogue = readCatalogue();
  const variants = [
    ...roleMatrix(modules, catalogue).variants,
    ...[...reverseScenarios(), ...nativeRoleScenarios()].map((scenario) => ({
      path: import.meta.filename,
      scenario,
    })),
  ];
  const ids = new Set(modules.map(({ scenario }) => scenario.id));
  for (const { scenario } of variants) {
    if (ids.has(scenario.id)) throw new Error(`Duplicate role scenario ID ${scenario.id}`);
    ids.add(scenario.id);
  }
  return [...modules, ...variants];
}
