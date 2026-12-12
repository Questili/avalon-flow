// oxlint-disable effecttsgo/node-builtin-import -- checks authored fixture copy against the server source.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  AuthKinChatScope,
  authScopeRequiredResponse,
  type KinChatError,
  kinRpcAccess,
} from "@t3tools/contracts";
import ts from "typescript-legacy";
import { ROOT } from "../../kin-verify/instance.ts";
import type { SimRule } from "../types.ts";
import { methodMatches } from "../core/rules.ts";
import { deviceScopeFailure } from "./authorization.ts";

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

const refusalWord = (name: string) => {
  const source = read("kin/refusalWords.ts");
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name: id, initializer } of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(id) &&
        id.text === "REFUSAL_WORDS" &&
        initializer &&
        ts.isAsExpression(initializer) &&
        ts.isObjectLiteralExpression(initializer.expression)
      )
        return text(property(initializer.expression, name));
    }
  }
};
const ownerOnlyWork = refusalWord("ownerOnlyWork");
if (ownerOnlyWork === undefined) throw new Error("Missing Work refusal provenance");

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
        const messageNode = property(input, "message");
        const sourceFile = node.getSourceFile();
        const constant =
          messageNode !== undefined && ts.isIdentifier(messageNode)
            ? sourceFile.statements
                .flatMap((statement) =>
                  ts.isVariableStatement(statement)
                    ? statement.declarationList.declarations.filter(
                        (declaration) =>
                          ts.isIdentifier(declaration.name) &&
                          declaration.name.text === messageNode.text,
                      )
                    : [],
                )
                .at(0)?.initializer
            : undefined;
        const message =
          text(messageNode) ??
          text(constant) ??
          (messageNode !== undefined &&
          ts.isPropertyAccessExpression(messageNode) &&
          ts.isIdentifier(messageNode.expression) &&
          messageNode.expression.text === "REFUSAL_WORDS"
            ? refusalWord(messageNode.name.text)
            : undefined);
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
  not_allowed: [
    "kin/chat/KinGroups.ts",
    "Only the person who runs this group, or the owner or a co-owner in it, can change it.",
  ],
  widget_changed: ["kin/questions/KinAsks.ts", "This card changed. Look again."],
  use_approvals: ["kin/chat/KinChatService.ts", "Use the signed approvals service."],
  invalid_state: ["kin/work/ownerDocs.ts", "That page cursor is stale."],
  limit: ["kin/floor/KinFloor.ts", "Agent notice limit reached."],
  floor_not_granted: ["kin/floor/KinFloor.ts", "The floor is not granted."],
  floor_closed: ["kin/floor/KinFloor.ts", "The floor is closed."],
  conflict: ["kin/work/billMail/billSenders.ts", "This billing address has already changed."],
} satisfies Record<Exclude<Reason, "no_models">, readonly [string, string]>;

