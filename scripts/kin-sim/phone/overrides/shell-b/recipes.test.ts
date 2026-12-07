// @effect-diagnostics nodeBuiltinImport:off -- enumerates the authored native slice.
import * as NodeFSP from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import { capture, parsePhonePoses } from "../../../capture/run.ts";
import joinedName from "../../../scenarios/chat-shell/phone/chats/joined-name-banner.ts";
import type { SimScenario } from "../../../types.ts";
import { planPhone } from "../../plan.ts";
import { requireWitness } from "../../witness.ts";
import { shellBOverrides } from "../shell-b.ts";

const screens =
  "chats clear-updates company country-first country-picker credit-note dates day-field devices entry-edit goal-form group group-form".split(
    " ",
  );
const scenarios = new URL("../../../scenarios/chat-shell/phone/", import.meta.url);
describe("shell-b native recipes", () => {
  it("registers a recipe or explicit unavailability for every assigned state", async () => {
    const assigned = (
      await Promise.all(
        screens.map(async (screen) => {
          const dir = new URL(screen + "/", scenarios);
          return Promise.all(
            (await NodeFSP.readdir(dir))
              .filter((file) => file.endsWith(".ts"))
              .map(async (file) => {
                const loaded: { default: SimScenario } = await import(new URL(file, dir).href);
                return loaded.default;
              }),
          );
        }),
      )
    ).flat();
    expect(assigned).toHaveLength(146);
    const covers = new Set(assigned.flatMap((scenario) => scenario.covers));
    for (const id of Object.keys(shellBOverrides)) expect(covers.has(id), id).toBe(true);
    const withoutRecipe = assigned.flatMap((scenario) => {
      try {
        const plan = planPhone(scenario, "t3code-dev");
        expect(plan.link).toMatch(/^t3code-dev:\/\/kin/);
        expect(plan.witness).toBeDefined();
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("Cannot run:"))
          return [scenario.id];
      }
      return [];
    });
    expect(withoutRecipe).toEqual([]);
  });

  it("does not accept a mere row label for a disabled control or an off-dock companion", () => {
    const node = (label: string, y: number, enabled?: boolean) => ({
      ref: label,
      type: "Button",
      label,
      enabled,
      rect: { x: 20, y, width: 130, height: 24 },
    });
    const dock = {
      ref: "dock",
      type: "TabBar",
      rect: { x: 8, y: 790, width: 386, height: 80 },
    };
    const witness = {
      text: "Company chat",
      enabled: false,
      alongside: [{ text: "Teammates", aboveDock: true }],
      absentText: ["Retry"],
      aboveDock: true,
    } as const;
    const ready = node("Company chat", 340, true);
    const loading = node("Company chat", 340, false);
    const section = node("Teammates", 303);
    expect(() => requireWitness({ nodes: [ready, section, dock] }, witness)).toThrow("No visible");
    expect(() =>
      requireWitness({ nodes: [loading, node("Teammates", 798), dock] }, witness),
    ).toThrow("No visible phone witness");
    expect(() =>
      requireWitness({ nodes: [loading, section, node("Retry", 500), dock] }, witness),
    ).toThrow("Unexpected phone control");
    expect(() => requireWitness({ nodes: [loading, section, dock] }, witness)).not.toThrow();
  });

  it("uses the invite-based fixture role for the join banner", () => {
    const plan = planPhone(joinedName, "t3code-dev");
    expect(plan.freshJoin).toBe(true);
    expect(plan.scenario.as).toBe("co-owner");
    expect(plan.witness).toMatchObject({ text: "Joined as Meera Iyer" });
    expect(planPhone({ ...joinedName, as: "owner" }, "t3code-dev").scenario.as).toBe("co-owner");
  });

  it("rejects unsupported camera matrices before it starts a capture", async () => {
    await expect(capture({ surface: "web", poses: new Set(["light-normal"]) })).rejects.toThrow(
      "--poses requires --surface phone",
    );
    expect(() => parsePhonePoses("light-small")).toThrow("Unknown phone pose");
  });
});
