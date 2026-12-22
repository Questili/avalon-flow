import { StackActions, useNavigation } from "@react-navigation/native";
import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import type { KinWorkRef, KinWorkViewId } from "@t3tools/client-runtime/kin/kinWork";
import type { KinWorkPlace } from "@t3tools/client-runtime/kin/kinWorkHome";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../state/atom-registry";
import type { KinPhoneDockTab } from "../kinPhoneDock";
import type { KinWorkTarget } from "./useKinWork";
import { readKinIsHome } from "./kinHome";

import { kinBarAtom } from "./useKinBar";

export interface KinTasksNarrow {
  readonly party: KinWorkRef | null;
  readonly project: KinWorkRef | null;
  /** Tasks' view to start on; its default otherwise. */
  readonly view?: KinWorkViewId;
}

/** The Kin home's open tab. */
export const kinHomeTabAtom = Atom.make<{ readonly tab: KinPhoneDockTab | KinDockTab }>({
  tab: "chats",
}).pipe(Atom.keepAlive);

/** Match a place or Space id to an already-pinned bottom-bar tab, including `space:*` and collapsed tabs. */
function pinnedTabFor(
  bar: {
    readonly tabs: ReadonlyArray<KinDockTab>;
    readonly collapse: { readonly clients: boolean; readonly deals: boolean };
  },
  place: KinWorkPlace | KinDockTab,
): KinDockTab | null {
  if (bar.tabs.includes(place as KinDockTab)) return place as KinDockTab;
  const spaced = `space:${place}` as KinDockTab;
  if (bar.tabs.includes(spaced)) return spaced;
  if (place.startsWith("space:")) {
    const bare = place.slice("space:".length) as KinDockTab;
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
export function useKinOpenPlace(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (place: KinWorkPlace | KinDockTab, narrow?: KinTasksNarrow) => {
    const bar = appAtomRegistry.get(kinBarAtom(target));
    const pinned = narrow === undefined && readKinIsHome() ? pinnedTabFor(bar, place) : null;
    if (pinned !== null) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: pinned });
      if ((navigation.getState()?.index ?? 0) > 0) navigation.dispatch(StackActions.popToTop());
      return;
    }
    if (!narrow && place.startsWith("space:")) {
      navigation.dispatch(
        StackActions.push("KinSpace", {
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
          StackActions.push("KinSpace", {
            environmentId: String(target.environmentId),
            orgId: String(target.orgId),
            space: place,
          }),
        );
        return;
      }
    }
    navigation.dispatch(
      StackActions.push("KinWork", {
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
export function useKinOpenPlaceList(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (open: KinListOpen) =>
    navigation.dispatch(
      StackActions.push("KinList", {
        environmentId: String(target.environmentId),
        orgId: String(target.orgId),
        list: open.list,
        filter: JSON.stringify(open.filter),
      }),
    );
}
