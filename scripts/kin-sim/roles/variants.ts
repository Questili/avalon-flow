import { readAliases, readCatalogue, resolveCover } from "../catalogue/index.ts";
import type { ScenarioModule } from "../core/scenarios.ts";
import type {
  CatalogueEntry,
  Role,
  SimHandle,
  SimRule,
  SimScenario,
  Surface,
  WebAction,
} from "../types.ts";
import { reverseScenarios } from "./reverse.ts";
import { assertPersona, personas } from "./seed.ts";
import { actionOf, stateWitness } from "./witness.ts";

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

const authority = new Set(["kin.access.me", "kin.orgs.list"]);
const viewerReads = new Set([
  ...authority,
  "kin.chat.history",
  "kin.chat.members",
  "kin.chat.subscribe",
  "kin.chats.subscribe",
  "kin.chats.createDirect",
  "kin.connections.mine",
  "kin.docs.get",
  "kin.docs.list",
  "kin.files.list",
  "kin.leads.list",
  "kin.lead.page",
  "kin.money.subscribe",
  "kin.open.subscribe",
  "kin.scheduled.list",
  "kin.scheduled.get",
  "kin.work.get",
  "kin.work.list",
  "kin.work.parties",
  "kin.work.party",
  "kin.work.project",
  "kin.work.projects",
]);

function forViewer(rule: SimRule, actor: string): SimRule {
  if (rule.match.method.includes("*") && ["replace", "synth", "tape"].includes(rule.action.kind))
    throw new Error(`Unbounded replacement could fabricate access: ${rule.id}`);
  if (authority.has(rule.match.method) && ["replace", "synth", "tape"].includes(rule.action.kind))
    throw new Error(`Role scenarios cannot fabricate the viewer's identity or access: ${rule.id}`);
  return { ...rule, match: { ...rule.match, person: actor } };
}

const isActor = (name: string, role: Role, aliases: ReadonlyArray<string> = []) =>
  name === role || name === personas[role] || aliases.includes(name);

function roleHandle(
  sim: SimHandle,
  from: Role,
  role: DerivedRole,
  actorAliases: ReadonlyArray<string>,
  publishedVisual: boolean,
): SimHandle {
  const scope = (rules: ReadonlyArray<SimRule>) =>
    rules.map((rule) =>
      rule.match.person === undefined ||
      isActor(rule.match.person, from, actorAliases) ||
      isActor(rule.match.person, role)
        ? forViewer(rule, personas[role])
        : rule,
    );
  return {
    ...sim,
    setRules: (rules) => sim.setRules(scope(rules)),
    addRule: (rule) => sim.addRule(scope([rule])[0]!),
    agentSay: (turn) =>
      sim.agentSay(
        publishedVisual && isActor(turn.person, from, actorAliases)
          ? { ...turn, person: role }
          : turn,
      ),
    rpc: (person, method, payload) =>
      sim.rpc(
        isActor(person, from, actorAliases) && viewerReads.has(method) ? role : person,
        method,
        payload,
      ),
  };
}

const canScope = (rule: SimRule) =>
  !(
    (authority.has(rule.match.method) || rule.match.method.includes("*")) &&
    ["replace", "synth", "tape"].includes(rule.action.kind)
  );

function actions(steps: ReadonlyArray<WebAction> | undefined) {
  const translated = steps?.map(actionOf) ?? [];
  if (translated.some((step) => step === undefined)) return;
  return translated.filter((step) => step !== undefined);
}

function routeFor(route: string) {
  if (/^(?:https?:\/\/|\/\/)/.test(route)) return;
  return route
    .replaceAll(":environmentId", "$environmentId")
    .replaceAll(":orgId", "$orgId")
    .replaceAll(":chiefChatId", "$chiefChat")
    .replaceAll(":financeChatId", "$financeChat");
}

async function prepareSetup(
  sim: SimHandle,
  scenario: SimScenario,
  role: DerivedRole,
  hook?: (sim: SimHandle) => Promise<void>,
) {
  const { seed } = await assertPersona(sim, role);
  const previous = seed.people[personas[scenario.as]];
  const aliases = previous ? [previous.personId, previous.displayName] : [];
  const handle = roleHandle(
    sim,
    scenario.as,
    role,
    aliases,
    scenario.id.startsWith("chat-messages.visual-"),
  );
  if (hook) return hook(handle);
  const prep = await scenario.setup?.(handle);
  const route = prep?.webRoute ?? routeFor(scenario.open.web ?? "");
  if (!route) return prep;
  // A route returned by a helper may point to the author's seeded agent chat,
  // which is private even to another owner. Resolve the viewer's actual chat.
  for (const alias of ["chief", "finance"] as const) {
    const id = seed.agents[alias]?.ownerChatId;
    if (
      route === `$${alias}Chat` ||
      route.endsWith(`/$${alias}Chat`) ||
      (id && (route === id || route.endsWith(`/${id}`)))
    )
      return { ...prep, webRoute: `chat:${alias}` };
  }
  return prep;
}

type Recipe = { readonly scenario: SimScenario } | { readonly reason: string };

