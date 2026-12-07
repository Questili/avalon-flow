import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";

describe("Docs and Files simulator scenarios", () => {
  it("discovers Docs, document history, and Files through the simulator CLI loader", async () => {
    const choices = await listScenarios(import.meta.dirname);
    const ids = choices.map(({ scenario }) => scenario.id);
    for (const id of ["doc-loading", "history-loading", "file-loading"])
      NodeAssert.ok(ids.includes("docs-files." + id), id);
  });

  it("gives every claimed catalogue surface a route", async () => {
    for (const { scenario } of await listScenarios(import.meta.dirname)) {
      NodeAssert.ok(scenario.id.startsWith("docs-files."), scenario.id);
      for (const id of scenario.covers) {
        const surface = id.startsWith("phone.") ? "phone" : "web";
        NodeAssert.ok(scenario.open[surface], scenario.id + " covers " + id);
      }
    }
  });
});
