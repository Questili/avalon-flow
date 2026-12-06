import {
  AuthAdministrativeClientScopes,
  AuthKinChatScope,
  clientRpcRequiredScopes,
  kinAccessAllows,
  kinRpcAccess,
  kinOwnerLevel,
  sessionGrantsScope,
  WsRpcGroup,
} from "@t3tools/contracts";
import * as RpcSchema from "effect/rpc/RpcSchema";
import ts from "typescript-legacy";
import type { CatalogueEntry, Role } from "../types.ts";
import { builds, roles } from "./model.ts";
import {
  enclosingComponent,
  predicates,
  prop,
  textOf,
  type Predicate,
  type SourceReader,
} from "./source.ts";

const person = {
  owner: "owner",
  "co-owner": "co_owner",
  lead: "member",
  teammate: "member",
} as const;

/** A fixture role determines eligibility, not whether a particular record was shared. */
export function commandRoles(method: string): readonly Role[] | undefined {
  const access = kinRpcAccess(method);
  const required = clientRpcRequiredScopes(method, undefined);
  if (access === undefined && !required.length) return undefined;
  return roles.filter((role) => {
    const scopes = role === "owner" ? AuthAdministrativeClientScopes : [AuthKinChatScope];
    return (
      required.every((scope) =>
        sessionGrantsScope({ authenticated: true, permissions: scopes }, scope),
      ) &&
      (access === undefined || kinAccessAllows(person[role], access))
    );
  });
}

type Truth = boolean | undefined;

export function truth(node: ts.Expression, known: (node: ts.Expression) => Truth): Truth {
  const direct = known(node);
  if (direct !== undefined) return direct;
  if (ts.isParenthesizedExpression(node)) return truth(node.expression, known);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const v = truth(node.operand, known);
    return v === undefined ? undefined : !v;
  }
  if (ts.isBinaryExpression(node)) {
    const a = truth(node.left, known);
    const b = truth(node.right, known);
    if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
      return a === true || b === true ? true : a === false && b === false ? false : undefined;
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return a === false || b === false ? false : a === true && b === true ? true : undefined;
  }
}

const enabled = (conditions: readonly Predicate[], known: (node: ts.Expression) => Truth) =>
  conditions.every(({ condition, positive }) => {
    const value = truth(condition, known);
    return value === undefined || value === positive;
  });

function strings(node: ts.Node | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node)) return [node.text];
  return node.getChildren().flatMap(strings);
}

