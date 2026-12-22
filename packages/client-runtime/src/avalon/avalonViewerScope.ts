import { avalonOwnerLevel, type AvalonAccessMeResult } from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

/**
 * What part of the company a viewer is looking at. The owner and co-owners see everything, so an
 * empty place means nothing is there. Anyone else sees what is shared with them, so an empty place
 * only means nothing they can see, and the words have to say so.
 */
export interface AvalonViewerScope {
  readonly all: boolean;
  /** Can see Money: the figures shared with the team. Leading a project opens no money. */
  readonly money: boolean;
}

export const AVALON_SCOPE_ALL: AvalonViewerScope = { all: true, money: true };

/** Until the host says who the viewer is, words stay as for a teammate: never overclaim. */
export function avalonViewerScope(
  me: Pick<AvalonAccessMeResult, "access" | "places"> | null | undefined,
): AvalonViewerScope {
  if (me != null && avalonOwnerLevel(me.access)) return AVALON_SCOPE_ALL;
  return { all: false, money: me?.places?.money === true };
}

export type AvalonScopedPlace = "money" | "clients" | "projects" | "docs" | "tasks" | "search";

/** One line under a place's title saying what a teammate is looking at; null for the owner level. */
export function avalonScopeNote(
  place: AvalonScopedPlace,
  scope: AvalonViewerScope,
  resolve: M = mSource,
): string | null {
  if (scope.all) return null;
  switch (place) {
    case "money":
      // Can see Money also shows their projects' money; leading a project alone opens none.
      return scope.money
        ? resolve(msg("Figures shared with you and from your projects."))
        : resolve(msg("Only figures shared with the team."));
    case "clients":
    case "projects":
      return "Only what you can see. Private clients don't show here.";
    case "docs":
      return "Company docs and your projects' docs. Private ones don't show here.";
    case "tasks":
      return "Your tasks, your projects' and the team's.";
    case "search":
      return "Search finds only what you can see.";
  }
}

/**
 * What an empty place says to someone who sees only part of it: "nothing you can see", and who
 * can change that. Null for the owner level, whose place's own words ("No clients yet") are true.
 */
export function avalonNothingShown(
  place: AvalonScopedPlace,
  scope: AvalonViewerScope,
  resolve: M = mSource,
): { readonly title: string; readonly detail: string } | null {
  if (scope.all) return null;
  switch (place) {
    case "money":
      return {
        title: resolve(msg("Nothing here")),
        detail: scope.money
          ? resolve(msg("Figures shared with you or from your projects show here."))
          : resolve(
              msg(
                "An owner shares invoices, payments and expenses with the team. None are shared yet.",
              ),
            ),
      };
    case "clients":
      return {
        title: "No clients you can see",
        detail:
          "Clients show here when you work on one of their projects, or when they're not private.",
      };
    case "projects":
      return {
        title: "No projects you can see",
        detail: "Projects you're on, and the team's, show here.",
      };
    case "docs":
      return {
        title: "No docs you can see",
        detail: "Company docs and your projects' docs show here. Private ones stay with the owner.",
      };
    case "tasks":
      return {
        title: "Nothing you can see",
        detail: "Tasks you hold, made or gave, your projects' and the team's show here.",
      };
    case "search":
      return {
        title: "Nothing you can see matches",
        detail: "Search finds only what you can see. Try other words.",
      };
  }
}

/**
 * Money's empty page below the owner level. Someone keeping the books reads the whole ledger but
 * its labelled entries and bank rows, so an empty page there is not "nothing tracked".
 */
export function avalonMoneyNothingShown(
  scope: AvalonViewerScope,
  keepsBooks: boolean,
  resolve: M = mSource,
): { readonly title: string; readonly detail: string } | null {
  if (scope.all || !keepsBooks) return avalonNothingShown("money", scope, resolve);
  return {
    title: resolve(msg("Nothing to show yet")),
    detail: resolve(msg("Labelled entries and bank rows stay with the owners.")),
  };
}

/** "Nobody owes you anything right now" is a fact only for the owner level. */
export function avalonNothingOwed(scope: AvalonViewerScope): string {
  return scope.all
    ? "Nobody owes you anything right now."
    : "Nothing owed is shared with you. An owner decides what the team sees.";
}
