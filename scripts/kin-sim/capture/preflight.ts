import { listScenarios } from "../core/scenarios.ts";
import type { SimScenario, WebAction, WebAnchor } from "../types.ts";

export function webWitnesses(scenario: SimScenario, width: number): ReadonlyArray<WebAnchor> {
  const { webProof, settle } = scenario;
  return (
    (width === 390 ? webProof?.narrowWitness : undefined) ??
    webProof?.witness ??
    (settle !== "idle" && "text" in settle ? [{ target: settle.text, scroll: true }] : [])
  );
}

export function webSteps(scenario: SimScenario, width: number): ReadonlyArray<WebAction> {
  const proof = scenario.webProof;
  return [
    ...(proof?.before ?? []),
    ...((width === 390 ? proof?.narrowSteps : undefined) ?? proof?.steps ?? scenario.steps ?? []),
    ...(proof?.after ?? []),
  ];
}

export function resolveWebTarget(target: string) {
  const role = /^(?:role=([a-z]+):|([a-z]+)=)(.+)$/.exec(target);
  if (
    role &&
    (role[1] ||
      /^(button|checkbox|combobox|heading|link|menuitem|option|searchbox|status|switch|textbox)$/.test(
        role[2]!,
      ))
  )
    return `role:${role[1] ?? role[2]}:${role[3]}`;
  if (target.startsWith("partial=")) return `contains:${target.slice(8)}`;
  if (target.startsWith("key=")) return `browser:key:${target.slice(4)}`;
  if (target === "sim=offline") return "sim:offline";
  return target;
}

function supportedTarget(target: string, action: boolean): boolean {
  const name = resolveWebTarget(target);
  if (name.includes(" › ")) return name.split(" › ").every((part) => supportedTarget(part, action));
  if (name === "narrow section picker") return false;
  if (
    /^(?:role=\w+(?:\[.+\])?|label=.+|css[:=].+|role:[a-z]+(?::.*)?|(?:text|contains|prefix|option|link|button|busy):.*)$/.test(
      name,
    )
  )
    return true;
  if (
    action &&
    /^(?:browser:(?:key:.+|fast-forward)|sim:(?:offline|resume)|(?:rule|frame|image|broken-image):.+)$/.test(
      name,
    )
  )
    return true;
  return !/^[a-z][a-z-]*(?:=|:(?=\S))/.test(name);
}

export function webPreflight(scenario: SimScenario) {
  const issues = new Set<string>();
  for (const width of [1440, 390]) {
    const inspect = (target: string, kind: string, action: boolean) => {
      if (!supportedTarget(target, action)) issues.add(`${kind}: ${target}`);
    };
    const anchors = webWitnesses(scenario, width);
    if (!anchors.some((anchor) => !anchor.hidden)) issues.add(`${width}: no positive witness`);
    for (const { target, within } of anchors) {
      inspect(target, "witness", false);
      if (within) inspect(within, "witness region", false);
    }
    for (const step of webSteps(scenario, width)) {
      if (step.do === "check") inspect(step.anchor.target, "check", false);
      if ("target" in step && step.target) inspect(step.target, step.do, true);
      if (step.do === "type" && (!step.target || step.value === undefined))
        issues.add("type: missing target or value");
      if (step.do === "tap" && !step.target) issues.add("tap: missing target");
    }
  }
  return [...issues];
}

export async function preflightWeb() {
  const scenarios = (await listScenarios()).filter(({ scenario }) => scenario.open.web);
  const legacy =
    /^(?:role=|partial=|key=|sim=|status=|menuitem=|heading=|button=|combobox=|link=|option=|searchbox=|textbox=)/;
  const rows = scenarios.map(({ scenario, path }) => ({
    id: scenario.id,
    path,
    legacySteps: (scenario.steps ?? []).flatMap((step) =>
      step.target && legacy.test(step.target) ? [step.target] : [],
    ),
    legacySettle:
      typeof scenario.settle === "object" &&
      "text" in scenario.settle &&
      legacy.test(scenario.settle.text)
        ? scenario.settle.text
        : undefined,
    issues: webPreflight(scenario),
  }));
  const unsupported = rows.filter(({ issues }) => issues.length);
  return {
    scenarios: rows.length,
    usingLegacyStepSyntax: rows.filter(({ legacySteps }) => legacySteps.length).length,
    usingLegacySettleSyntax: rows.filter(({ legacySettle }) => legacySettle).length,
    unsupportedScenarios: unsupported.length,
    legacy: rows.filter(({ legacySteps, legacySettle }) => legacySteps.length || legacySettle),
    unsupported,
  };
}
