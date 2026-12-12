import { CommonActions, StackActions, useNavigation } from "@react-navigation/native";
import { kinSearchHitRecord, type KinSearchHitView } from "@t3tools/client-runtime/kin/kinDocs";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";

import { kinLinkPlace } from "./kinLinkStack";
import type { KinWorkTarget } from "./useKinWork";

type Params = ReactNavigation.RootParamList;
type RecordRoute =
  | "KinWorkItem"
  | "KinClient"
  | "KinProject"
  | "KinDoc"
  | "KinDeal"
  | "KinChat"
  | "KinMemory";

/** Keep the originating page below a new record, including when it is a list of search results. */
export function useKinWorkLink() {
  const navigation = useNavigation();
  const go = <Name extends RecordRoute>(name: Name, params: Params[Name]) => {
    const state = navigation.getState();
    const routes = state?.routes ?? [];
    const place = kinLinkPlace(routes, { name, params });
    const back = place.again ? routes[place.keep] : undefined;
    if (state === undefined || back === undefined) {
      navigation.dispatch(StackActions.push(name, params));
      return;
    }
    navigation.dispatch(
      CommonActions.reset({
        ...state,
        index: place.keep,
        routes: [
          ...routes.slice(0, place.keep),
          // The page already open keeps its place on the stack, with what this link asked of it.
          { ...back, params },
        ],
      }),
    );
  };
  // A deal's key opens the deal, wherever it was followed from.
  return <Name extends RecordRoute>(name: Name, params: Params[Name]) => {
    if (name === "KinWorkItem") {
      const { task, ...rest } = params as Params["KinWorkItem"];
      if (kinIsDealKey(task)) return go("KinDeal", { ...rest, deal: task });
    }
    go(name, params);
  };
}

/** Opens what a search found, as a record link: a doc at the section the words are in, a money entry on its sheet. */
export function useKinOpenHit(target: KinWorkTarget) {
  const openRecord = useKinWorkLink();
  const base = { environmentId: String(target.environmentId), orgId: String(target.orgId) };
  return (hit: KinSearchHitView) => {
    const record = kinSearchHitRecord(hit);
    // What memory keeps opens where the owner sees and forgets it.
    if (record === null) openRecord("KinMemory", { ...base, find: hit.title });
    else if (record.kind === "doc")
      openRecord("KinDoc", {
        ...base,
        doc: record.key,
        ...(record.section === null ? {} : { section: record.section }),
      });
    else if (record.kind === "client") openRecord("KinClient", { ...base, party: record.key });
    else if (record.kind === "project") openRecord("KinProject", { ...base, project: record.key });
    else openRecord("KinWorkItem", { ...base, task: record.key });
  };
}
