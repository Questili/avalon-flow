// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes the stub's method list from the contracts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { WsRpcGroup } from "@t3tools/contracts";

import type { SimMethod } from "./types.local.ts";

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

export const METHODS_FIXTURE = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "fixtures",
  "methods.json",
);

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const methods = methodsFromContracts();
  NodeFS.writeFileSync(METHODS_FIXTURE, `${JSON.stringify(methods, null, 1)}\n`);
  console.log(`wrote ${methods.length} methods to ${METHODS_FIXTURE}`);
}
