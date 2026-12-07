import type { SimRule, SimScenario } from "../../../types.ts";

const isBacklog = (value: unknown): boolean =>
  typeof value === "object" && value !== null && "_tag" in value && value._tag === "backlog";

export const resetChatBacklog = (rule: SimRule): SimRule => {
  const { action, match } = rule;
  if (
    match.method !== "kin.chat.subscribe" ||
    action.kind !== "replace" ||
    !isBacklog(action.value)
  )
    return rule;
  return {
    ...rule,
    action: {
      ...action,
      value: [
        { _tag: "reset", lastSeq: 0, lastChangeSeq: 0, clearedSeq: 0, cleared: true },
        action.value,
      ],
    },
  };
};

export function freshChatSetup(scenario: SimScenario): SimScenario["setup"] {
  if (scenario.setup === undefined) return undefined;
  const setup = scenario.setup;
  return (sim) =>
    setup({
      ...sim,
      setRules: (rules) => sim.setRules(rules.map(resetChatBacklog)),
    });
}