function webRecipe(
  scenario: SimScenario,
  role: DerivedRole,
  claims: ReadonlyArray<CatalogueEntry>,
  id: string,
): Recipe {
  const route = scenario.open.web && routeFor(scenario.open.web);
  if (!route || scenario.webProof?.public || scenario.tape)
    return { reason: "no authenticated web recipe for this viewer" };
  if (
    role !== "co-owner" &&
    (scenario.id === "chat-shell.chat-router" ||
      scenario.id === "chat-shell.list-many" ||
      scenario.id.startsWith("other.agent-page.") ||
      scenario.id === "docs-files.doc-actions-section")
  ) {
    return { reason: "owner-only fixture or action requires a different role recipe" };
  }
  const proof = scenario.webProof;
  const roleRules = (rules: ReadonlyArray<SimRule> | undefined) =>
    rules?.map((rule) => forViewer(rule, personas[role]));
  const authoredRules = [...(scenario.rules ?? []), ...(proof?.setupAfter?.rules ?? [])];
  if (
    authoredRules.some(
      (rule) =>
        !canScope(rule) ||
        (rule.match.person !== undefined &&
          !isActor(rule.match.person, scenario.as) &&
          !isActor(rule.match.person, role)),
    )
  )
    return { reason: "rule uses another viewer or fabricates identity/access" };

  const before = actions(proof?.before);
  const roleMenu = scenario.id === "docs-files.doc-actions" && role !== "co-owner";
  const roleClientsEmpty = scenario.id === "work.clients.empty" && role !== "co-owner";
  const after = actions(
    roleClientsEmpty
      ? [...(proof?.after ?? []), { do: "tap", target: "Looked after by me" }]
      : proof?.after,
  );
  const main = actions(proof?.steps ?? scenario.steps);
  const narrow = actions(proof?.narrowSteps ?? proof?.steps ?? scenario.steps);
  if (!before || !after || !main || !narrow)
    return { reason: "web recipe has an unsupported action" };
  const witnessFor = (steps: ReadonlyArray<WebAction>, isNarrow: boolean) => {
    if (roleMenu)
      return [
        {
          target: role === "lead" ? "role:menuitem:Change this" : "role:menuitem:Suggest a change",
        },
        { target: "role:menuitem:History" },
        { target: "role:menuitem:Export PDF", hidden: true },
      ];
    if (roleClientsEmpty) return [{ target: "text:No clients you can see" }];
    return stateWitness(scenario, claims, [...before, ...steps, ...after], isNarrow);
  };
  const witness = witnessFor(main, false);
  const narrowWitness = witnessFor(narrow, true);
  if (!witness || !narrowWitness) return { reason: "no state-specific witness for both widths" };
  // Avoid letting one visual marker become the proof of multiple unrelated IDs.
  const distinct = [
    ...new Map(claims.map((entry) => [`${entry.source}:${entry.state}`, entry])).values(),
  ];
  const primary = distinct[0]!;
  const covered = claims.filter(
    ({ source, state }) => source === primary.source && state === primary.state,
  );
  const rules = roleRules(scenario.rules);
  const post = proof?.setupAfter;
  return {
    scenario: {
      id,
      title: `${scenario.title} (${role})`,
      as: role,
      open: { web: route },
      covers: covered.map(({ id: claim }) => claim),
      setup: (sim) => prepareSetup(sim, scenario, role),
      ...(rules === undefined ? {} : { rules }),
      ...(scenario.clock === undefined ? {} : { clock: scenario.clock }),
      ...(scenario.motion === undefined ? {} : { motion: scenario.motion }),
      settle: scenario.settle !== "idle" && "ms" in scenario.settle ? scenario.settle : "idle",
      webProof: {
        ...proof,
        witness,
        narrowWitness,
        before,
        after,
        steps: main,
        narrowSteps: narrow,
        exactPath: true,
        ...(authoredRules.length && proof?.expectedRules === undefined
          ? { expectedRules: [...new Set(authoredRules.map((rule) => rule.id))] }
          : {}),
        ...(post?.rules ? { setupAfter: { ...post, rules: roleRules(post.rules)! } } : {}),
        ...(proof?.afterPaint
          ? {
              afterPaint: async (sim) => {
                await prepareSetup(sim, scenario, role, proof.afterPaint);
              },
            }
          : {}),
        ...(proof?.afterSteps
          ? {
              afterSteps: async (sim) => {
                await prepareSetup(sim, scenario, role, proof.afterSteps);
              },
            }
          : {}),
      },
    },
  };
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
        if (surface !== "web") {
          record("needs a role-specific native witness");
          continue;
        }
        const result = webRecipe(scenario, role, claims, id);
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
    ...reverseScenarios().map((scenario) => ({ path: import.meta.filename, scenario })),
  ];
  const ids = new Set(modules.map(({ scenario }) => scenario.id));
  for (const { scenario } of variants) {
    if (ids.has(scenario.id)) throw new Error(`Duplicate role scenario ID ${scenario.id}`);
    ids.add(scenario.id);
  }
  return [...modules, ...variants];
}
