// @effect-diagnostics nodeBuiltinImport:off - load the simulator fixtures from this directory.
import * as NodeURL from "node:url";

import { WsRpcGroup } from "@t3tools/contracts";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import phone from "../../catalogue/phone.json" with { type: "json" };
import web from "../../catalogue/web.json" with { type: "json" };
import { listScenarios } from "../../core/scenarios.ts";

const errorDecoders = new Map(
  Array.from(WsRpcGroup.requests, ([method, rpc]) => [
    method,
    Schema.decodeUnknownSync(Rpc.exitSchema(rpc).error),
  ]),
);
const ids = new Set([...web, ...phone].map(({ id }) => id));

describe("Money simulator scenarios", () => {
  it("loads through the real simulator and maps only real catalogue ids on open surfaces", async () => {
    const entries = await listScenarios(NodeURL.fileURLToPath(new URL(".", import.meta.url)));
    expect(entries.length).toBeGreaterThan(0);
    for (const { scenario } of entries) {
      expect(scenario.covers.length, scenario.id).toBeGreaterThan(0);
      expect(new Set(scenario.covers).size, scenario.id).toBe(scenario.covers.length);
      for (const id of scenario.covers) {
        expect(ids.has(id), id).toBe(true);
        expect(id.startsWith("web.") ? scenario.open.web : scenario.open.phone, id).toBeDefined();
      }
    }
  });

  it("uses RPC methods from the wire and encodable, declared errors", async () => {
    const entries = await listScenarios(NodeURL.fileURLToPath(new URL(".", import.meta.url)));
    for (const { scenario } of entries) {
      for (const rule of scenario.rules ?? []) {
        const decode = errorDecoders.get(rule.match.method);
        if (decode === undefined) throw new Error(`Unknown method: ${rule.match.method}`);
        const action = rule.action;
        if (action.kind === "fail") expect(() => decode(action.error), rule.id).not.toThrow();
      }
    }
  });
});