export function shippedWeb(reader: SourceReader) {
  const source = reader.source("apps/web/src/kin/kinNoCode.ts");
  const kept = strings(source?.named("KIN_KEEPS"));
  const coding = strings(source?.named("KIN_CODING_SETTINGS"));
  if (!kept.includes("/settings") || !coding.length)
    throw new Error("Cannot read web route policy");
  return (entry: CatalogueEntry) => {
    if (
      /\/components\/(?:cloud|clerk)\/|\/(?:LinkedEnvironmentsSettings|LinkSeveralEnvironments)\.tsx:/.test(
        entry.source,
      )
    )
      return false;
    if (/\/src\/kin\//.test(entry.source)) return true;
    if (/\/routes\/(?:kin\.invite|guest\.)/.test(entry.source)) return true;
    const settings = /\/routes\/_chat\.settings\.([\w-]+)\.tsx:/.exec(entry.source)?.[1];
    const route = settings
      ? `/settings/${settings}`
      : /\/routes\/_chat\.usage[.$]/.test(entry.source)
        ? "/usage"
        : /^\/[^\s›,?]*/.exec(entry.reach)?.[0]?.replace(/\/$/, "");
    return (
      route !== undefined &&
      !coding.includes(route) &&
      kept.some((root) => route === root || route.startsWith(root + "/"))
    );
  };
}

export function visibility(
  entry: CatalogueEntry,
  node: ts.Node | undefined,
  resolver: ReturnType<typeof import("./causes.ts").causes>,
  reader: SourceReader,
  web: ReturnType<typeof shippedWeb>,
) {
  const predicatesAt = node ? predicates(node) : [];
  const component = enclosingComponent(node);
  const gateInComponent =
    (component &&
      /\/KinMoneyHome\.tsx:/.test(entry.source) &&
      ["KinMoneyBank", "KinMoneyRecent", "KinMoneyPartners"].includes(component)) ||
    (component === "EntriesPage" && /\/KinMoneyPages\.tsx:/.test(entry.source))
      ? "kin.work.cash"
      : undefined;
  const updatedGate = predicatesAt.some(({ condition }) =>
    /^kinShowsUpdatedPage\(/.test(textOf(condition)),
  );
  const codingPanel =
    /\/SettingsPanels\.tsx:/.test(entry.source) &&
    component !== undefined &&
    /^(?:ChatSettingsPanel|DiffsSettingsPanel|DiffColorsSettingsRow|ThreadsSettingsPanel|ToolCallVisibilityRow)$/.test(
      component,
    );
  const kinWeb =
    !codingPanel && !/\/KinBills\.tsx:/.test(entry.source) && (updatedGate || web(entry));
  const buildsAt = builds.filter((build) => {
    if (entry.surface === "phone" && build !== "phone-kin-only") return false;
    if (entry.surface === "desktop" && build !== "desktop") return false;
    if (
      entry.surface === "web" &&
      (build === "phone-kin-only" || (build === "web-kin-only" && !kinWeb))
    )
      return false;
    return enabled(predicatesAt, (condition) => {
      if (/^kinShowsUpdatedPage\(/.test(textOf(condition))) return build === "web-kin-only";
      switch (textOf(condition)) {
        case "isElectron":
          return build === "desktop";
        case "KIN_WEB_ONLY":
          return build === "web-kin-only";
        case "KIN_ONLY":
          return build === "phone-kin-only";
        case "inCodingApp":
          return build !== "phone-kin-only";
        case "window.desktopBridge === undefined":
          return build !== "desktop";
        case "window.desktopBridge !== undefined":
          return build === "desktop";
        default:
          return undefined;
      }
    });
  });
  const product = entry.surface === "web" && !kinWeb ? "t3-coding" : "avalon-flow";
  const evidence = new Set<string>();
  const source = node && reader.source(node.getSourceFile().fileName);
  const ownerEvidence = new Set<string>();
  const ownerOnly = (role: Role, why: string) => {
    ownerEvidence.add(why);
    return kinOwnerLevel(person[role]);
  };
  const isMoney = /^(?:web\.money\.|phone\.money\.|phone\.place\.money\.)/.test(entry.id);
  const isMoneyRefusal =
    /onlyowner|(?:^|\.)refused$/.test(entry.id) &&
    /(?:KinWorkMoney|KinWorkScreen)\.tsx:/.test(entry.source);
  const isCompany = /\/(?:KinCompanyProfile|KinCompanyPage)\.tsx:/.test(entry.source);
  const visible = (
    product === "t3-coding" ? entry.roles.filter((role) => role === "owner") : entry.roles
  ).filter((role) => {
    const seen = new Set<ts.Node>();
    const allowed = (method: string) => {
      evidence.add(method);
      return commandRoles(method)?.includes(role);
    };
    function known(condition: ts.Expression): Truth {
      const term = textOf(condition);
      if (
        /^(?:props\.)?(?:ownerLevel|isOwnerLevel)$/.test(term) &&
        (!ts.isIdentifier(condition) || !source?.declaration(condition.text, condition))
      )
        return ownerOnly(role, "kinOwnerLevel");
      if (term === "isChatOnlySession()") return role !== "owner";
      if (term === "leads" && /\/KinWorkProjects\.tsx:/.test(entry.source) && role === "teammate") {
        ownerEvidence.add("server project-lead grant");
        return false;
      }
      if (
        /\.can\?*\.owner$|^can\.owner$/.test(term) &&
        /\/(?:KinWorkClients|KinClientScreen)\.tsx:/.test(entry.source)
      )
        return ownerOnly(role, "ownerClients.party can.owner");
      if (ts.isIdentifier(condition)) {
        const binding = source?.declaration(condition.text, condition);
        if (binding && ts.isExpression(binding) && !seen.has(binding)) {
          seen.add(binding);
          const value = truth(binding, known);
          seen.delete(binding);
          return value;
        }
      }
      if (ts.isCallExpression(condition)) {
        if (/^useKin(?:Is)?OwnerLevel(?:Known)?$/.test(textOf(condition.expression)))
          return ownerOnly(role, "kinOwnerLevel");
        if (
          ts.isPropertyAccessExpression(condition.expression) &&
          /^(?:permissionAtom|permissionStateAtom)$/.test(condition.expression.name.text)
        ) {
          const methods = resolver.methods([condition.expression.expression]);
          if (methods.length === 1) return allowed(methods[0]!);
        }
        if (textOf(condition.expression) === "useAtomValue" && condition.arguments[0])
          return truth(condition.arguments[0], known);
      }
      if (ts.isBinaryExpression(condition)) {
        const { left, right, operatorToken } = condition;
        if (
          ts.isStringLiteral(right) &&
          right.text === "refused" &&
          (operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
          ts.isIdentifier(left)
        ) {
          const binding = source?.declaration(left.text, left);
          if (
            binding &&
            ts.isCallExpression(binding) &&
            textOf(binding.expression) === "useKinGate" &&
            binding.arguments[0] &&
            truth(binding.arguments[0], known) === false
          )
            return operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken;
        }
      }
    }
    if (gateInComponent && allowed(gateInComponent) === false) return false;
    if (!enabled(predicatesAt, known)) return false;
    if (isMoneyRefusal) return !allowed("kin.money.subscribe");
    if (isMoney && /(?:KinMoneyAnswers|KinReceipts)\.tsx:/.test(entry.source))
      return Boolean(allowed("kin.money.subscribe"));
    if (isCompany && !/refused|onlyowner/i.test(entry.id))
      return Boolean(allowed("kin.work.companyProfile"));
    // The exported body has a wider read gate than the component that mounts it.
    if (
      component === "KinProjectHistorySheet" ||
      (entry.screen === "Project page" && /history/i.test(entry.id))
    )
      return ownerOnly(role, "ProjectPage history mount");
    return true;
  });
  const roleEvidence =
    product === "t3-coding"
      ? "Full session only: KinChatOnlyRoot routes teammate sessions out of the coding client."
      : evidence.size || ownerEvidence.size
        ? `Render gate: ${[
            ...(evidence.size
              ? [`client scopes and kinRpcAccess (${[...evidence].sort().join(", ")})`]
              : []),
            ...[...ownerEvidence].sort(),
          ].join("; ")}. Record and place grants still apply.`
        : "Enclosing render guard and screen entry policy. Record and place grants still apply.";
  return { builds: buildsAt, product, roles: visible, roleEvidence } as const;
}

export function failureKinds(method: string) {
  const contract = WsRpcGroup.requests.get(method);
  const result = new Set(["offline"]);
  if (contract === undefined) return result;
  const schema = contract.successSchema;
  const errors = [
    contract.errorSchema,
    ...(RpcSchema.isStreamSchema(schema) ? [schema.error] : []),
  ];
  if (errors.some((error) => JSON.stringify(error.ast).includes("KinChatError")))
    for (const variant of ["refused", "gone", "changed", "busy", "invalid"])
      if (
        !(
          /^kin\.work\.(?:cash|outlook|budgets|receipts|companyProfile)$/.test(method) &&
          ["changed", "invalid", "gone"].includes(variant)
        )
      )
        result.add(variant);
  if (errors.some((error) => JSON.stringify(error.ast).includes("EnvironmentAuthorizationError")))
    result.add("refused-device");
  return result;
}

export function failureCause(
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  consulted: readonly string[],
) {
  const cause = prop(node, "cause")?.initializer;
  if (
    cause === undefined ||
    (ts.isJsxExpression(cause) && /^(?:null|undefined)$/.test(cause.expression?.getText() ?? ""))
  )
    return new Set(["offline"]);
  const variants = new Set(["offline"]);
  for (const method of consulted) for (const kind of failureKinds(method)) variants.add(kind);
  const source = ts.isJsxExpression(cause) ? cause.expression?.getText() : undefined;
  const filtered =
    /(?:^|\W)state\.cause\b/.test(source ?? "") ||
    predicates(node).some(
      ({ condition, positive }) =>
        !positive && /_tag === "(?:refused|gone)"/.test(textOf(condition)),
    );
  if (filtered) for (const kind of ["refused", "refused-device", "gone"]) variants.delete(kind);
  return variants;
}
