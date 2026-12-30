// oxlint-disable effecttsgo/node-builtin-import -- reads the repo's own sources to find what is connected at one end.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { AvalonEvent } from "@t3tools/contracts/avalonLead";
import { AvalonPulseSense } from "@t3tools/contracts/avalonPulse";
import { AVALON_REFRESH_TOPICS, AVALON_STREAMS } from "@t3tools/contracts/avalonRefresh";
import { AvalonRpcs } from "@t3tools/contracts/avalonRpcs";
import { AvalonTriggerSubject } from "@t3tools/contracts/avalonTriggers";
import * as SchemaAST from "effect/SchemaAST";
import type * as Tool from "effect/ai/Tool";
import { parseSync } from "vite-plus";

import { AVALON_TOOLKITS } from "../lead/leadToolIndex.ts";
import { TasksKeyToolkit } from "../tasksKey/mcp.ts";

const SERVER = "apps/server/src/avalon";
const CLIENT = "packages/client-runtime/src/avalon";

/** What the contracts declare that needs two ends. Paths read `tool.input` or `request.field`. */
export interface Declared {
  readonly inputs: ReadonlyArray<string>;
  readonly settings: ReadonlyArray<string>;
  readonly signals: ReadonlyArray<string>;
  readonly streams: ReadonlyArray<string>;
  readonly events: ReadonlyArray<string>;
  readonly senses: ReadonlyArray<string>;
  readonly timers: ReadonlyArray<string>;
}
/** File path to its text. */
export type Sources = ReadonlyMap<string, string>;

type Node = { readonly type: string; readonly [key: string]: unknown };
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
const textOf = (value: unknown) =>
  isNode(value) && value.type === "Literal" && typeof value.value === "string"
    ? value.value
    : undefined;
const nameOf = (value: unknown) =>
  isNode(value) && value.type === "Identifier" ? String(value.name) : textOf(value);
const children = (node: Node) =>
  Object.values(node)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(isNode);

class Seen {
  private readonly files = new Map<string, Set<string>>();
  add(name: string | undefined, file: string) {
    if (name === undefined) return;
    const files = this.files.get(name);
    if (files === undefined) this.files.set(name, new Set([file]));
    else files.add(file);
  }
  of(name: string): ReadonlyArray<string> {
    return [...(this.files.get(name) ?? [])];
  }
}

/** The texts a value can be: a literal, or either side of a choice between them. */
const texts = (value: unknown): ReadonlyArray<string> => {
  if (!isNode(value)) return [];
  if (value.type === "ConditionalExpression")
    return [...texts(value.consequent), ...texts(value.alternate)];
  if (value.type === "LogicalExpression") return [...texts(value.left), ...texts(value.right)];
  if (value.type === "TSAsExpression") return texts(value.expression);
  const text = textOf(value);
  return text === undefined ? [] : [text];
};

const called = (node: Node) => {
  const callee = node.callee;
  if (!isNode(callee)) return undefined;
  return callee.type === "MemberExpression" ? nameOf(callee.property) : nameOf(callee);
};

function readServer(sources: Sources) {
  const read = new Seen();
  const made = new Seen();
  const compared = new Seen();
  const sent = new Seen();
  const followed = new Seen();
  for (const [file, text] of sources) {
    const members = (node: Node) => {
      if (node.type === "MemberExpression") followed.add(nameOf(node.property), file);
      children(node).forEach(members);
    };
    const visit = (node: Node) => {
      switch (node.type) {
        case "MemberExpression":
          if (node.computed !== true || textOf(node.property) !== undefined)
            read.add(nameOf(node.property), file);
          break;
        case "ObjectPattern":
          for (const property of node.properties as ReadonlyArray<Node>)
            if (property.type === "Property") read.add(nameOf(property.key), file);
          break;
        // Columns and JSON paths in SQL.
        case "TemplateElement":
          for (const word of (node.value as { readonly raw: string }).raw.match(/[A-Za-z_]\w*/g) ??
            [])
            read.add(word, file);
          break;
        case "BinaryExpression":
          compared.add(textOf(node.left), file);
          compared.add(textOf(node.right), file);
          break;
        case "SwitchCase":
          compared.add(textOf(node.test), file);
          break;
        case "Property":
          for (const value of texts(node.value)) made.add(`${nameOf(node.key)}=${value}`, file);
          break;
        case "CallExpression": {
          if (called(node) === "touch")
            for (const topic of node.arguments as ReadonlyArray<Node>)
              for (const one of texts(topic)) sent.add(one, file);
          // `hub.changes(orgId).pipe(…now.people…)`: the server's own follower.
          const callee = node.callee;
          if (
            isNode(callee) &&
            called(node) === "pipe" &&
            isNode(callee.object) &&
            called(callee.object) === "changes"
          )
            (node.arguments as ReadonlyArray<Node>).forEach(members);
          break;
        }
      }
      children(node).forEach(visit);
    };
    visit(parseSync(file, text).program as unknown as Node);
  }
  return { read, made, compared, sent, followed };
}

