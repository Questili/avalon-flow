import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { isStreamSchema } from "effect/rpc/RpcSchema";
import { WsRpcGroup } from "@t3tools/contracts";
import * as NodeUtil from "node:util";
import type { SimRule } from "../types.ts";

export const Millis = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 }));
export const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const Text = Schema.NonEmptyString;

const Rule = Schema.Struct({
  id: Text,
  match: Schema.Struct({
    method: Text,
    person: Schema.optionalKey(Text),
    payloadContains: Schema.optionalKey(Schema.Unknown),
  }),
  action: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("delay"),
      ms: Millis,
      jitterMs: Schema.optionalKey(Millis),
    }),
    Schema.Struct({
      kind: Schema.Literal("fail"),
      error: Schema.Unknown,
      afterMs: Schema.optionalKey(Millis),
      afterItems: Schema.optionalKey(Count),
      itemMs: Schema.optionalKey(Millis),
    }),
    Schema.Struct({ kind: Schema.Literal("defect"), message: Text }),
    Schema.Struct({ kind: Schema.Literal("hang") }),
    Schema.Struct({ kind: Schema.Literal("pace"), itemMs: Millis }),
    Schema.Struct({
      kind: Schema.Literal("bandwidth"),
      bytesPerSecond: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
    Schema.Struct({ kind: Schema.Literal("cut"), afterItems: Count }),
    Schema.Struct({ kind: Schema.Literal("drop"), afterItems: Count }),
    Schema.Struct({
      kind: Schema.Literals(["replace", "malformed"]),
      value: Schema.Unknown,
      end: Schema.optionalKey(Schema.Boolean),
    }),
    Schema.Struct({
      kind: Schema.Literal("synth"),
      profile: Text,
      end: Schema.optionalKey(Schema.Boolean),
      errorIndex: Schema.optionalKey(Count),
    }),
    Schema.Struct({ kind: Schema.Literal("tape") }),
  ]),
  times: Schema.optionalKey(Count),
});
export const decodeRules = Schema.decodeUnknownSync(Schema.Array(Rule));
export const decodeRule = Schema.decodeUnknownSync(Rule);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const payloadMatches = (payload: unknown, expected: unknown): boolean =>
  expected === undefined ||
  (isObject(expected)
    ? isObject(payload) &&
      Object.entries(expected).every(
        ([key, value]) =>
          Object.hasOwn(payload, key) && NodeUtil.isDeepStrictEqual(payload[key], value),
      )
    : NodeUtil.isDeepStrictEqual(payload, expected));

export const methodMatches = (pattern: string) =>
  new RegExp(`^${pattern.split("*").map(RegExp.escape).join(".*")}$`);

const wireDecoders = new WeakMap<Schema.Constraint, (value: unknown) => unknown>();

function decodeWire(schema: Schema.Constraint, value: unknown) {
  let decoder = wireDecoders.get(schema);
  if (decoder === undefined) {
    decoder = Schema.decodeUnknownSync(
      Schema.toCodecJson(schema as Schema.Codec<unknown, unknown>),
    );
    wireDecoders.set(schema, decoder);
  }
  return decoder(value);
}

export function assertWireRule({ id, match, action }: SimRule) {
  if (action.kind !== "fail" && action.kind !== "replace" && action.kind !== "malformed") return;
  const glob = methodMatches(match.method);
  const methods = [...WsRpcGroup.requests.values()].filter((rpc) => glob.test(rpc._tag));
  if (methods.length === 0) throw new Error(`Rule ${id}: no RPC matches ${match.method}`);
  for (const rpc of methods) {
    try {
      const schema = rpc.successSchema;
      const stream = isStreamSchema(schema);
      if (action.kind === "fail") {
        if (!stream && (action.afterItems ?? 0) > 0)
          throw new Error("afterItems requires a stream");
        decodeWire(Rpc.exitSchema(rpc).error, action.error);
      } else if (action.kind === "replace") {
        if (stream) {
          const values: ReadonlyArray<unknown> = Array.isArray(action.value)
            ? action.value
            : [action.value];
          for (const value of values) decodeWire(schema.success, value);
        } else {
          decodeWire(schema, action.value);
        }
      }
    } catch (cause) {
      throw new Error(
        `Rule ${id} (${rpc._tag}): invalid encoded ${action.kind}: ${String(cause)}`,
        { cause },
      );
    }
  }
}

const compile = (rule: SimRule) => ({
  rule,
  glob: methodMatches(rule.match.method),
  remaining: rule.times,
  hits: 0,
});

export class RuleBook {
  private receipts = new Map<string, number>();
  private rules: Array<ReturnType<typeof compile>> = [];

  get active(): ReadonlyArray<SimRule> {
    return this.rules.map(({ rule, remaining }) =>
      remaining === undefined ? rule : { ...rule, times: remaining },
    );
  }

  get counters(): ReadonlyArray<SimRule & { readonly hits: number }> {
    return this.active.map((rule, index) => ({ ...rule, hits: this.rules[index]!.hits }));
  }

  get observations() {
    return Object.fromEntries(this.receipts);
  }

  replace(rules: ReadonlyArray<SimRule>) {
    if (new Set(rules.map(({ id }) => id)).size !== rules.length) {
      throw new Error("Rule ids must be unique");
    }
    this.receipts = new Map(rules.filter(({ times }) => times !== 0).map(({ id }) => [id, 0]));
    const next = rules.map(compile);
    this.rules = next.filter(({ remaining }) => remaining !== 0);
  }

  append(rule: SimRule) {
    if (this.rules.some((entry) => entry.rule.id === rule.id)) {
      throw new Error(`Rule ${rule.id} already exists`);
    }
    if (rule.times !== 0) {
      this.rules.push(compile(rule));
      this.receipts.set(rule.id, 0);
    }
  }

  remove(id: string) {
    this.rules = this.rules.filter(({ rule }) => rule.id !== id);
  }

  take(method: string, people: ReadonlyArray<string>, payload: unknown) {
    const index = this.rules.findIndex(
      ({ rule, glob }) =>
        glob.test(method) &&
        (rule.match.person === undefined || people.includes(rule.match.person)) &&
        payloadMatches(payload, rule.match.payloadContains),
    );
    const entry = this.rules[index];
    if (entry === undefined) return undefined;
    entry.hits++;
    this.receipts.set(entry.rule.id, entry.hits);
    if (entry.remaining !== undefined && --entry.remaining === 0) this.rules.splice(index, 1);
    return { rule: entry.rule, hit: entry.hits };
  }
}

export const delayFor = (ms: number, jitterMs: number, ruleId: string, hit: number) => {
  let hash = 0x811c9dc5;
  for (const char of `${ruleId}:${hit}`) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  }
  return ms + (((hash >>> 0) / 0xffffffff) * 2 - 1) * Math.min(ms, jitterMs);
};
