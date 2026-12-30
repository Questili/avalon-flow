import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Toolkit from "effect/ai/Toolkit";
import type * as Tool from "effect/ai/Tool";
import type * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import type { LeadToolName } from "../lead/SharedTools.ts";
import { toolkitRegistration } from "../../mcp/McpHttpServer.ts";

const isUntyped = (ast: SchemaAST.AST) => ast._tag === "Unknown" || ast._tag === "ObjectKeyword";

const hasUntyped = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (isUntyped(ast)) return true;
  if (seen.has(ast)) return false;
  seen.add(ast);
  if (ast._tag === "Objects")
    return [...ast.propertySignatures, ...ast.indexSignatures].some((s) =>
      hasUntyped(s.type, seen),
    );
  if (ast._tag === "Arrays") return [...ast.elements, ...ast.rest].some((e) => hasUntyped(e, seen));
  if (ast._tag === "Union") return ast.types.some((t) => hasUntyped(t, seen));
  return ast._tag === "Suspend" && hasUntyped(ast.thunk(), seen);
};

const isOpenIndex = (ast: SchemaAST.AST): boolean =>
  isUntyped(ast) ||
  (ast._tag === "Union" &&
    !ast.types.some((t) => t._tag === "Undefined") &&
    ast.types.some(isOpenIndex));

const matchers = new WeakMap<SchemaAST.AST, (value: unknown) => boolean>();
const matches = (ast: SchemaAST.AST, value: unknown) => {
  let check = matchers.get(ast);
  if (!check) matchers.set(ast, (check = Schema.is(Schema.make(ast))));
  return check(value);
};

// Drop undefined keys only inside untyped (`Schema.Unknown` / `Schema.Object` / open-record) parts
// so `Schema.toCodecJson` matches `JSON.stringify` without altering typed fields or `outputSchema`.
const clean = (value: unknown, ast?: SchemaAST.AST, seen = new WeakSet<object>()): unknown => {
  if (typeof value !== "object" || value === null || seen.has(value)) return value;
  if (ast && isUntyped(ast)) return clean(value, undefined, seen);
  if (ast?._tag === "Suspend") return clean(value, ast.thunk(), seen);
  if (ast?._tag === "Union") {
    if (ast.types.some(isUntyped)) return clean(value, undefined, seen);
    const branch = ast.types.find((t) => hasUntyped(t) && matches(t, value));
    return branch ? clean(value, branch, seen) : value;
  }
  if (Array.isArray(value)) {
    if (ast && ast._tag !== "Arrays") return value;
    seen.add(value);
    const next = value.map((item, i) => {
      const elem = ast ? (ast.elements[i] ?? ast.rest[0]) : undefined;
      return !ast || elem ? clean(item, elem, seen) : item;
    });
    seen.delete(value);
    return next.some((item, i) => item !== value[i]) ? next : value;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if ((proto !== Object.prototype && proto !== null) || (ast && ast._tag !== "Objects"))
    return value;
  const props = ast ? new Map(ast.propertySignatures.map((p) => [String(p.name), p.type])) : null;
  const index = ast?.indexSignatures[0]?.type;
  const dropOpen = !ast || (index !== undefined && isOpenIndex(index));
  seen.add(value);
  let changed = false;
  const kept: Array<[string, unknown]> = [];
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined && dropOpen && !props?.has(key)) {
      changed = true;
      continue;
    }
    const target = props?.get(key) ?? index;
    const next = !ast || target ? clean(entry, target, seen) : entry;
    if (next !== entry) changed = true;
    kept.push([key, next]);
  }
  seen.delete(value);
  return changed ? Object.fromEntries(kept) : value;
};

export const registerToolkit = <Tools extends Record<string, Tool.Any>, E, R>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<Tools, E, R>,
) => {
  const tools = Object.values(toolkit.tools);
  const next = tools.map((tool) => {
    const ast = tool.successSchema.ast;
    if (!hasUntyped(ast)) return tool;
    const updated = tool.setSuccess(
      (tool.successSchema as Schema.Top).pipe(
        Schema.decodeTo(Schema.Unknown, {
          decode: SchemaGetter.passthrough(),
          encode: SchemaGetter.transform((value) => clean(value, ast)),
        }),
      ),
    );
    return tool.toModelOutput
      ? Object.assign(updated, { toModelOutput: tool.toModelOutput })
      : updated;
  });
  return toolkitRegistration(
    next.every((tool, i) => tool === tools[i])
      ? toolkit
      : (Toolkit.make(...next) as unknown as Toolkit.Toolkit<Tools>),
    handlers,
    { concise: true },
  );
};

/** The transport checks this declaration even for tools that may only run in the owner's chat. */
export const registerLeadToolkit = <Tools extends Record<string, Tool.Any>, E, R>(
  toolkit: Toolkit.Toolkit<Tools> & Record<Exclude<keyof NoInfer<Tools>, LeadToolName>, never>,
  handlers: McpToolAccess.HandlersLayer<Tools, E, R>,
) => registerToolkit(toolkit, handlers);