/** Topics and streams a client follows, through `avalonRefresh.ts`'s triggers. */
function readClients(sources: Sources) {
  const followed = new Seen();
  const served = new Seen();
  for (const [file, text] of sources) {
    if (!text.includes("createAvalon")) continue;
    const makes = (node: unknown): boolean =>
      isNode(node) &&
      node.type === "CallExpression" &&
      called(node) === "createAvalonRefreshTriggers";
    const triggers = new Set<string>();
    const isTrigger = (node: unknown) => makes(node) || triggers.has(nameOf(node) ?? "");
    const visit = (node: Node) => {
      if (node.type === "VariableDeclarator" && makes(node.init)) {
        const name = nameOf(node.id);
        if (name !== undefined) triggers.add(name);
      }
      if (node.type === "CallExpression") {
        const callee = node.callee as Node;
        const names = (node.arguments as ReadonlyArray<Node>).flatMap(texts);
        const via =
          callee.type === "MemberExpression" && isTrigger(callee.object)
            ? nameOf(callee.property)
            : undefined;
        if (isTrigger(callee) || via === "moves" || called(node) === "createAvalonDirectoryTrigger")
          for (const name of names) followed.add(name, file);
        if (via === "serves") for (const name of names) served.add(name, file);
      }
      children(node).forEach(visit);
    };
    visit(parseSync(file, text).program as unknown as Node);
  }
  return { followed, served };
}

const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const last = (path: string) => path.slice(path.lastIndexOf(".") + 1);
/** Files that only carry a setting: the RPC doors and the export. */
const CARRIES = /\/(?:\w*[rR]pcHandlers|export\w*)\.ts$/;

/** Everything declared that has one end only, by its key in `unlisted`, with which end is missing. */
export function findOneEnded(
  declared: Declared,
  server: Sources,
  clients: Sources,
): Map<string, string> {
  const found = new Map<string, string>();
  const { read, made, compared, sent, followed } = readServer(server);
  const client = readClients(clients);
  for (const path of declared.inputs)
    if (read.of(last(path)).length === 0)
      found.set(
        `input:${path}`,
        `agent tool input "${path}" is offered to agents, but no code in ${SERVER} reads "${last(path)}"`,
      );
  for (const path of declared.settings) {
    const name = last(path);
    const readers = [
      ...new Set([name, snake(name), `${snake(name)}_json`].flatMap((one) => read.of(one))),
    ].filter((file) => !CARRIES.test(file));
    const saves = (file: string) => /\b(?:INSERT INTO|UPDATE) /.test(server.get(file) ?? "");
    if (readers.length === 0)
      found.set(
        `setting:${path}`,
        `setting "${path}" can be saved, but no code in ${SERVER} reads "${name}"`,
      );
    else if (readers.length === 1 && saves(readers[0]!))
      found.set(
        `setting:${path}`,
        `setting "${path}" can be saved, but only the file that saves it reads "${name}" (${readers[0]})`,
      );
  }
  for (const topic of declared.signals) {
    const senders = sent.of(topic);
    const followers = [...client.followed.of(topic), ...followed.of(topic)];
    if (senders.length === 0)
      found.set(
        `signal:${topic}`,
        `refresh signal "${topic}" is ${followers.length === 0 ? "declared" : `followed by ${followers[0]}`}, but nothing in ${SERVER} sends it with touch(orgId, "${topic}")`,
      );
    else if (followers.length === 0)
      found.set(
        `signal:${topic}`,
        `refresh signal "${topic}" is sent by ${senders[0]}, but nothing follows it: no trigger on it in ${CLIENT}, no hub.changes in ${SERVER}`,
      );
  }
  for (const stream of declared.streams)
    if (client.served.of(stream).length === 0)
      found.set(
        `stream:${stream}`,
        `live read "${stream}" is offered by the server (AVALON_STREAMS), but no client in ${CLIENT} asks serves("${stream}")`,
      );
  const kinds = [
    { prefix: "event", what: "wake event", key: "_tag", names: declared.events, reads: true },
    // Any fact is drawn from its text, so a sense needs a maker and no reader of its own.
    { prefix: "sense", what: "Pulse kind", key: "sense", names: declared.senses, reads: false },
    { prefix: "timer", what: "timer", key: "type", names: declared.timers, reads: true },
  ];
  for (const { prefix, what, key, names, reads } of kinds)
    for (const name of names) {
      const makers = made.of(`${key}=${name}`);
      const readers = compared.of(name);
      if (makers.length === 0)
        found.set(
          `${prefix}:${name}`,
          `${what} "${name}" is ${readers.length === 0 ? "declared" : `read by ${readers[0]}`}, but nothing in ${SERVER} makes one (${key}: "${name}")`,
        );
      else if (reads && readers.length === 0)
        found.set(
          `${prefix}:${name}`,
          `${what} "${name}" is made by ${makers[0]}, but nothing in ${SERVER} reads it`,
        );
    }
  return found;
}

