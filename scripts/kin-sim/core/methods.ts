import { WsRpcGroup } from "@t3tools/contracts";
import type * as SchemaAST from "effect/SchemaAST";
import type * as Schema from "effect/Schema";
import { isStreamSchema } from "effect/rpc/RpcSchema";
import { contractMethods } from "../faults/contracts.ts";
import type { SimMethod } from "../types.ts";

export const rpcMethods: ReadonlyMap<
  string,
  { readonly successSchema: Schema.Constraint; readonly errorSchema: Schema.Constraint }
> = WsRpcGroup.requests;

const errorsOf = (ast: SchemaAST.AST): ReadonlyArray<string> => {
  if (ast._tag === "Never") return [];
  if (ast.encoding !== undefined) return errorsOf(ast.encoding[ast.encoding.length - 1]!.to);
  if (ast._tag === "Union") return ast.types.flatMap(errorsOf);
  if (ast._tag === "Objects") {
    const tag = ast.propertySignatures.find(({ name }) => name === "_tag")?.type;
    if (tag?._tag === "Literal") return [String(tag.literal)];
  }
  return [ast._tag === "Literal" ? String(ast.literal) : ast._tag];
};

export const methods: ReadonlyArray<SimMethod> = Array.from(
  rpcMethods,
  ([method, { successSchema, errorSchema }]) => {
    const stream = isStreamSchema(successSchema);
    return {
      method,
      stream,
      errors: [
        ...new Set([
          ...errorsOf(errorSchema.ast),
          ...(stream ? errorsOf(successSchema.error.ast) : []),
        ]),
      ].sort(),
    };
  },
).sort((a, b) => a.method.localeCompare(b.method));

let withFaults: ReadonlyArray<SimMethod> | undefined;
export const methodsWithFaults = (): ReadonlyArray<SimMethod> =>
  (withFaults ??= contractMethods().map(({ method, stream, errors }) => ({
    method,
    stream,
    errors: errors.map(({ tag }) => tag),
    errorExamples: Object.fromEntries(errors.map(({ tag, example }) => [tag, example])),
  })));
