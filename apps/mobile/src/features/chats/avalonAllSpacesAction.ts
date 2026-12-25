import type { AvalonSpacePlace } from "@t3tools/client-runtime/avalon/engine/places";

import { avalonPhoneSpaceId, type AvalonPhoneDockTab } from "./avalonPhoneDock";
import { isAvalonHomeTarget, type AvalonHomeTabScope } from "./state/avalonHomeTab";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonAllSpacesTabAction =
  | {
      readonly kind: "homeTab";
      readonly scope: AvalonHomeTabScope;
      readonly tab: AvalonPhoneDockTab;
    }
  | { readonly kind: "engine"; readonly target: AvalonWorkTarget; readonly space: string }
  | { readonly kind: "files"; readonly target: AvalonWorkTarget }
  | { readonly kind: "chats"; readonly target: AvalonWorkTarget }
  | { readonly kind: "newSpace"; readonly target: AvalonWorkTarget }
  | { readonly kind: "stay" };

/**
 * Resolves tapping a pinned row in All Spaces: switches Home's tab only when Avalon is Home and
 * Home is currently showing this exact `(environmentId, orgId)`. Otherwise pushes a targeted page
 * for the sheet's company so company B never jumps back to company A.
 */
export function avalonAllSpacesTabAction(input: {
  readonly target: AvalonWorkTarget;
  readonly tab: AvalonPhoneDockTab;
  readonly card: Pick<AvalonSpacePlace, "opens"> | undefined;
  readonly avalonIsHome: boolean;
  readonly homeScope: AvalonHomeTabScope | null;
  readonly mayStart?: boolean;
}): AvalonAllSpacesTabAction {
  if (input.avalonIsHome && isAvalonHomeTarget(input.homeScope, input.target)) {
    return { kind: "homeTab", scope: input.homeScope!, tab: input.tab };
  }
  if (input.card !== undefined) {
    return { kind: "engine", target: input.target, space: input.card.opens };
  }
  const space = avalonPhoneSpaceId(input.tab);
  if (space !== null) {
    return { kind: "engine", target: input.target, space };
  }
  if (input.tab === "files") {
    return { kind: "files", target: input.target };
  }
  if (input.tab === "chats") {
    return { kind: "chats", target: input.target };
  }
  if (input.tab === "start" && input.mayStart === true) {
    return { kind: "newSpace", target: input.target };
  }
  return { kind: "stay" };
}
