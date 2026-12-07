import { WsRpcGroup } from "@t3tools/contracts";

import type { SimMethod } from "../types.ts";

interface SchemaLike {
  readonly ast: {
    readonly _tag: string;
    readonly types?: ReadonlyArray<SchemaLike["ast"]>;
    readonly annotations?: { readonly identifier?: unknown };
  };
}

const STREAM_KEY = "~effect/rpc/RpcSchema/StreamSchema";

const errorNames = (ast: SchemaLike["ast"]): Array<string> => {
  if (ast._tag === "Union") return (ast.types ?? []).flatMap(errorNames);
  const name = ast.annotations?.identifier;
  return typeof name === "string" ? [name] : [];
};

/** Every RPC of the websocket group: its tag, whether it streams, and the errors it declares. */
export const methodsFromContracts = (): Array<SimMethod> =>
  [...WsRpcGroup.requests.values()]
    .map((rpc) => {
      const success = rpc.successSchema as unknown as Record<string, unknown> & {
        readonly error?: SchemaLike;
      };
      const stream = STREAM_KEY in success;
      const declared = [
        ...errorNames((rpc.errorSchema as unknown as SchemaLike).ast),
        ...(stream && success.error !== undefined ? errorNames(success.error.ast) : []),
      ];
      return { method: rpc._tag, stream, errors: [...new Set(declared)].toSorted() };
    })
    .toSorted((a, b) => a.method.localeCompare(b.method));
