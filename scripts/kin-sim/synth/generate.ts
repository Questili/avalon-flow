import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AST from "effect/SchemaAST";

import {
  count,
  date,
  type Field,
  moneyEdges,
  numberCandidates,
  stringCandidates,
} from "./profiles.ts";

const unavailable = Symbol("no synthetic candidate");
const predicates = new WeakMap<AST.AST, (value: unknown) => boolean>();
const arbitraries = new WeakMap<AST.AST, Arbitrary.Arbitrary<unknown> | null>();
const hints = new WeakMap<AST.AST, Constraints>();
type Constraints = Schema.Annotations.ToArbitrary.GenerationConstraint<unknown>;

function constraints(ast: AST.AST): Constraints {
  const cached = hints.get(ast);
  if (cached) return cached;
  const bounds: { -readonly [K in keyof Constraints]: Constraints[K] } = {};
  function visit(check: AST.Check<never>) {
    const hint = check.annotations?.arbitraryConstraint;
    if (hint) {
      const { minimum, maximum, ...rest } = hint;
      Object.assign(bounds, rest);
      if (
        typeof minimum === "number" &&
        (typeof bounds.minimum !== "number" || minimum >= bounds.minimum)
      ) {
        bounds.minimum = minimum;
        bounds.exclusiveMinimum = hint.exclusiveMinimum;
      }
      if (
        typeof maximum === "number" &&
        (typeof bounds.maximum !== "number" || maximum <= bounds.maximum)
      ) {
        bounds.maximum = maximum;
        bounds.exclusiveMaximum = hint.exclusiveMaximum;
      }
    }
    if (check._tag === "FilterGroup") check.checks.forEach(visit);
  }
  ast.checks?.forEach(visit);
  hints.set(ast, bounds);
  return bounds;
}

function accepts(ast: AST.AST, value: unknown): boolean {
  if (value === unavailable) return false;
  let predicate = predicates.get(ast);
  if (!predicate) {
    predicate = Schema.is(Schema.make<Schema.Codec<unknown>>(ast));
    predicates.set(ast, predicate);
  }
  return predicate(value);
}

function sample(ast: AST.AST, field: Field): unknown {
  let arbitrary = arbitraries.get(ast);
  if (arbitrary === undefined) {
    try {
      arbitrary = Arbitrary.schema(Schema.make<Schema.Codec<unknown>>(ast));
    } catch {
      arbitrary = null;
    }
    arbitraries.set(ast, arbitrary);
  }
  if (!arbitrary) return unavailable;
  const result = Effect.runSync(
    Effect.result(
      Arbitrary.sampleEffect(arbitrary, {
        count: 1,
        size: 3,
        maxDiscards: 64,
        seed: `${field.seed}:${field.name}:${field.index}`,
      }),
    ),
  );
  return result._tag === "Success" ? result.success[0] : unavailable;
}

const preferredOptionals = new Set([
  "can",
  "client",
  "description",
  "displayName",
  "email",
  "label",
  "instanceId",
  "notes",
  "owner",
  "subtitle",
]);

const optional = (field: Field, name: string) =>
  field.profile === "all-optional-present" ||
  (name === "amount" && Object.hasOwn(moneyEdges, field.profile)) ||
  (field.profile !== "empty" &&
    field.profile !== "all-optional-missing" &&
    preferredOptionals.has(name));

function object(ast: AST.Objects, field: Field, fuel: number): unknown {
  const entries: Array<readonly [PropertyKey, unknown]> = [];
  for (const property of ast.propertySignatures) {
    const name = String(property.name);
    const canOmit = AST.isOptional(property.type);
    if (canOmit && !optional(field, name)) continue;
    const value = make(property.type, { ...field, name }, fuel);
    if (value === unavailable || value === undefined) {
      if (canOmit) continue;
      return unavailable;
    }
    entries.push([property.name, value]);
  }
  for (const signature of ast.indexSignatures) {
    const { minProperties = 0, maxProperties = Infinity } = constraints(ast);
    const length = Math.max(minProperties, Math.min(maxProperties, collectionCount(field)));
    for (let index = 0; index < length; index++) {
      const child = { ...field, index, depth: field.depth + 1, fanout: field.fanout * length };
      const name = `field-${index + 1}`;
      const key = accepts(signature.parameter, name)
        ? name
        : make(signature.parameter, { ...child, name: "id" }, fuel);
      const value = make(signature.type, child, fuel);
      if ((typeof key === "string" || typeof key === "number") && value !== unavailable) {
        entries.push([key, value]);
      }
    }
  }
  const value = shapeObject(field, Object.fromEntries(entries));
  return !ast.checks || accepts(ast, value) ? value : unavailable;
}

function shapeObject(field: Field, value: Record<PropertyKey, unknown>) {
  if (field.method !== "kin.approvals.challenge" || field.profile === "each-error") return value;
  if (field.profile === "empty" || field.profile === "all-optional-missing") {
    if (field.name === "payload") {
      return {
        ...value,
        kind: "set_level",
        target: { _tag: "level", agentId: "sim-agent-1", level: "L0" },
      };
    }
    if (field.name === "resolved") return { _tag: "none" };
  } else if (field.name === "payload") {
    // The contract requires these three keys together for a merge approval.
    return { ...value, headSha: "0".repeat(40), base: "main", mergeMethod: "merge" };
  }
  return value;
}

function collectionCount(field: Field): number {
  // Bound multiplication when each row contains another collection.
  return Math.min(count(field.profile), Math.max(3, Math.floor(6_000 / field.fanout)));
}

