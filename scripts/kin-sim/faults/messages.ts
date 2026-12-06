// @effect-diagnostics nodeBuiltinImport:off - checks authored fixture copy against the server source.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  AuthKinChatScope,
  authScopeRequiredResponse,
  KinChatError,
  kinRpcAccess,
} from "@t3tools/contracts";
import ts from "typescript-legacy";
import { deviceScopeError } from "./authorization.ts";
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
  "kin.docs.editSection": [
    [
      "kin/work/docs.ts",
      "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.",
    ],
  ],
  "kin.docs.get": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Docs for you."],
  ],
  "kin.docs.history": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Docs for you."],
  ],
  "kin.docs.list": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Docs for you."],
  ],
  "kin.docs.subscribe": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Docs for you."],
  ],
  "kin.files.get": [["kin/files/core.ts", "Avalon Flow couldn't find that file."]],
  "kin.files.list": [
    ["kin/files/rpcHandlers.ts", "Avalon Flow is unavailable."],
    ["kin/files/core.ts", "Avalon Flow couldn't find that file."],
  ],
  "kin.files.move": [["kin/files/core.ts", "Avalon Flow couldn't find that file."]],
  "kin.files.upload": [["kin/files/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.host.freeSpace": [["kin/host/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.host.restartHandled": [["kin/host/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.host.statusList": [
    ["kin/host/rpcHandlers.ts", "Avalon Flow is unavailable."],
    ["kin/host/rpcHandlers.ts", "No such org here."],
  ],
  "kin.memory.list": [["kin/memory/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.memory.restore": [["kin/memory/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.memory.setTeamMemory": [["kin/memory/rpcHandlers.ts", "Avalon Flow is unavailable."]],
  "kin.scheduled.get": [
    [
      "kin/scheduled/KinScheduled.ts",
      "Avalon Flow couldn't open or change Scheduled. Try again in a moment.",
    ],
    ["kin/scheduled/KinScheduled.ts", "Avalon Flow couldn't find that scheduled item."],
  ],
  "kin.scheduled.list": [
    [
      "kin/scheduled/KinScheduled.ts",
      "Avalon Flow couldn't open or change Scheduled. Try again in a moment.",
    ],
  ],
  "kin.scheduled.runNow": [
    ["kin/scheduled/KinScheduled.ts", "Avalon Flow couldn't find that scheduled item."],
  ],
  "kin.visuals.hosts.allow": [
    [
      "kin/chat/KinVisualHosts.ts",
      "Enter a host name such as tiles.example.com: no address, port or path.",
    ],
  ],
  "kin.why.turns": [
    ["kin/why/rpcHandlers.ts", "Avalon Flow is unavailable."],
    ["kin/why/rpcHandlers.ts", "No such org here."],
  ],
  "kin.work.party": [
    ["kin/work/ownerClients.ts", "Only the owner or a co-owner can open Clients for you."],
  ],
  "kin.work.setDealStages": [
    ["kin/work/deals.ts", "Someone changed the stages since you opened them. Look again."],
  ],
  "kin.work.subscribe": [
    ["kin/streamBehind.ts", "Too many changes waiting. Resume from the last received number."],
  ],
};

const serviceHelpers = {
  "kin.work.deal": [
    "kin/work/deals.ts",
    'refused("Deals are for the owner, co-owners and teammates with Clients on.")',
    "not_allowed",
    "Deals are for the owner, co-owners and teammates with Clients on.",
  ],
  "kin.work.deals": [
    "kin/work/deals.ts",
    'refused("Deals are for the owner, co-owners and teammates with Clients on.")',
    "not_allowed",
    "Deals are for the owner, co-owners and teammates with Clients on.",
  ],
  "kin.memory.list": [
    "kin/memory/MemoryChanges.ts",
    'refused("not_found", "Avalon Flow record not found.")',
    "not_found",
    "Avalon Flow record not found.",
  ],
} as const;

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
  const examples = handlerMessages().get(method) ?? [];
  const helper = serviceHelpers[method as keyof typeof serviceHelpers];
  if (!helper) return examples;
  const [file, call, reason, message] = helper;
  const source = read(file);
  const offset = source.text.indexOf(call);
  if (offset < 0) throw new Error(`Refresh server message provenance: ${file}: ${message}`);
  return [
    ...examples,
    {
      tag: "KinChatError",
      reason,
      message,
      source: `${file}:${source.getLineAndCharacterOfPosition(offset).line + 1}`,
    },
  ];
}

function ownerLevelRefusal() {
  const file = "kin/refusalWords.ts";
  const copy = /ownerOnly: "([^"]+)"/.exec(read(file).text)?.[1];
  if (
    copy === undefined ||
    !read("kin/rpcHandlers.ts").text.includes("refusal(REFUSAL_WORDS.ownerOnly)")
  )
    throw new Error(`Refresh server message provenance: ${file}`);
  return copy;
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
    if (_tag === "EnvironmentAuthorizationError") {
      const scopeFailure = deviceScopeError(method);
      const roleRefusal = kinRpcAccess(method);
      const expected =
        scopeFailure && message === scopeFailure.message
          ? scopeFailure
          : roleRefusal !== undefined && roleRefusal !== "person" && message === ownerLevelRefusal()
            ? authScopeRequiredResponse(AuthKinChatScope)
            : undefined;
      if (
        expected === scopeFailure &&
        expected &&
        !read("auth/RpcAuthorization.ts").text.includes(
          "`The authenticated token is missing required scope: ${requiredScope}.`",
        )
      )
        throw new Error("Refresh server message provenance: auth/RpcAuthorization.ts");
      if (
        expected &&
        "requiredScope" in action.error &&
        "requiredPermission" in action.error &&
        action.error.requiredScope === expected.requiredScope &&
        action.error.requiredPermission === expected.requiredPermission
      )
        continue;
    }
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
