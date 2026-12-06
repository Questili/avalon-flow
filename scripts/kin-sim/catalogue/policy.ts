import { kinAccessAllows, kinRpcAccess, WsRpcGroup } from "@t3tools/contracts";
import * as RpcSchema from "effect/rpc/RpcSchema";
import ts from "typescript-legacy";
import type { CatalogueEntry, Role } from "../types.ts";
import { builds, roles } from "./model.ts";
import { predicates, prop, textOf, type Predicate } from "./source.ts";

const person = {
  owner: "owner",
  "co-owner": "co_owner",
  lead: "member",
  teammate: "member",
} as const;

/** A fixture role determines eligibility, not whether a particular record was shared. */
export function commandRoles(method: string): readonly Role[] | undefined {
  const access = kinRpcAccess(method);
  return access === undefined
    ? undefined
    : roles.filter((role) => kinAccessAllows(person[role], access));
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

// These shared route families survive kinCodingLanding and kinSettingsShown.
const sharedWeb =
  /\/(?:kin\/|routes\/(?:_chat\.kin[.$]|kin\.invite|pair\.tsx|connect(?:-agent)?\.tsx|approve-agent|welcome\.tsx|_chat\.settings\.(?:appearance|about|company|kin-connections|approvals|check-ins)\.tsx)|components\/(?:settings\/(?:ThemeSettings|ThemeEditorPanel|ApprovalsSettings)|ConnectionStatusDot))/;
const alwaysFull = /\/KinBills\.tsx$/;

export function visibility(
  entry: CatalogueEntry,
  node: ts.Node | undefined,
  methods: readonly string[],
) {
  const predicatesAt = node ? predicates(node) : [];
  const updatedGate = predicatesAt.some(({ condition }) =>
    /^kinShowsUpdatedPage\(/.test(textOf(condition)),
  );
  const kinWeb = (updatedGate || sharedWeb.test(entry.source)) && !alwaysFull.test(entry.source);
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
  const permissionTest = predicatesAt.some((p) =>
    /permissionAtom|permissionStateAtom/.test(textOf(p.condition)),
  );
  const permission = permissionTest && methods.length === 1 ? commandRoles(methods[0]!) : undefined;
  const visible = (
    product === "t3-coding" ? entry.roles.filter((role) => role === "owner") : entry.roles
  ).filter((role) =>
    enabled(predicatesAt, (condition) => {
      const term = textOf(condition);
      if (/^(?:props\.)?(?:ownerLevel|isOwnerLevel)$/.test(term))
        return role === "owner" || role === "co-owner";
      if (term === "isChatOnlySession()") return role !== "owner";
      if (permission && /permissionAtom|permissionStateAtom/.test(term))
        return permission.includes(role);
    }),
  );
  const roleEvidence =
    product === "t3-coding"
      ? "Full session only: KinChatOnlyRoot routes teammate sessions out of the coding client."
      : permission !== undefined
        ? `Client permission gate and kinRpcAccess(${methods[0]}).`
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
    for (const variant of ["refused", "gone", "changed", "busy", "invalid"]) result.add(variant);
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