const unavailableCopy = "Avalon Flow is unavailable.";
const chatService = "kin/chat/KinChatService.ts";
const recordRows = "kin/work/recordRows.ts";
const workUnavailable = [recordRows, "Work is unavailable right now. Try again."] as const;
const connectionService = "kin/connections/ConnectionsService.ts";
const connectionUnavailable = [connectionService, "Avalon Flow is unavailable.", "fail"] as const;
const watchMissing = ["kin/watches/readRpcs.ts", "No such company here."] as const;
const chatMissing = [chatService, "Avalon Flow record not found."] as const;
const chatRefused = [chatService, "Chat operation not allowed."] as const;
const specific: Readonly<Record<string, ReadonlyArray<readonly [string, string, string?]>>> = {
  "kin.org.setTeamAgent": [["kin/people/rpcHandlers.ts", unavailableCopy]],
  "kin.billSenders.list": [["kin/work/billMail/rpcHandlers.ts", "No such org here."]],
  "kin.work.matchPartner": [
    [
      "kin/work/partnersOwed.ts",
      "New expenses arrived since you opened this. Nothing was changed; look again.",
    ],
  ],
  "kin.memory.saveRules": [
    [
      "kin/memory/MemoryWriter.ts",
      "Standing rules changed since you opened them.",
      "@KinMemoryRulesChanged",
    ],
  ],
  "kin.widgets.act": [
    ["kin/questions/KinAsks.ts", "This card changed or was answered. Look at it again."],
  ],
  "kin.asks.get": [["kin/questions/KinAsks.ts", "Avalon Flow record not found."]],
  "kin.people.linkDevice": [
    ["kin/people/KinPeople.ts", "The owner links devices from Settings, Sharing & access."],
  ],
  "kin.budget.set": [["kin/lead/KinBudget.ts", "Avalon Flow budget operation not allowed."]],
  "kin.work.lists": [[recordRows, ownerOnlyWork]],
  "kin.work.cash": [[recordRows, ownerOnlyWork]],
  "kin.work.companyProfile": [[recordRows, ownerOnlyWork]],
  "kin.money.subscribe": [[recordRows, ownerOnlyWork]],
  "kin.work.dates": [[recordRows, ownerOnlyWork]],
  "kin.work.list": [[recordRows, ownerOnlyWork]],
  "kin.work.files": [[recordRows, ownerOnlyWork]],
  "kin.work.deals": [
    ["kin/work/ownerClients.ts", "Only the owner or a co-owner can open Clients for you."],
  ],
  "kin.work.parties": [
    workUnavailable,
    ["kin/work/ownerClients.ts", "Only the owner or a co-owner can open Clients for you."],
  ],
  "kin.work.projects": [
    workUnavailable,
    ["kin/work/ownerClients.ts", "Only the owner or a co-owner can open Clients for you."],
  ],
  "kin.work.project": [workUnavailable, [recordRows, ownerOnlyWork]],
  "kin.chat.subscribe": [chatMissing],
  "kin.chats.subscribe": [chatMissing],
  "kin.chat.history": [chatMissing],
  "kin.messages.send": [chatRefused, chatMissing],
  "kin.chats.createDirect": [chatRefused, chatMissing],
  "kin.groups.rename": [["kin/chat/KinGroups.ts", "A group needs a name.", "invalid"]],
  "kin.groups.create": [
    ["kin/chat/KinGroups.ts", "A group needs a name.", "invalid"],
    [
      "kin/chat/KinGroups.ts",
      "Someone in this group can't message them here, so they can't be in it together.",
    ],
  ],
  "kin.chat.pin": [
    ["kin/chat/pins.ts", "Not everyone in this chat can see this, so it can't be pinned here."],
  ],
  "kin.connections.get": [
    [connectionService, "Avalon Flow couldn't find that connection.", "fail"],
    connectionUnavailable,
  ],
  "kin.connections.list": [connectionUnavailable],
  "kin.connections.add": [connectionUnavailable],
  "kin.connections.calls": [connectionUnavailable],
  "kin.connections.mine": [connectionUnavailable],
  "kin.connections.mineSignInStart": [connectionUnavailable],
  "kin.connections.signInStart": [connectionUnavailable],
  "kin.connections.signInFinish": [connectionUnavailable],
  "kin.connections.setSignInClient": [connectionUnavailable],
  "kin.connections.remove": [connectionUnavailable],
  "kin.connections.update": [connectionUnavailable],
  "kin.connections.setKey": [connectionUnavailable],
  "kin.connections.acceptToolChanges": [connectionUnavailable],
  "kin.connections.mineRemove": [connectionUnavailable],
  "kin.watches.list": [watchMissing],
  "kin.watches.log": [watchMissing],
  "kin.watches.look": [watchMissing],
  "kin.bills.list": [
    [recordRows, ownerOnlyWork],
    ["kin/work/bills.ts", "No such bill."],
  ],
  "kin.work.party": [
    workUnavailable,
    ["kin/work/ownerClients.ts", "Only the owner or a co-owner can open Clients for you."],
  ],
  "kin.docs.editSection": [
    [
      "kin/work/docs.ts",
      "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.",
    ],
  ],
  "kin.docs.get": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Files for you."],
  ],
  "kin.docs.history": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Files for you."],
  ],
  "kin.docs.list": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Files for you."],
  ],
  "kin.docs.subscribe": [
    ["kin/work/ownerDocs.ts", "Only the owner or a co-owner can open Files for you."],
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
  "kin.work.setDealStages": [
    ["kin/work/deals.ts", "Someone changed the stages since you opened them. Look again."],
  ],
  "kin.work.subscribe": [
    ["kin/streamBehind.ts", "Too many changes waiting. Resume from the last received number."],
  ],
};

