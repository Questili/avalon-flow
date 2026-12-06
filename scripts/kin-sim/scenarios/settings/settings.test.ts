/// <reference types="vite-plus/client" />
import { WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { describe, expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const modules = await listScenarios(import.meta.dirname);
const viteFixtures = Object.values(
  import.meta.glob<SimScenario>(["./*.ts", "!./*.test.ts"], {
    eager: true,
    import: "default",
  }),
).filter((fixture) => fixture !== undefined);

describe("Settings simulator scenarios", () => {
  it("discovers stable scenario IDs and one owner per catalogue entry", () => {
    expect(modules.length).toBeGreaterThan(0);
    expect(viteFixtures.map((fixture) => fixture.id).sort()).toEqual(
      modules.map(({ scenario }) => scenario.id),
    );
    const covers = modules.flatMap(({ scenario }) => scenario.covers);
    expect(new Set(covers).size).toBe(covers.length);
    for (const { scenario } of modules) {
      expect(scenario.id).toMatch(/^settings\.[a-z0-9-]+$/);
      for (const entry of scenario.covers) {
        expect(entry).toMatch(/^(web|phone)\./);
        if (entry.startsWith("phone.")) expect(scenario.open.phone).toBeTruthy();
      }
      if (scenario.open.web !== undefined) {
        expect(new URL(scenario.open.web, "http://localhost").pathname).toBe("/kin");
      }
    }
  });

  it.each(modules.map(({ scenario }) => scenario))(
    "$id rules match the wire contracts",
    (scenario) => {
      for (const rule of scenario.rules ?? []) {
        const rpc = WsRpcGroup.requests.get(rule.match.method);
        if (rpc === undefined) throw new Error(`Unknown RPC tag ${rule.match.method}`);
        const { action } = rule;
        if (action.kind === "fail") {
          const error = Schema.toCodecJson(Rpc.exitSchema(rpc).error);
          expect(() => Schema.decodeUnknownSync(error)(action.error)).not.toThrow();
        } else if (action.kind === "replace") {
          const success = Schema.toCodecJson(rpc.successSchema);
          expect(() => Schema.decodeUnknownSync(success)(action.value)).not.toThrow();
        }
      }
    },
  );
});
