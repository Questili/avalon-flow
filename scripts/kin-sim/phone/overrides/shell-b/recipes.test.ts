// @effect-diagnostics nodeBuiltinImport:off -- enumerates the authored native slice.
import * as NodeFSP from "node:fs/promises";
import { describe, expect, it } from "vite-plus/test";
import { capture } from "../../../capture/run.ts";
import type { SimScenario } from "../../../types.ts";
import { planPhone } from "../../plan.ts";
import { requireWitness } from "../../witness.ts";
import { shellBOverrides } from "../shell-b.ts";

const screens =
  "chats clear-updates company country-first country-picker credit-note dates day-field devices entry-edit goal-form group group-form".split(
    " ",
  );
const scenarios = new URL("../../../scenarios/chat-shell/phone/", import.meta.url);
const blocked = new Set([
  "chat-shell.phone.chats.joined-name-banner",
  "chat-shell.phone.chats.row.waiting",
  "chat-shell.phone.entry-edit.gone-after-load",
  "chat-shell.phone.entry-edit.loading",
]);

describe("shell-b native recipes", () => {
  it("registers only its slice and leaves the unresolved states explicit", async () => {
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
    expect(assigned).toHaveLength(164);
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
    expect(new Set(withoutRecipe)).toEqual(blocked);
  });

  it("does not accept a mere row label for a loading value or an off-dock companion", () => {
    const node = (label: string, y: number, value?: string) => ({
      ref: label,
      type: "Button",
      label,
      value,
      rect: { x: 20, y, width: 130, height: 24 },
    });
    const dock = {
      ref: "dock",
      type: "TabBar",
      rect: { x: 8, y: 790, width: 386, height: 80 },
    };
    const witness = {
      text: "Company chat",
      value: "…",
      alsoText: ["Teammates"],
      absentText: ["Retry"],
      aboveDock: true,
    } as const;
    const ready = node("Company chat", 340, "Off");
    const loading = node("Company chat", 340, "…");
    const section = node("Teammates", 303);
    expect(() => requireWitness({ nodes: [ready, section, dock] }, witness)).toThrow("No visible");
    expect(() =>
      requireWitness({ nodes: [loading, node("Teammates", 798), dock] }, witness),
    ).toThrow("No visible supporting");
    expect(() =>
      requireWitness({ nodes: [loading, section, node("Retry", 500), dock] }, witness),
    ).toThrow("Unexpected phone control");
    expect(() => requireWitness({ nodes: [loading, section, dock] }, witness)).not.toThrow();
  });

  it("rejects unsupported camera matrices before it starts a capture", async () => {
    await expect(capture({ surface: "web", poses: new Set(["light-normal"]) })).rejects.toThrow(
      "--poses requires --surface phone",
    );
    await expect(capture({ surface: "phone", poses: new Set(["light-small"]) })).rejects.toThrow(
      "--poses must be a comma-separated list",
    );
  });
});
