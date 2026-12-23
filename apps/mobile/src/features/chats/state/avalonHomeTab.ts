import { StackActions, useNavigation } from "@react-navigation/native";
import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import type { AvalonWorkRef, AvalonWorkViewId } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonWorkPlace } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../state/atom-registry";
import type { AvalonPhoneDockTab } from "../avalonPhoneDock";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { readAvalonIsHome } from "./avalonHome";

import { avalonBarAtom } from "./useAvalonBar";

export interface AvalonTasksNarrow {
  readonly party: AvalonWorkRef | null;
  readonly project: AvalonWorkRef | null;
  /** Tasks' view to start on; its default otherwise. */
  readonly view?: AvalonWorkViewId;
}

/** The Avalon home's open tab. */
export const avalonHomeTabAtom = Atom.make<{ readonly tab: AvalonPhoneDockTab | AvalonDockTab }>({
  tab: "chats",
}).pipe(Atom.keepAlive);

/** Match a place or Space id to an already-pinned bottom-bar tab, including `space:*` and collapsed tabs. */
function pinnedTabFor(
  bar: {
    readonly tabs: ReadonlyArray<AvalonDockTab>;
    readonly collapse: { readonly clients: boolean; readonly deals: boolean };
  },
  place: AvalonWorkPlace | AvalonDockTab,
): AvalonDockTab | null {
  if (bar.tabs.includes(place as AvalonDockTab)) return place as AvalonDockTab;
  const spaced = `space:${place}` as AvalonDockTab;
  if (bar.tabs.includes(spaced)) return spaced;
  if (place.startsWith("space:")) {
    const bare = place.slice("space:".length) as AvalonDockTab;
    if (bar.tabs.includes(bare)) return bare;
  }
  if (place === "clients" && bar.collapse.clients && bar.tabs.includes("space:projects")) {
    return "space:projects";
  }
  if (place === "deals" && bar.collapse.deals && bar.tabs.includes("space:prospects")) {
    return "space:prospects";
  }
  return null;
}

/**
 * A place from a way in: where the places are tabs, the place's tab, with every page above it
 * closed; over coding threads, where there is no dock, the place as a page. Narrowed to a client
 * or project from its page, the list is pushed over that page, so Back returns to it.
 */
export function useAvalonOpenPlace(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  return (place: AvalonWorkPlace | AvalonDockTab, narrow?: AvalonTasksNarrow) => {
    const bar = appAtomRegistry.get(avalonBarAtom(target));
    const pinned = narrow === undefined && readAvalonIsHome() ? pinnedTabFor(bar, place) : null;
    if (pinned !== null) {
      appAtomRegistry.set(avalonHomeTabAtom, { tab: pinned });
      if ((navigation.getState()?.index ?? 0) > 0) navigation.dispatch(StackActions.popToTop());
      return;
    }
    if (!narrow && place.startsWith("space:")) {
      navigation.dispatch(
        StackActions.push("AvalonSpace", {
          environmentId: String(target.environmentId),
          orgId: String(target.orgId),
          space: place.slice("space:".length),
        }),
      );
      return;
    }
    if (!narrow && place !== "files") {
      if (bar.choices.some((choice) => choice.id === place && choice.layout)) {
        navigation.dispatch(
          StackActions.push("AvalonSpace", {
            environmentId: String(target.environmentId),
            orgId: String(target.orgId),
            space: place,
          }),
        );
        return;
      }
    }
    navigation.dispatch(
      StackActions.push("AvalonWork", {
        environmentId: String(target.environmentId),
        orgId: String(target.orgId),
        show: place,
        ...(narrow?.party == null
          ? {}
          : { party: narrow.party.key, partyName: narrow.party.title }),
        ...(narrow?.project == null
          ? {}
          : { project: narrow.project.key, projectName: narrow.project.title }),
        ...(narrow?.view === undefined ? {} : { view: narrow.view }),
      }),
    );
  };
}

/** "See all" of a list shown on a record: the list pushed over the record, so Back returns to it. */
export function useAvalonOpenPlaceList(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  return (open: AvalonListOpen) =>
    navigation.dispatch(
      StackActions.push("AvalonList", {
        environmentId: String(target.environmentId),
        orgId: String(target.orgId),
        list: open.list,
        filter: JSON.stringify(open.filter),
      }),
    );
}
