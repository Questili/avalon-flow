/// <reference types="vite-plus/client" />

import { WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const modules = import.meta.glob<{ default?: SimScenario }>(["./*.ts", "!./*.test.ts"], {
  eager: true,
});

const codecs = new Map(
  [...WsRpcGroup.requests].map(([method, rpc]) => [
    method,
    {
      success: Schema.decodeUnknownSync(rpc.successSchema),
      error: Schema.decodeUnknownSync(rpc.errorSchema),
    },
  ]),
);

it("discovers every clients scenario through the simulator's CLI loader", async () => {
  const listed = (await listScenarios(import.meta.dirname)).map(({ scenario }) => scenario.id);
  const written = Object.values(modules).flatMap((module) => module.default?.id ?? []);
  expect(listed).toEqual(written.sort());
  expect(listed.length).toBeGreaterThan(0);
});

it("uses declared RPCs and encodable replacements and errors", () => {
  for (const { default: scenario } of Object.values(modules)) {
    if (scenario === undefined) continue;
    for (const { match, action } of scenario.rules ?? []) {
      const rpc = codecs.get(match.method);
      if (rpc === undefined) throw new Error(`${scenario.id} names an unknown RPC ${match.method}`);
      if (action.kind === "replace") {
        expect(() => rpc.success(action.value), scenario.id).not.toThrow();
      } else if (action.kind === "fail") {
        expect(() => rpc.error(action.error), scenario.id).not.toThrow();
      }
    }
  }
});
