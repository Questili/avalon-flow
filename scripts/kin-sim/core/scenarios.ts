// @effect-diagnostics nodeBuiltinImport:off - discovers simulator fixture modules in this checkout.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Schema from "effect/Schema";
import { ROOT } from "../../kin-verify/instance.ts";
import { withRoleVariants } from "../roles/variants.ts";
import { scenarioTime } from "../time/settings.ts";
import type { SimHandle, SimScenario } from "../types.ts";
import { markForMotion, reviewScenarios } from "../review/scenarios.ts";
import { assertWireRule, decodeRules, Millis, Text } from "./rules.ts";

const defaultDir = NodePath.join(ROOT, "scripts", "kin-sim", "scenarios");
export interface ScenarioModule {
  readonly path: string;
  readonly scenario: SimScenario;
}

const setupSchema = Schema.declare(
  (value): value is NonNullable<SimScenario["setup"]> => typeof value === "function",
);
const contrastAnchor = Schema.Struct({
  target: Text,
  within: Schema.optionalKey(Text),
  hidden: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  scroll: Schema.optionalKey(Schema.Boolean),
});
const contrast = Schema.Union([
  Schema.Struct({ route: Text, setup: Schema.optionalKey(setupSchema), ready: contrastAnchor }),
  Schema.Struct({ route: Schema.optionalKey(Text), setup: setupSchema, ready: contrastAnchor }),
]);

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Text,
    title: Text,
    covers: Schema.Array(Text),
    as: Schema.Literals(["owner", "co-owner", "lead", "teammate"]),
    webStateProof: Schema.optionalKey(
      Schema.Struct({
        kind: Schema.Literal("ordinary-state"),
        contrast: Schema.optionalKey(contrast),
      }),
    ),
    rules: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    tape: Schema.optionalKey(Text),
    clock: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
    open: Schema.Struct({ web: Schema.optionalKey(Text), phone: Schema.optionalKey(Text) }),
    steps: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          do: Schema.Literals(["tap", "type", "wait", "scroll"]),
          target: Schema.optionalKey(Text),
          value: Schema.optionalKey(Schema.String),
          ms: Schema.optionalKey(Millis),
        }),
      ),
    ),
    settle: Schema.Union([
      Schema.Literal("idle"),
      Schema.Struct({ ms: Millis }),
      Schema.Struct({ text: Text }),
    ]),
    at: Schema.optionalKey(Text),
    timeZone: Schema.optionalKey(Text),
    locale: Schema.optionalKey(Text),
    motion: Schema.optionalKey(Schema.Boolean),
  }),
);

function decodeScenario(value: unknown): SimScenario {
  const { rules, ...scenario } = decode(value);
  scenarioTime(scenario);
  const { setup, webProof } = value as { readonly setup?: unknown; readonly webProof?: unknown };
  if (webProof !== undefined && (typeof webProof !== "object" || webProof === null))
    throw new Error("Scenario webProof must be an object");
  if (setup !== undefined && typeof setup !== "function")
    throw new Error("Scenario setup must be a function");
  if (scenario.open.web === undefined && scenario.open.phone === undefined) {
    throw new Error("Scenario needs an open.web or open.phone route");
  }
  if (scenario.tape !== undefined && NodePath.isAbsolute(scenario.tape)) {
    throw new Error("Scenario tape path must be relative to its module");
  }
  return {
    ...scenario,
    ...(webProof === undefined
      ? {}
      : { webProof: webProof as NonNullable<SimScenario["webProof"]> }),
    ...(rules === undefined ? {} : { rules: decodeRules(rules) }),
    ...(setup === undefined ? {} : { setup: setup as NonNullable<SimScenario["setup"]> }),
  };
}

export async function listScenarios(dir = defaultDir): Promise<ReadonlyArray<ScenarioModule>> {
  if (!NodeFS.existsSync(dir)) return [];
  const seen = new Set<string>();
  const modules: Array<ScenarioModule> = [];
  for (const file of NodeFS.globSync("**/*.ts", { cwd: dir }).sort()) {
    if (file.endsWith(".test.ts") || file.endsWith(".d.ts")) continue;
    const path = NodePath.resolve(dir, file);
    try {
      const module = (await import(NodeURL.pathToFileURL(path).href)) as {
        readonly default?: unknown;
      };
      if (module.default === undefined) continue;
      const items = Array.isArray(module.default) ? module.default : [module.default];
      for (const item of items) {
        const scenario = decodeScenario(item);
        if (seen.has(scenario.id)) throw new Error(`Duplicate scenario id ${scenario.id}`);
        seen.add(scenario.id);
        modules.push({ path, scenario });
      }
    } catch (cause) {
      throw new Error(
        `Could not load scenario ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
  }
  if (dir !== defaultDir)
    return modules.sort(({ scenario: a }, { scenario: b }) => a.id.localeCompare(b.id));
  // Role variants are derived before motion marks so a marked interaction is recorded once, not per role.
  const all = [...withRoleVariants(modules)];
  for (const scenario of reviewScenarios) {
    if (all.some((module) => module.scenario.id === scenario.id))
      throw new Error(`Duplicate scenario id ${scenario.id}`);
    all.push({
      scenario,
      path: NodeURL.fileURLToPath(new URL("../review/scenarios.ts", import.meta.url)),
    });
  }
  return all
    .map(({ path, scenario }) => ({ path, scenario: markForMotion(scenario) }))
    .sort(({ scenario: a }, { scenario: b }) => a.id.localeCompare(b.id));
}

export async function applyScenario(sim: SimHandle, { path, scenario }: ScenarioModule) {
  if ((await sim.state()).tape.recording)
    throw new Error("Stop tape recording before applying a scenario");
  if (scenario.rules !== undefined) for (const rule of scenario.rules) assertWireRule(rule);
  await sim.online();
  await sim.setRules([]);
  await sim.unloadTape();
  await sim.clock(1);
  await scenario.setup?.(sim);
  if (scenario.tape !== undefined)
    await sim.loadTape(NodePath.resolve(NodePath.dirname(path), scenario.tape));
  if (scenario.clock !== undefined) await sim.clock(scenario.clock);
  if (scenario.rules !== undefined) await sim.setRules(scenario.rules);
  return publicScenario(scenario);
}

export function publicScenario({
  setup: _setup,
  webProof: _webProof,
  webStateProof: _webStateProof,
  ...scenario
}: SimScenario) {
  return scenario;
}
