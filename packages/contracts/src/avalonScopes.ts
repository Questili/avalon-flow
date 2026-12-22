import * as Schema from "effect/Schema";

import { AvalonChatId, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { AvalonRecordId } from "./avalonWork.ts";

/**
 * The five compartments everything in a company lives in. `private` is one person's alone, the
 * owner level kept out too; `owners` is the owner and co-owners; `dept` is a functional space
 * (finance, sales, docs…); `project` is a project's named people; `company` is everyone active.
 */
export const AvalonScopeKind = Schema.Literals(["private", "owners", "dept", "project", "company"]);
export type AvalonScopeKind = typeof AvalonScopeKind.Type;

const DEPT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A department's short name in its scope id: lower-case words joined by single hyphens. */
export const AvalonDeptSlug = Schema.String.check(
  Schema.isMaxLength(40),
  Schema.makeFilter((value: string) => DEPT_SLUG.test(value), { expected: "a department slug" }),
).pipe(Schema.brand("AvalonDeptSlug"));
export type AvalonDeptSlug = typeof AvalonDeptSlug.Type;

/** The departments every company starts with; each follows a place switch on a person. */
export const AVALON_DEFAULT_DEPTS = ["finance", "sales", "docs"] as const;
export type AvalonDefaultDept = (typeof AVALON_DEFAULT_DEPTS)[number];

export type AvalonScopeRef =
  | { readonly kind: "owners" }
  | { readonly kind: "company" }
  | { readonly kind: "private"; readonly personId: AvalonPersonId }
  | { readonly kind: "dept"; readonly slug: AvalonDeptSlug }
  | { readonly kind: "project"; readonly projectId: AvalonRecordId };

const decodePerson = Schema.decodeUnknownOption(AvalonPersonId);
const decodeProject = Schema.decodeUnknownOption(AvalonRecordId);
const decodeSlug = Schema.decodeUnknownOption(AvalonDeptSlug);

/**
 * What a scope id names, or `undefined` for anything that is not exactly one of the five forms.
 * A caller that can't parse an id treats it as a scope nobody is in.
 */
export const parseAvalonScopeId = (value: string): AvalonScopeRef | undefined => {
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

export const AvalonScopeId = Schema.String.check(
  Schema.makeFilter((value: string) => parseAvalonScopeId(value) !== undefined, {
    expected: "a scope id (owners, company, private:<person>, dept:<slug>, project:<project>)",
  }),
).pipe(Schema.brand("AvalonScopeId"));
export type AvalonScopeId = typeof AvalonScopeId.Type;

/** The one way to write a scope id. */
export const avalonScopeIdFor = (ref: AvalonScopeRef): AvalonScopeId => {
  switch (ref.kind) {
    case "owners":
    case "company":
      return AvalonScopeId.make(ref.kind);
    case "private":
      return AvalonScopeId.make(`private:${ref.personId}`);
    case "dept":
      return AvalonScopeId.make(`dept:${ref.slug}`);
    case "project":
      return AvalonScopeId.make(`project:${ref.projectId}`);
  }
};

export const AVALON_SCOPE_OWNERS = avalonScopeIdFor({ kind: "owners" });
export const AVALON_SCOPE_COMPANY = avalonScopeIdFor({ kind: "company" });
export const avalonDeptScopeId = (slug: string) =>
  avalonScopeIdFor({ kind: "dept", slug: AvalonDeptSlug.make(slug) });
export const avalonPrivateScopeId = (personId: AvalonPersonId) =>
  avalonScopeIdFor({ kind: "private", personId });
export const avalonProjectScopeId = (projectId: AvalonRecordId) =>
  avalonScopeIdFor({ kind: "project", projectId });

/** `admin` may move what is in the scope to another; `member` reads it. */
export const AvalonScopeRole = Schema.Literals(["admin", "member"]);
export type AvalonScopeRole = typeof AvalonScopeRole.Type;

export const AvalonScopeSummary = Schema.Struct({
  scopeId: AvalonScopeId,
  kind: AvalonScopeKind,
  label: Schema.String,
  /** The person, project or department slug the scope is for; null for owners and company. */
  refId: Schema.NullOr(Schema.String),
});
export type AvalonScopeSummary = typeof AvalonScopeSummary.Type;

/**
 * A person moves a chat to another scope, with their own tap: who reads what is said there, and
 * so what an agent may read to answer in it. An entry moves by what it is (shared, labelled, its
 * project or client), which Work's own screens change, so only a chat is moved this way.
 */
export const AvalonScopeTransferInput = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  scopeId: AvalonScopeId,
});
export type AvalonScopeTransferInput = typeof AvalonScopeTransferInput.Type;

export const AvalonScopeTransferResult = Schema.Struct({
  previousScopeId: AvalonScopeId,
  scopeId: AvalonScopeId,
  /** Someone who could not read it before can now, or could as the people in the two change. */
  widened: Schema.Boolean,
});
export type AvalonScopeTransferResult = typeof AvalonScopeTransferResult.Type;
