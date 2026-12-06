import { describe, expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";

describe("Work simulator scenarios", () => {
  it("loads unique catalogue coverage with an opening route for its surface", async () => {
    const modules = await listScenarios(import.meta.dirname);
    expect(modules.length).toBeGreaterThan(40);
    const claims = new Set<string>();
    for (const { scenario } of modules) {
      expect(scenario.id).toMatch(/^work\./);
      expect(scenario.covers.length).toBeGreaterThan(0);
      for (const id of scenario.covers) {
        expect(claims.has(id), id).toBe(false);
        claims.add(id);
        if (id.startsWith("phone.")) expect(scenario.open.phone, id).toBeTruthy();
        if (id.startsWith("web.")) expect(scenario.open.web, id).toBeTruthy();
      }
    }
  });

  it("does not apply a task or list-entry fault to another list", async () => {
    const modules = await listScenarios(import.meta.dirname);
    for (const { scenario } of modules) {
      if (!/^work\.(tasks|list-entries)\./.test(scenario.id)) continue;
      for (const rule of scenario.rules ?? []) {
        if (rule.match.method === "kin.work.list") {
          expect(rule.match.payloadContains).toEqual(
            scenario.id === "work.tasks.empty"
              ? { open: true }
              : scenario.id.startsWith("work.tasks.")
                ? { byMove: true }
                : { list: "quotes" },
          );
        }
      }
    }
  });
});