function array(ast: AST.Arrays, field: Field, fuel: number): unknown {
  const { minLength = 0, maxLength = Infinity } = constraints(ast);
  const fixed: unknown[] = [];
  for (const element of ast.elements) {
    if (
      (field.profile === "empty" || field.profile === "all-optional-missing") &&
      AST.isOptional(element)
    )
      continue;
    const value = make(element, field, fuel);
    if (value === unavailable) return unavailable;
    fixed.push(value);
  }
  const [item, ...tail] = ast.rest;
  if (!item) return !ast.checks || accepts(ast, fixed) ? fixed : unavailable;
  const length = Math.max(minLength, Math.min(maxLength, collectionCount(field)));
  const repeated: unknown[] = [];
  for (let index = fixed.length; index < length - tail.length; index++) {
    const value = make(
      item,
      { ...field, index, depth: field.depth + 1, fanout: field.fanout * length },
      fuel,
    );
    if (value === unavailable) return unavailable;
    repeated.push(value);
  }
  for (const element of tail) {
    const value = make(element, field, fuel);
    if (value === unavailable) return unavailable;
    repeated.push(value);
  }
  const value = [...fixed, ...repeated];
  return !ast.checks || accepts(ast, value) ? value : unavailable;
}

function rotateVariants(members: ReadonlyArray<AST.AST>, index: number) {
  const first = members[0];
  if (!first || !members.every((member) => member._tag === first._tag)) return members;
  const start = index % members.length;
  return [...members.slice(start), ...members.slice(0, start)];
}

function union(ast: AST.Union, field: Field, fuel: number): unknown {
  const defined = ast.types.filter(
    (member) => member._tag !== "Undefined" && member._tag !== "Never",
  );
  const nonNull = defined.filter((member) => member._tag !== "Null");
  const nullMember = defined.find((member) => member._tag === "Null");
  if (
    nullMember &&
    (field.profile === "empty" ||
      /^(?:nextCursor|closedAt|waitingOn|pullRequest)$/.test(field.name))
  ) {
    return null;
  }
  for (const member of rotateVariants(nonNull, nullMember ? 0 : field.index)) {
    const value = make(member, field, fuel);
    if (value !== unavailable && (!ast.checks || accepts(ast, value))) return value;
  }
  return nullMember ? null : unavailable;
}

function primitive(ast: AST.AST, field: Field): unknown {
  switch (ast._tag) {
    case "String": {
      const {
        minLength = 0,
        maxLength = Infinity,
        minCodePoints = 0,
        maxCodePoints = Infinity,
      } = constraints(ast);
      for (const candidate of stringCandidates(field)) {
        if (accepts(ast, candidate)) return candidate;
        const shortened = Array.from(candidate)
          .slice(0, maxCodePoints)
          .join("")
          .slice(0, maxLength);
        const fitted = shortened.trim().padEnd(Math.max(minLength, minCodePoints), "a");
        if (accepts(ast, fitted)) return fitted;
      }
      return unavailable;
    }
    case "Number": {
      const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, number } = constraints(ast);
      const integer = number === "integer";
      const increment = integer ? 1 : 0.01;
      const lower =
        typeof minimum === "number"
          ? minimum + (exclusiveMinimum ? increment : 0)
          : Number.MIN_SAFE_INTEGER;
      const upper =
        typeof maximum === "number"
          ? maximum - (exclusiveMaximum ? increment : 0)
          : Number.MAX_SAFE_INTEGER;
      for (const value of numberCandidates(field, integer)) {
        const candidate = Math.min(upper, Math.max(lower, value));
        if (accepts(ast, candidate)) return candidate;
      }
      return unavailable;
    }
    case "Declaration": {
      const instant = DateTime.makeUnsafe(date(field, false));
      return accepts(ast, instant) ? instant : unavailable;
    }
    case "Boolean":
      return (
        field.profile !== "empty" &&
        /^(?:can|confirmed|enabled|open|ready|visible|ok)/.test(field.name)
      );
    case "Literal":
      return ast.literal;
    case "Null":
      return null;
    case "Unknown":
    case "Any":
      return stringCandidates(field)[0];
    case "Undefined":
    case "Void":
      return undefined;
    default:
      return unavailable;
  }
}

function make(ast: AST.AST, field: Field, fuel: number): unknown {
  let candidate: unknown;
  switch (ast._tag) {
    case "Objects":
      candidate = object(ast, field, fuel);
      break;
    case "Arrays":
      candidate = array(ast, field, fuel);
      break;
    case "Union":
      candidate = union(ast, field, fuel);
      break;
    case "Suspend":
      return fuel === 0 ? unavailable : make(ast.thunk(), field, fuel - 1);
    case "Never":
      return unavailable;
    default:
      candidate = primitive(ast, field);
  }
  return candidate === unavailable ? sample(ast, field) : candidate;
}

export function generate(schema: Schema.Top, field: Field): unknown {
  const codec = Schema.toCodecJson(schema as Schema.Codec<unknown>);
  const decode = Schema.decodeUnknownOption(codec);
  const encode = Schema.encodeUnknownOption(codec);
  const wire = make(Schema.toEncoded(codec).ast, field, 2);
  if (wire !== unavailable) {
    const decoded = decode(wire);
    if (decoded._tag === "Some" && encode(decoded.value)._tag === "Some") return wire;
  }

  // The encoded AST can omit decoder-side checks or hide a structural value behind a transform.
  const type = Schema.toType(codec).ast;
  const branches =
    type._tag === "Union" && !type.checks ? rotateVariants(type.types, field.index) : [type];
  for (const branch of branches) {
    const candidate = make(branch, field, 2);
    if (candidate === unavailable) continue;
    const encoded = encode(candidate);
    if (encoded._tag === "Some" && decode(encoded.value)._tag === "Some") return encoded.value;
  }

  throw new Error(`No schema-valid candidate for ${field.profile}`);
}
