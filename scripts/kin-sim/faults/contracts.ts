import { WsRpcGroup, authScopeRequiredResponse, clientRpcRequiredScopes } from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";

export const rpcContracts: ReadonlyArray<
  Rpc.Any & { readonly successSchema: Schema.Top; readonly errorSchema: Schema.Top }
> = [...WsRpcGroup.requests.values()].sort((a, b) =>
  a._tag < b._tag ? -1 : a._tag > b._tag ? 1 : 0,
);

function variants(ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> {
  if (ast._tag === "Never") return [];
  if (ast._tag === "Union") return ast.types.flatMap(variants);
  return [ast];
}

const decodeTaggedRecord = Schema.decodeUnknownSync(
  Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
);
const generatedExamples = new WeakMap<SchemaAST.AST, ReturnType<typeof decodeTaggedRecord>>();

function exampleFor(ast: SchemaAST.AST) {
  const cached = generatedExamples.get(ast);
  if (cached !== undefined) return cached;

  // The WebSocket contract's errors encode without services.
  const schema = Schema.make(ast) as Schema.Codec<unknown, unknown>;
  const codec = Schema.toCodecJson(schema);
  const [sample] = Effect.runSync(
    Arbitrary.sampleEffect(Arbitrary.schema(schema), { seed: "kin-sim-faults", size: 0, count: 1 }),
  );
  const encoded = decodeTaggedRecord(Schema.encodeUnknownSync(codec)(sample));
  const readable = { ...encoded };
  for (const name of ["message", "detail"]) {
    if (typeof readable[name] === "string") readable[name] = `Simulated ${encoded._tag}.`;
  }
  if (encoded._tag === "KinChatError") readable.reason = "unavailable";
  const example = Option.isSome(Schema.decodeUnknownOption(codec)(readable)) ? readable : encoded;
  generatedExamples.set(ast, example);
  return example;
}

export function contractMethods() {
  return rpcContracts.map((rpc) => {
    const stream = RpcSchema.isStreamSchema(rpc.successSchema);
    const declaredTags = new Set(
      [rpc.errorSchema, ...(stream ? [rpc.successSchema.error] : [])]
        .flatMap((schema) => variants(schema.ast))
        .map((ast) => exampleFor(ast)._tag),
    );
    const errors = new Map<
      string,
      { readonly tag: string; readonly example: unknown; readonly methodDeclared: boolean }
    >();
    const scope = clientRpcRequiredScopes(rpc._tag, undefined)[0];
    for (const ast of variants(Rpc.exitSchema(rpc).error.ast)) {
      const sample = exampleFor(ast);
      const tag = sample._tag;
      if (errors.has(tag)) continue;
      const example =
        tag === "EnvironmentAuthorizationError" && scope !== undefined
          ? { ...sample, ...authScopeRequiredResponse(scope) }
          : structuredClone(sample);
      errors.set(tag, { tag, example, methodDeclared: declaredTags.has(tag) });
    }
    return { method: rpc._tag, stream, errors: [...errors.values()] };
  });
}
