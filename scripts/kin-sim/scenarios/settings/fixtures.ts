import type { KinChatError } from "@t3tools/contracts";
import { faultMatrix } from "../../faults/index.ts";
import type { SimRule, SimScenario } from "../../types.ts";

type Step = NonNullable<SimScenario["steps"]>[number];

const faults = faultMatrix();

export function failed(method: string, tag = "KinChatError"): SimRule {
  const id = `fault.${method}.${tag}`;
  const rule = faults[method]?.find((entry) => entry.id === id);
  if (rule?.action.kind !== "fail") throw new Error(`No declared fault ${id}`);
  return { id, match: rule.match, action: rule.action };
}

export function slow(method: string): SimRule {
  return { id: `slow.${method}`, match: { method }, action: { kind: "delay", ms: 45_000 } };
}

export function held(method: string): SimRule {
  return { id: `hold.${method}`, match: { method }, action: { kind: "hang" } };
}

export function answer(method: string, value: unknown): SimRule {
  return { id: `fixture.${method}`, match: { method }, action: { kind: "replace", value } };
}

export function tap(target: string): Step {
  return { do: "tap", target };
}

export function type(target: string, value: string): Step {
  return { do: "type", target, value };
}

export function scroll(target: string): Step {
  return { do: "scroll", target };
}

export function skeleton(section: string) {
  return scroll(`css=section[aria-label=${JSON.stringify(section)}] [role=status][aria-busy=true]`);
}

type Input = {
  readonly name: string;
  readonly title: string;
  readonly page: string;
  readonly phone?: string;
  readonly covers: ReadonlyArray<string>;
  readonly as?: SimScenario["as"];
  readonly rules?: SimScenario["rules"];
  readonly steps?: SimScenario["steps"];
  readonly text?: string;
  readonly setup?: SimScenario["setup"];
};

export function settings(input: Input): SimScenario {
  const scrollAnchor = input.steps?.findLast((step) => step.do === "scroll")?.target;
  const actionAnchor = input.steps?.findLast((step) => step.do === "tap")?.target;
  const witness =
    input.text !== undefined
      ? { target: `text:${input.text}`, scroll: true }
      : scrollAnchor
        ? { target: scrollAnchor, scroll: true }
        : actionAnchor
          ? { target: actionAnchor }
          : { target: 'css=[role=dialog][aria-label="Settings"]' };
  return {
    id: `settings.${input.name}`,
    webProof: {
      before: [{ do: "check", anchor: { target: "role:dialog:Settings" } }],
      witness: [witness],
    },
    title: input.title,
    as: input.as ?? "owner",
    covers: input.covers,
    open: {
      web: `/kin?settings=${input.page}`,
      ...(input.phone === undefined ? {} : { phone: input.phone }),
    },
    ...(input.setup === undefined ? {} : { setup: input.setup }),
    ...(input.rules === undefined ? {} : { rules: input.rules }),
    ...(input.steps === undefined ? {} : { steps: input.steps }),
    settle: input.text === undefined ? "idle" : { text: input.text },
  };
}

export function chatFailure(
  method: string,
  reason: KinChatError["reason"],
  message: string,
): SimRule {
  return {
    id: `fault.${method}.${reason}`,
    match: { method },
    action: { kind: "fail", error: { _tag: "KinChatError", reason, message } },
  };
}