const disabledCopy = "Avalon Flow is not running on this host.";
// A wrapper is only evidence for handlers that actually call it, not for the entire error union.
const wrappers = [
  [
    "kin/chat/rpcHandlers.ts",
    /\b(?:services|viewer)\b|\b(?:group|pins|visualHosts|setLeadPaused)\(/,
    [disabledCopy, unavailableCopy],
  ],
  ["kin/people/rpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/watches/rpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/work/billMail/rpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/work/statements/bankSenderRpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/memory/rpcHandlers.ts", /Effect.catchDefect\(defect\)/, [unavailableCopy]],
  ["kin/recommend/rpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/tasksKey/rpcHandlers.ts", /\brun\(/, [unavailableCopy]],
  ["kin/shell/rpcHandlers.ts", /yield\* unavailable/, [unavailableCopy]],
  ["kin/social/rpcHandlers.ts", /\bcall\(/, [disabledCopy]],
  ["kin/pictures/rpcHandlers.ts", /\bcall\(/, [disabledCopy]],
  ["kin/arrivals/rpcHandlers.ts", /\bcall\(/, [disabledCopy]],
  [
    "kin/connections/rpcHandlers.ts",
    /\b(?:call|github|watching)\(|yield\* disabled/,
    [disabledCopy],
  ],
  ["kin/appRequirement.ts", /Effect.fail\(unavailable\)/, [unavailableCopy]],
] as const;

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

function fromCall(file: string, helper: string, message: string): SourceMessage {
  const source = read(file);
  let hit: SourceMessage | undefined;
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === helper &&
      text(node.arguments[helper === "fail" ? 1 : 0]) === message
    ) {
      const reason = helper === "invalid" ? "invalid_state" : text(node.arguments[0]);
      if (reason !== undefined)
        hit = {
          tag: "KinChatError",
          reason,
          message,
          source: `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
        };
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (hit === undefined) throw new Error(`Refresh server message provenance: ${file}: ${message}`);
  return hit;
}

function fromSource(file: string, message: string, reason?: string, tag = "KinChatError") {
  const source = read(file);
  const hit = messagesWithin(source).find(
    (entry) =>
      entry.tag === tag &&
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
  for (const file of NodeFS.globSync(
    [
      "kin/**/rpcHandlers.ts",
      "kin/work/statements/bankSenderRpcHandlers.ts",
      "kin/appRequirement.ts",
      "ws.ts",
    ],
    { cwd: server },
  )) {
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
        const handler = node.initializer.getText();
        for (const [path, call, copies] of wrappers) {
          if (file === path && call.test(handler)) {
            for (const message of copies) examples.push(fromSource(path, message));
          }
        }
        for (const [path, message, helper] of specific[method] ?? [])
          examples.push(
            helper === undefined
              ? fromSource(path, message)
              : helper.startsWith("@")
                ? fromSource(path, message, undefined, helper.slice(1))
                : fromCall(path, helper, message),
          );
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
    if (
      _tag === "KinMemoryRulesTooLarge" &&
      (method === "kin.memory.readRules" || method === "kin.memory.saveRules") &&
      "sizeBytes" in action.error &&
      typeof action.error.sizeBytes === "number" &&
      "maxBytes" in action.error &&
      action.error.maxBytes === 262_144 &&
      action.error.sizeBytes > action.error.maxBytes &&
      read("kin/memory/Memory.ts").text.includes("maxBlobBytes = 256 * 1024;") &&
      read("kin/memory/MemoryWriter.ts").text.includes(
        "`The saved standing rules are ${sizeBytes} bytes, above the ${maxBlobBytes}-byte limit; replace them with a shorter rulebook.`",
      ) &&
      message ===
        `The saved standing rules are ${action.error.sizeBytes} bytes, above the ${action.error.maxBytes}-byte limit; replace them with a shorter rulebook.`
    )
      continue;
    if (_tag === "EnvironmentAuthorizationError") {
      const scopeFailure = deviceScopeFailure(method);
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
