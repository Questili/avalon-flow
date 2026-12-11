import * as Schema from "effect/Schema";

import { KinChatId, KinOrgId, KinPersonId } from "./kinChat.ts";
import { KinRecordId } from "./kinWork.ts";

/**
 * The five compartments everything in a company lives in. `private` is one person's alone, the
 * owner level kept out too; `owners` is the owner and co-owners; `dept` is a functional space
 * (finance, sales, docs…); `project` is a project's named people; `company` is everyone active.
 */
export const KinScopeKind = Schema.Literals(["private", "owners", "dept", "project", "company"]);
export type KinScopeKind = typeof KinScopeKind.Type;

const DEPT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A department's short name in its scope id: lower-case words joined by single hyphens. */
export const KinDeptSlug = Schema.String.check(
  Schema.isMaxLength(40),
  Schema.makeFilter((value: string) => DEPT_SLUG.test(value), { expected: "a department slug" }),
).pipe(Schema.brand("KinDeptSlug"));
export type KinDeptSlug = typeof KinDeptSlug.Type;

/** The departments every company starts with; each follows a place switch on a person. */
export const KIN_DEFAULT_DEPTS = ["finance", "sales", "docs"] as const;
export type KinDefaultDept = (typeof KIN_DEFAULT_DEPTS)[number];

export type KinScopeRef =
  | { readonly kind: "owners" }
  | { readonly kind: "company" }
  | { readonly kind: "private"; readonly personId: KinPersonId }
  | { readonly kind: "dept"; readonly slug: KinDeptSlug }
  | { readonly kind: "project"; readonly projectId: KinRecordId };

const decodePerson = Schema.decodeUnknownOption(KinPersonId);
const decodeProject = Schema.decodeUnknownOption(KinRecordId);
const decodeSlug = Schema.decodeUnknownOption(KinDeptSlug);

/**
 * What a scope id names, or `undefined` for anything that is not exactly one of the five forms.
 * A caller that can't parse an id treats it as a scope nobody is in.
 */
export const parseKinScopeId = (value: string): KinScopeRef | undefined => {
  if (value === "owners" || value === "company") return { kind: value };
  const at = value.indexOf(":");
  if (at < 0) return undefined;
  const kind = value.slice(0, at);
  const ref = value.slice(at + 1);
  // No id holds a control character or a space: one cut short at a NUL would name someone else.
  if (/[\p{Cc}\s]/u.test(ref)) return undefined;
  if (kind === "private") {
    const personId = decodePerson(ref);
    return personId._tag === "Some" && personId.value === ref
      ? { kind, personId: personId.value }
      : undefined;
  }
  if (kind === "project") {
    const projectId = decodeProject(ref);
    return projectId._tag === "Some" && projectId.value === ref
      ? { kind, projectId: projectId.value }
      : undefined;
  }
  if (kind === "dept") {
    const slug = decodeSlug(ref);
    return slug._tag === "Some" ? { kind, slug: slug.value } : undefined;
  }
  return undefined;
};

export const KinScopeId = Schema.String.check(
  Schema.makeFilter((value: string) => parseKinScopeId(value) !== undefined, {
    expected: "a scope id (owners, company, private:<person>, dept:<slug>, project:<project>)",
  }),
).pipe(Schema.brand("KinScopeId"));
export type KinScopeId = typeof KinScopeId.Type;

/** The one way to write a scope id. */
export const kinScopeIdFor = (ref: KinScopeRef): KinScopeId => {
  switch (ref.kind) {
    case "owners":
    case "company":
      return KinScopeId.make(ref.kind);
    case "private":
      return KinScopeId.make(`private:${ref.personId}`);
    case "dept":
      return KinScopeId.make(`dept:${ref.slug}`);
    case "project":
      return KinScopeId.make(`project:${ref.projectId}`);
  }
};

export const KIN_SCOPE_OWNERS = kinScopeIdFor({ kind: "owners" });
export const KIN_SCOPE_COMPANY = kinScopeIdFor({ kind: "company" });
export const kinDeptScopeId = (slug: string) =>
  kinScopeIdFor({ kind: "dept", slug: KinDeptSlug.make(slug) });
export const kinPrivateScopeId = (personId: KinPersonId) =>
  kinScopeIdFor({ kind: "private", personId });
export const kinProjectScopeId = (projectId: KinRecordId) =>
  kinScopeIdFor({ kind: "project", projectId });

/** `admin` may move what is in the scope to another; `member` reads it. */
export const KinScopeRole = Schema.Literals(["admin", "member"]);
export type KinScopeRole = typeof KinScopeRole.Type;

export const KinScopeSummary = Schema.Struct({
  scopeId: KinScopeId,
  kind: KinScopeKind,
  label: Schema.String,
  /** The person, project or department slug the scope is for; null for owners and company. */
  refId: Schema.NullOr(Schema.String),
});
export type KinScopeSummary = typeof KinScopeSummary.Type;

/**
 * A person moves a chat to another scope, with their own tap: who reads what is said there, and
 * so what an agent may read to answer in it. An entry moves by what it is (shared, labelled, its
 * project or client), which Work's own screens change, so only a chat is moved this way.
 */
export const KinScopeTransferInput = Schema.Struct({
  orgId: KinOrgId,
  chatId: KinChatId,
  scopeId: KinScopeId,
});
export type KinScopeTransferInput = typeof KinScopeTransferInput.Type;

export const KinScopeTransferResult = Schema.Struct({
  previousScopeId: KinScopeId,
  scopeId: KinScopeId,
  /** Someone who could not read it before can now, or could as the people in the two change. */
  widened: Schema.Boolean,
});
export type KinScopeTransferResult = typeof KinScopeTransferResult.Type;
