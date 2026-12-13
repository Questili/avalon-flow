// oxlint-disable effecttsgo/global-console -- simulator fixture lint CLI.
import { listScenarios, type ScenarioModule } from "../core/scenarios.ts";
import { methods } from "../core/methods.ts";
import { assertWireRule } from "../core/rules.ts";
import { lintRuleMessage } from "./messages.ts";

export function checkScenarioFaults(scenarios: ReadonlyArray<ScenarioModule>) {
  const failures: string[] = [];
  const names = methods.map(({ method }) => method);
  let count = 0;
  for (const { scenario } of scenarios) {
    for (const rule of [
      ...(scenario.rules ?? []),
      ...(scenario.webProof?.setupAfter?.rules ?? []),
    ]) {
      if (rule.action.kind !== "fail" && rule.action.kind !== "replace") continue;
      count++;
      try {
        assertWireRule(rule);
        lintRuleMessage(rule, names);
      } catch (error) {
        failures.push(`${scenario.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { count, failures };
}

export async function lintScenarios(only?: string) {
  const scenarios = (await listScenarios()).filter(
    ({ scenario }) => only === undefined || scenario.id === only,
  );
  if (scenarios.length === 0) throw new Error(`No scenario ${only}`);
  const { count, failures } = checkScenarioFaults(scenarios);
  if (failures.length > 0) {
    for (const failure of failures) console.error(failure);
    throw new Error(
      `${failures.length} of ${count} fail/replace rules need server-copy or schema evidence`,
    );
  }
  console.log(`Checked ${count} fail/replace rules in ${scenarios.length} scenarios`);
}
