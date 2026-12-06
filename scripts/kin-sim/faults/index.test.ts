import { WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { expect, it } from "vite-plus/test";

import { faultMatrix, methods } from "./index.ts";

it("lists the WebSocket methods and generates a wire-decodable example for every error tag", () => {
  const inventory = methods();
  expect(inventory.map(({ method }) => method)).toEqual([...WsRpcGroup.requests.keys()].sort());

  for (const { method, stream, errors } of inventory) {
    const rpc: Rpc.AnyWithProps | undefined = WsRpcGroup.requests.get(method);
    if (!rpc) throw new Error(`Missing RPC ${method}`);
    expect(stream, method).toBe(RpcSchema.isStreamSchema(rpc.successSchema));
    const decode = Schema.decodeUnknownSync(
      Schema.toCodecJson(Rpc.exitSchema(rpc).error as Schema.Codec<unknown, unknown>),
    );
    const declaredTags = new Set<string>();
    for (const { tag, example } of errors) {
      const wireValue: unknown = JSON.parse(JSON.stringify(example));
      expect(decode(wireValue), `${method} ${tag}`).toMatchObject({ _tag: tag });
      expect(declaredTags.has(tag), `${method} ${tag}`).toBe(false);
      declaredTags.add(tag);
    }
  }
});

it("deterministically lists a unique actionable fault for each error and stream condition", () => {
  const matrix = faultMatrix();
  expect(faultMatrix()).toEqual(matrix);

  const ids = new Set<string>();
  for (const { method, stream, errors } of methods()) {
    const faults = matrix[method];
    expect(
      faults?.map(({ action }) => action),
      method,
    ).toEqual([
      ...errors.map(({ example }) => ({ kind: "fail", error: example })),
      { kind: "delay", ms: 3000 },
      { kind: "hang" },
      { kind: "defect", message: expect.any(String) },
      ...(stream
        ? [
            { kind: "pace", itemMs: 1000 },
            { kind: "cut", afterItems: 1 },
            { kind: "drop", afterItems: 1 },
          ]
        : []),
    ]);
    for (const rule of faults ?? []) {
      expect(rule.match.method).toBe(method);
      expect(rule.id).toMatch(/^fault\./);
      expect(ids.has(rule.id), rule.id).toBe(false);
      ids.add(rule.id);
    }
  }
});
