import type { KinOrgId, KinPersonId, KinRecordDetail } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { readCompanySettings } from "../companySettings/KinCompanySettings.ts";
import { kindOfId } from "../spaceEngine/engine.ts";
import type { CKind } from "../spaceEngine/lang.ts";
import {
  isRowDone,
  recordTitle,
  resolveRecordRef,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import type { Who } from "../spaceEngine/types.ts";

type LinkViewer =
  | { readonly _tag: "ownerLevel" }
  | { readonly _tag: "people"; readonly people: ReadonlyArray<KinPersonId> };

const words = (text: string): ReadonlyArray<string> =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

export function matchRecordTitle(
  text: string,
  candidate: { readonly id: string; readonly title: string },
) {
  const lower = text.toLowerCase();
  if (lower.includes(candidate.id.toLowerCase())) return "clear" as const;
  const goal = words(candidate.title);
  const parts = words(text);
  const phrase =
    goal.length > 0 && (" " + parts.join(" ") + " ").includes(" " + goal.join(" ") + " ");
  if (phrase && goal.length >= 2 && goal.join("").length >= 7) return "clear" as const;
  const shared = new Set(goal.filter((word) => word.length >= 3 && parts.includes(word)));
  return phrase || shared.size >= 2 ? ("likely" as const) : null;
}

/**
 * Finds the first link field on `source` targeting a kind `target` that shares a parent link field
 * targeting `parentKind` (discovered purely from the company's Space definitions, never by kind name).
 */
const findScopedLink = (
  kinds: Readonly<Record<string, CKind>>,
  parentKind: string,
  sourceKind?: string,
) => {
  for (const kind of Object.values(kinds)) {
    if (sourceKind !== undefined && kind.name !== sourceKind) continue;
    const parentLink = Object.values(kind.fields).find(
      (field) => field.ty.t === "link" && field.ty.to === parentKind,
    );
    if (parentLink === undefined) continue;
    for (const field of Object.values(kind.fields)) {
      if (field.ty.t !== "link" || field.ty.to === parentKind) continue;
      const target = kinds[field.ty.to];
      if (target === undefined) continue;
      const targetParentLink = Object.values(target.fields).find(
        (one) => one.ty.t === "link" && one.ty.to === parentKind,
      );
      if (targetParentLink !== undefined) {
        return {
          source: kind,
          linkField: field.name,
          target,
          targetParentField: targetParentLink.name,
          sourceParentField: parentLink.name,
        };
      }
    }
  }
  return undefined;
};

const viewerWho = Effect.fn("KinLinkMatching.viewerWho")(function* (
  orgId: KinOrgId,
  viewer: LinkViewer,
) {
  if (viewer._tag === "ownerLevel") return systemWho();
  const first = viewer.people[0];
  return first === undefined
    ? ({ id: "", owner: false, roles: [] } satisfies Who)
    : yield* whoFor(orgId, first);
});

/**
 * Auto-matches a fresh Space record to an unfinished sibling target in the same parent scope
 * when `milestoneLinking === "automatic"` and there is exactly one clear title/id match.
 */
export const automaticLinkMatch = Effect.fn("KinWork.automaticLinkMatch")(function* (input: {
  readonly orgId: KinOrgId;
  readonly targetKind: string;
  readonly scopeField: string;
  readonly scopeId: string;
  readonly title: string;
}) {
  if ((yield* readCompanySettings(input.orgId)).current.values.milestoneLinking !== "automatic") {
    return undefined;
  }
  const store = yield* spaceStore();
  const company = yield* store.company(input.orgId);
  const cKind = company.c.kinds[input.targetKind];
  if (cKind === undefined) return undefined;
  const page = yield* store.list(input.orgId, systemWho(), {
    kind: input.targetKind,
    linked: { field: input.scopeField, to: input.scopeId },
    size: 101,
  });
  if (page === undefined || page.rows.length > 100) return undefined;
  const open = page.rows
    .filter((row) => !isRowDone(cKind, row))
    .map((row) => ({ id: row.id, title: recordTitle(cKind, row) }));
  const matches = open.filter((candidate) => matchRecordTitle(input.title, candidate) === "clear");
  return matches.length === 1 ? matches[0]?.id : undefined;
});

/** Only a fresh record can be auto-linked. An unlink or a later edit is never undone by matching. */
export const automaticMilestone = Effect.fn("KinWork.automaticMilestone")(function* (
  orgId: KinOrgId,
  scopeId: string,
  title: string,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const parentRef = yield* resolveRecordRef(orgId, scopeId, company);
  if (parentRef === undefined) return undefined;
  const scoped = findScopedLink(company.c.kinds, parentRef.kind);
  if (scoped === undefined) return undefined;
  return yield* automaticLinkMatch({
    orgId,
    targetKind: scoped.target.name,
    scopeField: scoped.targetParentField,
    scopeId: parentRef.id,
    title,
  });
});

/** Suggests candidate records to link on `linkField` (viewer-scoped through `SpaceRecords`). */
export const linkChoices = Effect.fn("KinWork.linkChoices")(function* (input: {
  readonly orgId: KinOrgId;
  readonly who: Who;
  readonly id: string;
  readonly linkField: string;
}) {
  const store = yield* spaceStore();
  const company = yield* store.company(input.orgId);
  const ref = yield* resolveRecordRef(input.orgId, input.id, company);
  if (ref === undefined) return [];
  const row = yield* store.record(input.orgId, input.who, ref.id);
  if (row === undefined) return [];
  const field = ref.cKind.fields[input.linkField];
  if (field === undefined || field.ty.t !== "link") return [];
  const target = company.c.kinds[field.ty.to];
  if (target === undefined) return [];

  // Narrow by shared parent link when both kinds link to the same parent kind.
  let linked: { readonly field: string; readonly to: string } | undefined;
  for (const ownField of Object.values(ref.cKind.fields)) {
    if (ownField.ty.t !== "link" || ownField.name === input.linkField) continue;
    const parentTo = ownField.ty.to;
    const parentVal = row.cells[ownField.name];
    if (typeof parentVal !== "string") continue;
    const targetParent = Object.values(target.fields).find(
      (one) => one.ty.t === "link" && one.ty.to === parentTo,
    );
    if (targetParent !== undefined) {
      linked = { field: targetParent.name, to: parentVal };
      break;
    }
  }

  const current = row.cells[input.linkField];
  const page = yield* store.list(input.orgId, input.who, {
    kind: target.name,
    ...(linked === undefined ? {} : { linked }),
    size: 100,
  });
  if (page === undefined || page.rows.length === 0) return [];
  const candidates = page.rows.filter(
    (candidate) => !isRowDone(target, candidate) && candidate.id !== current,
  );
  if (candidates.length === 0) return [];
  const suggest =
    current == null &&
    (yield* readCompanySettings(input.orgId)).current.values.milestoneLinking !== "manual";
  const myTitle = recordTitle(ref.cKind, row);
  return candidates
    .map((candidate) => {
      const title = recordTitle(target, candidate);
      return {
        key: candidate.id,
        title,
        rev: candidate.rev,
        suggested: suggest && matchRecordTitle(myTitle, { id: candidate.id, title }) !== null,
      };
    })
    .sort((a, b) => Number(b.suggested) - Number(a.suggested));
});

export const milestoneChoices = Effect.fn("KinWork.milestoneChoices")(function* (
  row: { readonly orgId: string; readonly recordId: string; readonly projectId: string | null },
  viewer: LinkViewer,
) {
  const orgId = row.orgId as KinOrgId;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const ref = yield* resolveRecordRef(orgId, row.recordId, company);
  if (ref === undefined) return [];
  const who = yield* viewerWho(orgId, viewer);
  const parentKind = row.projectId === null ? undefined : kindOfId(row.projectId);
  const scoped =
    parentKind === undefined ? undefined : findScopedLink(company.c.kinds, parentKind, ref.kind);
  if (scoped === undefined) return [];
  return yield* linkChoices({
    orgId,
    who,
    id: ref.id,
    linkField: scoped.linkField,
  });
});

/** Filters record link history entries so links pointing at records the viewer can't open are hidden. */
export const visibleMilestoneHistory = Effect.fn("KinWork.visibleMilestoneHistory")(function* (
  detail: KinRecordDetail,
  viewer: LinkViewer,
) {
  const orgId = detail.orgId as KinOrgId;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const ref = yield* resolveRecordRef(orgId, detail.recordId, company);
  const linkFieldNames = new Set(
    ref === undefined
      ? ["milestone"]
      : Object.values(ref.cKind.fields)
          .filter((field) => field.ty.t === "link" || field.ty.t === "links")
          .map((field) => field.name),
  );
  const ids = new Set(
    detail.changes.flatMap((change) =>
      change.fields.flatMap((field) =>
        linkFieldNames.has(field.field)
          ? [field.from, field.to].filter((value): value is string => value !== null)
          : [],
      ),
    ),
  );
  if (ids.size === 0) return detail;
  const who = yield* viewerWho(orgId, viewer);
  const visible = yield* store.titles(orgId, who, [...ids]);
  return {
    ...detail,
    changes: detail.changes.flatMap((change) => {
      const fields = change.fields.filter(
        (field) =>
          !linkFieldNames.has(field.field) ||
          ((field.from === null || visible.has(field.from)) &&
            (field.to === null || visible.has(field.to))),
      );
      return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
    }),
  };
});
