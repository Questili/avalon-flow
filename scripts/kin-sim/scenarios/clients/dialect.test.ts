import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import { methods } from "../../core/methods.ts";
import { assertWireRule } from "../../core/rules.ts";
import { lintRuleMessage } from "../../faults/messages.ts";
import { planPhone } from "../../phone/plan.ts";
import type { SimScenario } from "../../types.ts";

const areas = ["clients", "dev-host", "docs-files", "scheduled"];
const webOnly =
  /^(?:role=|(?:searchbox|partial|button|status|key|sim)=|dialog-button:|narrow section picker$)|\[disabled=true\]$/;
const names = methods.map(({ method }) => method);

describe("shared simulator dialect", () => {
  it("uses runner targets and a positive witness on every kept web recipe in these areas", async () => {
    for (const area of areas) {
      for (const { scenario: s } of await listScenarios(
        NodeURL.fileURLToPath(new URL(`../${area}`, import.meta.url)),
      )) {
        if (s.open.web === undefined) continue;
        const p = s.webProof;
        const cue = typeof s.settle === "object" && "text" in s.settle ? s.settle.text : undefined;
        expect(
          (p?.witness ?? (cue ? [{ target: cue, hidden: false }] : [])).some((a) => !a.hidden),
          s.id,
        ).toBe(true);
        const targets = [
          ...[p?.witness, p?.narrowWitness].flatMap((items) => items?.map((a) => a.target) ?? []),
          ...[p?.before, p?.steps, p?.narrowSteps, p?.after, s.steps].flatMap(
            (items) =>
              items?.flatMap((step) =>
                step.do === "check" ? [step.anchor.target] : "target" in step ? [step.target] : [],
              ) ?? [],
          ),
          cue,
        ];
        for (const target of targets)
          if (target !== undefined) expect(target, s.id).not.toMatch(webOnly);
      }
    }
  });

  it("retains the strict wire and message lint; invented host copy fails", async () => {
    for (const area of areas) {
      for (const { scenario: s } of await listScenarios(
        NodeURL.fileURLToPath(new URL(`../${area}`, import.meta.url)),
      )) {
        for (const rule of [...(s.rules ?? []), ...(s.webProof?.setupAfter?.rules ?? [])]) {
          expect(() => {
            assertWireRule(rule);
            lintRuleMessage(rule, names);
          }, s.id).not.toThrow();
        }
      }
    }
    expect(() =>
      lintRuleMessage(
        {
          id: "old-host-busy",
          match: { method: "kin.host.statusList" },
          action: {
            kind: "fail",
            error: {
              _tag: "KinChatError",
              reason: "unavailable",
              message: "The computer is busy.",
            },
          },
        },
        names,
      ),
    ).toThrow(/no matching server message/);
  });
});

describe("phone plan preflight", () => {
  const phone: SimScenario = {
    id: "phone-native",
    title: "Native recipe",
    as: "owner",
    covers: [],
    open: { phone: "kin/test/team/scheduled" },
    steps: [{ do: "tap", target: 'role=textfield label="Reason"' }],
    settle: { text: "Scheduled" },
  };
  it.each([
    "css=button",
    'role=button[name="Open"]',
    "role:button:Open",
    "button[data-slot]",
    "main > button",
    "role=button:Open",
    "text:Open",
  ])("refuses %s before the device", (target) => {
    expect(() => planPhone({ ...phone, steps: [{ do: "tap", target }] }, "avalonflow")).toThrow(
      /phone step 1 uses web-only selector/,
    );
  });
  it("does not mistake a web-only interaction for a direct native deep link", () => {
    const { steps: _native, ...webOnly } = phone;
    expect(() =>
      planPhone(
        {
          ...webOnly,
          open: { ...phone.open, web: "scheduled" },
          webProof: { steps: [{ do: "tap", target: "button:Pause" }] },
        },
        "avalonflow",
      ),
    ).toThrow(/interaction only has web steps/);
  });

  it("refuses web selectors in the settle witness but leaves native labels alone", () => {
    expect(() =>
      planPhone({ ...phone, settle: { text: "css:[data-slot=skeleton]" } }, "avalonflow"),
    ).toThrow(/phone settle uses web-only selector/);
    expect(planPhone(phone, "avalonflow").steps).toEqual(phone.steps);
  });
});
