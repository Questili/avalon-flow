import { describe, expect, it } from "vite-plus/test";
import type { SimHandle, SimScenario, WebAction, WebWitnessReceipt } from "../types.ts";
import { preflightWeb } from "./web.ts";
import { observeSetup, webProofKind, webReceiptStatus } from "./web-proof.ts";

const menu = [{ do: "tap", target: "button:New deal" }] satisfies ReadonlyArray<WebAction>;
const fixture = {
  id: "test",
  title: "Proof fixture",
  covers: [],
  as: "owner",
  open: { web: "tasks" },
  settle: { text: "Witness" },
} satisfies SimScenario;
const branded = { unbranded: "rejected" } as const;

describe("web proof kinds", () => {
  it("uses before-steps only for unshaped interactions, not observation steps", () => {
    expect(webProofKind(fixture, menu)).toBe("interaction-only");
    expect(webProofKind({ ...fixture, rules: [] }, menu)).toBe("interaction-only");
    expect(webProofKind(fixture, [])).toBe("ordinary-state");
    expect(
      webProofKind(fixture, [
        { do: "wait", target: "Witness" },
        { do: "scroll", target: "Witness" },
        { do: "check", anchor: { target: "Witness" } },
      ]),
    ).toBe("ordinary-state");
  });

  it.each([
    { rules: [{ id: "hang", match: { method: "rpc" }, action: { kind: "hang" } }] },
    { tape: "fixture.jsonl" },
    { clock: 1 },
    { at: "2026-12-06T00:00:00Z" },
    { steps: [{ do: "wait", target: "browser:fast-forward", ms: 100 }] },
    { steps: [{ do: "wait", target: "sim:offline", ms: 100 }] },
    { webProof: { afterPaint: async () => {} } },
    { webProof: { beforeNavigation: () => {} } },
  ] satisfies ReadonlyArray<Partial<SimScenario>>)(
    "does not treat a shaped recipe as interaction-only: %j",
    (options) => expect(webProofKind({ ...fixture, ...options }, menu)).toBe("differential"),
  );

  it("observes shaping declared in a setup, including temporary controls", async () => {
    const sim = {
      rpc: async () => ({}),
      setRules: async () => {},
      control: "http://localhost/fixture",
    } as unknown as SimHandle;
    const live = observeSetup(sim);
    await live.sim.rpc("owner", "kin.work.get", {});
    expect(webProofKind(fixture, menu, live.shaped())).toBe("interaction-only");
    await live.sim.setRules([]);
    expect(webProofKind(fixture, menu, live.shaped())).toBe("differential");
    const panel = observeSetup(sim);
    expect(panel.sim.control).toBe(sim.control);
    expect(panel.shaped()).toBe(true);
  });

  it("rejects a contrast that would let a shaped scenario bypass its existing controls", () => {
    const ordinary = {
      ...fixture,
      webStateProof: {
        kind: "ordinary-state",
        contrast: { route: "tasks?filter=complete", ready: { target: "Closed tasks" } },
      },
    } as const;
    expect(preflightWeb(ordinary, 390).route).toBe("tasks");
    expect(() => preflightWeb({ ...ordinary, clock: 2 }, 390)).toThrow(
      "An ordinary contrast cannot replace controls for a shaped scenario",
    );
  });
});

describe("web witness receipts", () => {
  it("retains the legacy and differential gates", () => {
    const differential = { ...branded, kind: "differential", base: "rejected" } as const;
    expect(webReceiptStatus(undefined)).toBeUndefined();
    expect(webReceiptStatus({ ...branded, base: "rejected" })).toBe("accepted");
    expect(webReceiptStatus(differential)).toBeUndefined();
    expect(webReceiptStatus({ ...differential, rulesOff: "rejected" })).toBe("accepted");
    expect(webReceiptStatus({ ...differential, rulesOff: "same-as-base" })).toBe("accepted");
    expect(webReceiptStatus({ ...differential, rulesOff: "inconclusive" })).toBeUndefined();
    expect(
      webReceiptStatus({ ...differential, rulesOff: "rejected", base: "accepted" }),
    ).toBeUndefined();
  });

  it("requires an actual before-steps rejection and a reason to skip rules-off", () => {
    const interaction = {
      ...branded,
      kind: "interaction-only",
      rulesOff: "not-applicable",
    } as const;
    expect(webReceiptStatus({ ...interaction, beforeSteps: "rejected" })).toBeUndefined();
    const withReason = { ...interaction, rulesOffReason: "No shaping" };
    expect(webReceiptStatus({ ...withReason, beforeSteps: "rejected" })).toBe("accepted");
    expect(webReceiptStatus({ ...withReason, beforeSteps: "accepted" })).toBeUndefined();
    expect(webReceiptStatus({ ...withReason, beforeSteps: "inconclusive" })).toBeUndefined();
  });

  it.each([
    [{ contrast: "not-applicable", contrastReason: "No contrast declared" }, "shown"],
    [{ contrast: "accepted", nonSpecific: true }, "shown"],
    [{ contrast: "accepted" }, undefined],
    [{ contrast: "rejected" }, "accepted"],
    [{ contrast: "inconclusive" }, undefined],
    [{}, undefined],
  ] satisfies ReadonlyArray<readonly [WebWitnessReceipt, string | undefined]>)(
    "ordinary-state receipt %j => %s",
    (verdict, expected) =>
      expect(webReceiptStatus({ ...branded, kind: "ordinary-state", ...verdict })).toBe(expected),
  );
});
