// @effect-diagnostics nodeBuiltinImport:off - load the simulator fixtures from this directory.
import * as NodeURL from "node:url";

import { WsRpcGroup } from "@t3tools/contracts";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { readAliases, readCatalogue, resolveCover } from "../../catalogue/index.ts";
import { listScenarios } from "../../core/scenarios.ts";

const wireDecoders = new Map(
  Array.from(WsRpcGroup.requests, ([method, rpc]) => {
    const stream = RpcSchema.isStreamSchema(rpc.successSchema);
    return [
      method,
      {
        stream,
        decodeFailure: Schema.decodeUnknownSync(Rpc.exitSchema(rpc).error),
        decodeSuccess: Schema.decodeUnknownSync(
          stream ? rpc.successSchema.success : rpc.successSchema,
        ),
      },
    ] as const;
  }),
);
const ids = new Set(readCatalogue().map(({ id }) => id));
const aliases = readAliases();

describe("Money simulator scenarios", () => {
  it("loads through the real simulator and maps only real catalogue ids on open surfaces", async () => {
    const entries = await listScenarios(NodeURL.fileURLToPath(new URL(".", import.meta.url)));
    expect(entries.length).toBeGreaterThan(0);
    for (const { scenario } of entries) {
      expect(scenario.covers.length, scenario.id).toBeGreaterThan(0);
      expect(new Set(scenario.covers).size, scenario.id).toBe(scenario.covers.length);
      for (const id of scenario.covers) {
        expect(resolveCover(id, ids, aliases).status !== "unknown", id).toBe(true);
        expect(id.startsWith("web.") ? scenario.open.web : scenario.open.phone, id).toBeDefined();
      }
    }
  });

  it("uses real RPC tags, declared errors, and schema-compatible replaced answers", async () => {
    const entries = await listScenarios(NodeURL.fileURLToPath(new URL(".", import.meta.url)));
    for (const { scenario } of entries) {
      for (const rule of scenario.rules ?? []) {
        const wire = wireDecoders.get(rule.match.method);
        if (wire === undefined) throw new Error(`Unknown method: ${rule.match.method}`);
        const action = rule.action;
        if (action.kind === "fail")
          expect(() => wire.decodeFailure(action.error), rule.id).not.toThrow();
        if (action.kind === "replace") {
          const items = wire.stream && Array.isArray(action.value) ? action.value : [action.value];
          for (const item of items) expect(() => wire.decodeSuccess(item), rule.id).not.toThrow();
        }
      }
    }
  });
});
