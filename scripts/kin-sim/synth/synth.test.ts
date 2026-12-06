import { WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as AST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { describe, expect, it } from "vite-plus/test";

import { profiles, synth, synthItems } from "./index.ts";

function roundTrip(schema: Schema.Top, value: unknown) {
  const codec = Schema.toCodecJson(schema as Schema.Codec<unknown>);
  const wire: unknown = JSON.parse(JSON.stringify(value));
  expect(() => Schema.decodeUnknownSync(codec)(wire)).not.toThrow();
}

function unionMembers(ast: AST.AST): ReadonlyArray<AST.AST> {
  if (ast._tag === "Never") return [];
  if (ast._tag === "Union") return ast.types.flatMap(unionMembers);
  return [ast];
}

const matrix = Array.from(WsRpcGroup.requests.values(), (rpc) =>
  profiles.map((profile) => ({ rpc, method: rpc._tag, profile })),
).flat();

describe("RPC contracts", () => {
  it.each(matrix)("$method / $profile", ({ rpc, method, profile }) => {
    const exit = Rpc.exitSchema(rpc);
    const stream = rpc.successSchema;
    if (profile === "each-error") {
      const members = [...new Set(unionMembers(exit.error.ast))];
      expect(members.length).toBeGreaterThan(0);
      for (const [errorIndex, member] of members.entries()) {
        const value = synth(method, {}, profile, { errorIndex });
        roundTrip(Schema.make<Schema.Codec<unknown>>(member), value);
        roundTrip(exit.error, value);
      }
      if (RpcSchema.isStreamSchema(stream)) expect(synthItems(method, {}, profile)).toEqual([]);
      return;
    }
    roundTrip(exit.value, synth(method, {}, profile));
    if (RpcSchema.isStreamSchema(stream)) {
      const items = synthItems(method, {}, profile);
      if (profile === "empty") expect(items).toEqual([]);
      else {
        expect(items.length).toBeGreaterThan(0);
        const chunk = Schema.Array(stream.success);
        roundTrip(chunk, items);
      }
    }
  });
});
