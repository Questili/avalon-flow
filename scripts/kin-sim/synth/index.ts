import { WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as AST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";

import { generate } from "./generate.ts";
import { count, type Field, getProfile, hash, type Profile } from "./profiles.ts";

export { profiles } from "./profiles.ts";

interface SynthOptions {
  readonly seed?: string | number;
  readonly errorIndex?: number;
}

function lookup(method: string) {
  const rpc = WsRpcGroup.requests.get(method);
  if (!rpc) throw new RangeError(`Unknown RPC method: ${method}`);
  return rpc;
}

function* variants(ast: AST.AST): Iterable<AST.AST> {
  if (ast._tag === "Union") {
    for (const member of ast.types) yield* variants(member);
  } else if (ast._tag !== "Never") {
    yield ast;
  }
}

function fields(method: string, payload: unknown, profile: Profile, seed: string): Field {
  const ids = getIds(payload);
  let index = 0;
  if (method === "kin.work.get") {
    const requested = ids.recordId ?? ids.taskId ?? ids.key;
    if (requested !== undefined) {
      const match = /^(?:sim-record-|TASK-)([1-9][0-9]{0,8})$/.exec(requested);
      index = match ? Number(match[1]) - 1 : hash(requested) % 10_000;
      if (ids.taskId && !ids.recordId) ids.recordId = ids.taskId;
    }
  }
  return { name: "", index, depth: 0, profile, seed, ids };
}

function getIds(payload: unknown): Record<string, string> {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return {};
  return Object.fromEntries(
    Object.entries(payload).filter(
      (entry): entry is [string, string] =>
        /(?:^id$|^key$|Id$)/.test(entry[0]) && typeof entry[1] === "string",
    ),
  );
}

function answer(method: string, schema: Schema.Top, field: Field): unknown {
  try {
    return generate(schema, field);
  } catch (cause) {
    throw new Error(`Cannot synthesize ${method} with profile ${field.profile}`, { cause });
  }
}

export function synth(
  method: string,
  payload: unknown,
  profile: string,
  options: SynthOptions = {},
): unknown {
  const rpc = lookup(method);
  const field = fields(method, payload, getProfile(profile), String(options.seed ?? ""));
  const exit = Rpc.exitSchema(rpc);
  if (field.profile !== "each-error") return answer(method, exit.value, field);
  const errors = [...new Set(variants(exit.error.ast))];
  if (errors.length === 0) throw new RangeError(`${method} has no declared errors`);
  const index = options.errorIndex ?? 0;
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError("Invalid synth error index");
  const schema = Schema.make<Schema.Codec<unknown>>(errors[index % errors.length]!);
  return answer(method, schema, field);
}

export function synthItems(
  method: string,
  payload: unknown,
  profile: string,
  options: SynthOptions = {},
): ReadonlyArray<unknown> {
  const stream = lookup(method).successSchema;
  if (!RpcSchema.isStreamSchema(stream)) throw new RangeError(`${method} is a unary RPC method`);
  const field = fields(method, payload, getProfile(profile), String(options.seed ?? ""));
  return Array.from({ length: count(field.profile) }, (_, index) =>
    answer(method, stream.success, { ...field, index, depth: index === 0 ? 0 : 1 }),
  );
}
