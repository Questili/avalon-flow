import { deviceRefusalRule, serverFailureRule } from "../../faults/scenario-rules.ts";
import { messageExamples } from "../../faults/messages.ts";
import type { KinChatError } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";

type Step = NonNullable<SimScenario["steps"]>[number];

export function failed(method: string, tag = "KinChatError"): SimRule {
  if (tag === "EnvironmentAuthorizationError") return deviceRefusalRule(method);
  const examples = messageExamples(method);
  const error =
    examples.find((entry) => entry.tag === tag && entry.reason === "unavailable") ??
    examples.find((entry) => entry.tag === tag && entry.reason === "disabled");
  if (!error?.reason || (error.reason !== "unavailable" && error.reason !== "disabled"))
    throw new Error(`No evidenced fallback for ${method}`);
  return serverFailureRule(method, error.reason, error.message);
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
  readonly releaseLanding?: true;
  readonly webStateProof?: SimScenario["webStateProof"];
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
  const landingText = input.releaseLanding ? input.text : undefined;
  return {
    id: `settings.${input.name}`,
    ...(input.webStateProof ? { webStateProof: input.webStateProof } : {}),
    webProof: {
      before: [{ do: "check", anchor: { target: "role:dialog:Settings" } }],
      witness: [witness],
      ...(landingText === undefined
        ? {}
        : {
            check: async (page) => {
              // The first pointer event removes the one-shot Settings search address.
              await page.getByText(landingText, { exact: true }).click();
              await page.waitForURL((url) => !url.searchParams.has("at"));
            },
          }),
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
