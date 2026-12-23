import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonEngineArchived,
  AvalonEngineCard,
  AvalonEngineDraftView,
  AvalonEnginePeople,
  AvalonEngineVersion,
} from "@t3tools/contracts";

export const GOVERN_PARTS = [
  "people",
  "settings",
  "automations",
  "mail",
  "versions",
  "status",
] as const;
export type GovernPart = (typeof GOVERN_PARTS)[number];

/** The part a link names, or null for the list of all of them. */
export const parseGovernPart = (part: string | undefined): GovernPart | null =>
  GOVERN_PARTS.find((one) => one === part) ?? null;

export type GovernGapKind = "offline" | "loading" | "failed" | "device_refused" | "refused";

/** Why a govern section has nothing to show yet: offline beats loading/failed so it never hangs. */
export function governGapKind(
  state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>,
  online: boolean,
): GovernGapKind {
  if (!online && (state._tag === "loading" || state._tag === "failed")) return "offline";
  if (state._tag === "loading") return "loading";
  if (state._tag === "failed") return "failed";
  if (state._tag === "refused" && state.device === true) return "device_refused";
  return "refused";
}

export type GovernQuietNotice = "offline" | "read_only" | null;

export const governQuietNotice = (online: boolean, may: boolean): GovernQuietNotice =>
  !online ? "offline" : may ? null : "read_only";

export const governBlocked = (input: {
  readonly online: boolean;
  readonly may: boolean;
  readonly busy: boolean;
}): boolean => input.busy || !input.online || !input.may;

/** Which top-level surface `AvalonEngineManageScreen` draws: non-owner gate, live-archived clash, or tabs. */
export type GovernManageSurface =
  | { readonly _tag: "no_access" }
  | { readonly _tag: "archived"; readonly away: AvalonEngineArchived }
  | { readonly _tag: "manage" };

export function governManageSurface(input: {
  readonly owner: boolean;
  readonly spacesReady: boolean;
  readonly liveCard: AvalonEngineCard | undefined;
  readonly archivedCard: AvalonEngineArchived | undefined;
}): GovernManageSurface {
  if (!input.owner) return { _tag: "no_access" };
  if (input.spacesReady && input.liveCard === undefined && input.archivedCard !== undefined)
    return { _tag: "archived", away: input.archivedCard };
  return { _tag: "manage" };
}

/** What an owner sees on a gone/refused Space route once `archived` is checked. */
export type GovernGoneView =
  | { readonly _tag: "offline" }
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown }
  | { readonly _tag: "archived"; readonly away: AvalonEngineArchived }
  | { readonly _tag: "plain" };

export function governGoneArchiveState(input: {
  readonly archived: AvalonWorkReadState<{ readonly spaces: ReadonlyArray<AvalonEngineArchived> }>;
  readonly space: string;
  readonly online: boolean;
}): GovernGoneView {
  const { archived, space, online } = input;
  if (!online && (archived._tag === "loading" || archived._tag === "failed"))
    return { _tag: "offline" };
  if (archived._tag === "loading") return { _tag: "loading" };
  if (archived._tag === "failed") return { _tag: "failed", cause: archived.cause };
  if (archived._tag === "ready") {
    const away = archived.value.spaces.find((one) => one.space === space);
    if (away !== undefined) return { _tag: "archived", away };
  }
  return { _tag: "plain" };
}

export interface GovernMenuEntry {
  readonly id: string;
  /** Null opens the list of every part. */
  readonly part: GovernPart | null;
  readonly icon: "person.2" | "paintbrush" | "gearshape";
  readonly kind: "people" | "icon" | "manage";
}

/** What an owner's menu on a live Space offers: the two they come for most, then everything. */
export const governMenuEntries = (
  owner: boolean,
  space: Pick<AvalonEngineCard, "space"> | null,
): ReadonlyArray<GovernMenuEntry> =>
  !owner || space === null
    ? []
    : [
        { id: "govern:people", part: "people", icon: "person.2", kind: "people" },
        { id: "govern:icon", part: "settings", icon: "paintbrush", kind: "icon" },
        { id: "govern:manage", part: null, icon: "gearshape", kind: "manage" },
      ];

/** Whether anyone besides the owners has a role in this Space. */
export const governHeld = (read: AvalonEnginePeople): boolean =>
  read.roles.some((role) => role.everyone !== undefined || role.people.length > 0);

/** The Spaces these roles are given in, by name. */
export const governNames = (read: AvalonEnginePeople): ReadonlyArray<string> => [
  ...new Set(read.roles.flatMap((role) => role.in.map((part) => part.name))),
];

export type GovernVersionRowState = "live" | "same_as_live" | "can_go_back";

export function governVersionRowState(
  one: AvalonEngineVersion,
  live: AvalonEngineVersion | undefined,
): GovernVersionRowState {
  if (one.live) return "live";
  if (live?.backTo !== undefined && one.version === live.backTo) return "same_as_live";
  return "can_go_back";
}

/**
 * Matches the server's concurrent-draft refusal from `SpaceGovern.goBack` when another owner or
 * agent saved a draft while this screen was open.
 */
export const governIsDraftClash = (problem: string | null): boolean =>
  problem !== null && problem.includes("draft of this Space that isn't live yet");

export type GovernGoBackOutcome =
  | { readonly _tag: "open_draft"; readonly draftId: string }
  | { readonly _tag: "misfits"; readonly draft: AvalonEngineDraftView }
  | { readonly _tag: "failed" };

export function governGoBackOutcome(draft: AvalonEngineDraftView | null): GovernGoBackOutcome {
  if (draft === null) return { _tag: "failed" };
  if (draft.problems.length > 0) return { _tag: "misfits", draft };
  return { _tag: "open_draft", draftId: draft.draftId };
}

export type GovernBringBackOutcome =
  | { readonly _tag: "restored" }
  | { readonly _tag: "open_draft"; readonly draftId: string }
  | { readonly _tag: "failed" };

export function governBringBackOutcome(
  done:
    | { readonly _tag: "live"; readonly space: AvalonEngineCard }
    | { readonly _tag: "draft"; readonly draft: AvalonEngineDraftView }
    | null,
): GovernBringBackOutcome {
  if (done === null) return { _tag: "failed" };
  if (done._tag === "draft") return { _tag: "open_draft", draftId: done.draft.draftId };
  return { _tag: "restored" };
}

export const governBulletLines = (lead: string | null, items: ReadonlyArray<string>): string => {
  const bullets = items.map((line) => `• ${line}`);
  return lead === null ? bullets.join("\n") : [lead, ...bullets].join("\n\n");
};

export const governArchivedLines = (
  lead: string,
  away: AvalonEngineArchived,
  lines: {
    readonly getsBack: (person: string, role: string) => string;
    readonly allGetBack: (role: string) => string;
    readonly replacesDraft?: string;
  },
): string => {
  const items = [
    ...away.everyone.map(lines.allGetBack),
    ...away.people.map((one) => lines.getsBack(one.name, one.role)),
    ...(lines.replacesDraft === undefined ? [] : [lines.replacesDraft]),
  ];
  return items.length === 0 ? lead : governBulletLines(lead, items);
};
