// @effect-diagnostics nodeBuiltinImport:off - compares the loaded modules with their scenario filenames.
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { listScenarios } from "../../core/scenarios.ts";

it("discovers each chat fixture once and assigns each catalogue entry to one scenario", async () => {
  const loaded = await listScenarios(import.meta.dirname);
  expect(loaded.length).toBeGreaterThan(0);
  const claims = loaded.flatMap(({ scenario }) => scenario.covers);
  expect(new Set(claims).size).toBe(claims.length);
  for (const { path, scenario } of loaded) {
    expect(scenario.id).toBe(`chat-messages.${NodePath.basename(path, ".ts")}`);
    expect(scenario.covers.length).toBeGreaterThan(0);
    if (scenario.open.web === undefined) {
      expect(scenario.covers.every((id) => id.startsWith("phone."))).toBe(true);
    } else {
      expect(scenario.open.web).toMatch(/^chat:|^\/kin/);
    }
    if (scenario.covers.some((id) => id.startsWith("phone."))) {
      expect(scenario.open.phone).toContain("Chats");
    }
  }
});