/** Every named field of a schema, nested ones by their path. */
function fieldsOf(
  ast: SchemaAST.AST,
  path: string,
  seen = new Set<SchemaAST.AST>(),
): Array<string> {
  if (seen.has(ast)) return [];
  seen.add(ast);
  if (SchemaAST.isObjects(ast))
    return ast.propertySignatures.flatMap((field) => {
      const here = `${path}.${String(field.name)}`;
      return [here, ...fieldsOf(field.type, here, seen)];
    });
  if (SchemaAST.isArrays(ast))
    return [...ast.elements, ...ast.rest].flatMap((item) => fieldsOf(item, path, seen));
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap((type) => fieldsOf(type, path, seen));
  if (SchemaAST.isSuspend(ast)) return fieldsOf(ast.thunk(), path, seen);
  return [];
}

/** The settings of a request that saves one by its `key`, beside its fields. */
const keysOf = (ast: SchemaAST.AST): ReadonlyArray<string> => {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(keysOf);
  if (SchemaAST.isLiteral(ast)) return [String(ast.literal)];
  if (!SchemaAST.isObjects(ast)) return [];
  return ast.propertySignatures.flatMap((field) =>
    field.name === "key" ? keysOf(field.type) : [],
  );
};

/** A request that saves something a person chose, by its name. */
const SAVES = /\.(?:set|save|update|edit)(?:[A-Z]\w*)?$/;

const literalsOf = (
  members: ReadonlyArray<{ readonly fields: object }>,
  key: string,
): ReadonlyArray<string> =>
  members.flatMap(({ fields }) => {
    const ast = SchemaAST.toType(
      (fields as Record<string, { readonly ast: SchemaAST.AST }>)[key]!.ast,
    );
    return SchemaAST.isLiteral(ast) ? [String(ast.literal)] : [];
  });

export function readDeclared(): Declared {
  const tools = [...AVALON_TOOLKITS, TasksKeyToolkit].flatMap(
    (toolkit) => Object.values(toolkit.tools) as Array<Tool.Any>,
  );
  const unique = (paths: ReadonlyArray<string>) => [...new Set(paths)];
  return {
    inputs: unique(
      tools.flatMap((tool) => fieldsOf(SchemaAST.toType(tool.parametersSchema.ast), tool.name)),
    ),
    settings: unique(
      AvalonRpcs.filter((rpc) => SAVES.test(rpc._tag)).flatMap((rpc) => {
        const saved = SchemaAST.toType(rpc.payloadSchema.ast);
        return [...fieldsOf(saved, rpc._tag), ...keysOf(saved).map((key) => `${rpc._tag}.${key}`)];
      }),
    ),
    signals: AVALON_REFRESH_TOPICS,
    streams: AVALON_STREAMS,
    events: literalsOf(AvalonEvent.members, "_tag"),
    senses: AvalonPulseSense.literals,
    timers: literalsOf(AvalonTriggerSubject.members, "type"),
  };
}

export function readSources(root: string, dir: string): Sources {
  const sources = new Map<string, string>();
  const walk = (at: string) => {
    for (const entry of NodeFS.readdirSync(NodePath.join(root, at), { withFileTypes: true })) {
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "migrations" && entry.name !== "__fixtures__") walk(path);
      } else if (/\.ts$/.test(path) && !/\.(?:test|testkit|testHelper)\.ts$/.test(path))
        sources.set(path, NodeFS.readFileSync(NodePath.join(root, path), "utf8"));
    }
  };
  walk(dir);
  return sources;
}

export const readOneEnded = (root: string) =>
  findOneEnded(readDeclared(), readSources(root, SERVER), readSources(root, CLIENT));
