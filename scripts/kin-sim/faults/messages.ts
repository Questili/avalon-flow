// @effect-diagnostics nodeBuiltinImport:off - checks authored fixture copy against the server source.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { KinChatError } from "@t3tools/contracts";
import ts from "typescript-legacy";
import { ROOT } from "../../kin-verify/instance.ts";
import type { SimRule } from "../types.ts";
import { methodMatches } from "../core/rules.ts";

type Reason = KinChatError["reason"];
const server = NodePath.join(ROOT, "apps/server/src");
const files = new Map<string, ts.SourceFile>();
function read(file: string) {
  let source = files.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(
      file,
      NodeFS.readFileSync(NodePath.join(server, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    files.set(file, source);
  }
  return source;
}

const property = (node: ts.ObjectLiteralExpression, name: string) =>
  node.properties.find(
    (value): value is ts.PropertyAssignment =>
      ts.isPropertyAssignment(value) &&
      (ts.isIdentifier(value.name) || ts.isStringLiteral(value.name)) &&
      value.name.text === name,
  )?.initializer;
const text = (value: ts.Node | undefined) =>
  value !== undefined && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
    ? value.text
    : undefined;

type SourceMessage = {
  readonly tag: string;
  readonly reason?: string;
  readonly message: string;
  readonly source: string;
};
function messagesWithin(root: ts.Node) {
  const messages: SourceMessage[] = [];
  function visit(node: ts.Node) {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const input = node.arguments?.[0];
      if (input !== undefined && ts.isObjectLiteralExpression(input)) {
        const message = text(property(input, "message"));
        const reason = text(property(input, "reason"));
        if (message !== undefined) {
          const file = node.getSourceFile();
          messages.push({
            tag: node.expression.text,
            ...(reason === undefined ? {} : { reason }),
            message,
            source: `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(root);
  return messages;
}

const reasons = {
  unavailable: ["kin/work/rpcHandlers.ts", "Avalon Flow is unavailable."],
  disabled: ["kin/work/rpcHandlers.ts", "Avalon Flow is not running on this host."],
  not_found: ["kin/chat/KinGroups.ts", "Avalon Flow record not found."],
  not_allowed: ["kin/chat/KinGroups.ts", "Only the owner or a co-owner can change this group."],
  widget_changed: ["kin/questions/KinAsks.ts", "This card changed. Look again."],
  use_approvals: ["kin/chat/KinChatService.ts", "Use the signed approvals service."],
  invalid_state: ["kin/work/ownerDocs.ts", "That page cursor is stale."],
  limit: ["kin/floor/KinFloor.ts", "Agent notice limit reached."],
  floor_not_granted: ["kin/floor/KinFloor.ts", "The floor is not granted."],
  floor_closed: ["kin/floor/KinFloor.ts", "The floor is closed."],
  conflict: ["kin/work/billMail/billSenders.ts", "This billing address has already changed."],
} satisfies Record<Exclude<Reason, "no_models">, readonly [string, string]>;

const specific: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = {
  "kin.work.subscribe": [
    ["kin/streamBehind.ts", "Too many changes waiting. Resume from the last received number."],
  ],
};

function fromSource(file: string, message: string, reason?: string) {
  const source = read(file);
  const hit = messagesWithin(source).find(
    (entry) =>
      entry.tag === "KinChatError" &&
      entry.message === message &&
      (reason === undefined || entry.reason === reason),
  );
  if (hit === undefined) throw new Error(`Refresh server message provenance: ${file}: ${message}`);
  return hit;
}

let indexed: Map<string, Array<SourceMessage>> | undefined;
function handlerMessages() {
  if (indexed !== undefined) return indexed;
  const methods = new Map<string, Array<SourceMessage>>();
  const work = "kin/work/rpcHandlers.ts";
  const disabled = fromSource(...reasons.disabled);
  const unavailable = fromSource(...reasons.unavailable);
  for (const file of NodeFS.globSync(["kin/**/rpcHandlers.ts", "ws.ts"], { cwd: server })) {
    const source = read(file);
    function visit(node: ts.Node) {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isStringLiteral(node.name) &&
        node.name.text.includes(".")
      ) {
        const method = node.name.text;
        const examples = messagesWithin(node.initializer);
        if (file === work) {
          const handler = node.initializer.getText();
          if (/\b(?:call|stream)\(/.test(handler)) {
            examples.push(disabled);
            if (/\bcall\(/.test(handler)) examples.push(unavailable);
          }
        }
        for (const [path, message] of specific[method] ?? [])
          examples.push(fromSource(path, message));
        if (examples.length > 0) methods.set(method, [...(methods.get(method) ?? []), ...examples]);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return (indexed = methods);
}

const noModels = () => {
  const file = "kin/lead/KinLeadProvision.ts";
  const source = read(file);
  const message = "This org has no agent to copy a model from. Pass --model.";
  const expected = `refuse("no_models", ${JSON.stringify(message)})`;
  const offset = source.text.indexOf(expected);
  if (offset < 0) throw new Error(`Refresh server message provenance: ${file}: ${message}`);
  return {
    tag: "KinChatError",
    reason: "no_models",
    message,
    source: `${file}:${source.getLineAndCharacterOfPosition(offset).line + 1}`,
  };
};

let reference: ReadonlyMap<string, SourceMessage> | undefined;
export function chatReasonMessages() {
  if (reference !== undefined) return reference;
  return (reference = new Map([
    ...Object.entries(reasons).map(
      ([reason, [file, message]]) => [reason, fromSource(file, message, reason)] as const,
    ),
    ["no_models", noModels()],
  ]));
}

export function messageExamples(method: string) {
  return handlerMessages().get(method) ?? [];
}

export function lintRuleMessage(rule: SimRule, methods: ReadonlyArray<string>) {
  const { action } = rule;
  if (
    action.kind !== "fail" ||
    typeof action.error !== "object" ||
    action.error === null ||
    !("_tag" in action.error) ||
    !("message" in action.error) ||
    typeof action.error.message !== "string"
  )
    return;
  const { _tag, message } = action.error;
  const reason = "reason" in action.error ? action.error.reason : undefined;
  const match = methodMatches(rule.match.method);
  for (const method of methods.filter((method) => match.test(method))) {
    if (
      !messageExamples(method).some(
        (entry) =>
          entry.tag === _tag &&
          entry.message === message &&
          (entry.reason === undefined || entry.reason === reason),
      )
    )
      throw new Error(
        `${rule.id} (${method}): no matching server message for ${String(_tag)}/${String(reason)}: ${JSON.stringify(message)}`,
      );
  }
}
