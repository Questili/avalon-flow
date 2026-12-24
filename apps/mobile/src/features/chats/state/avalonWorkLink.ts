import { CommonActions, StackActions, useNavigation } from "@react-navigation/native";
import {
  avalonSearchHitRecord,
  type AvalonSearchHitView,
} from "@t3tools/client-runtime/avalon/avalonDocs";

import { avalonLinkPlace } from "./avalonLinkStack";
import type { AvalonWorkTarget } from "./useAvalonWork";

type Params = ReactNavigation.RootParamList;
type RecordRoute = "AvalonRecordLanding" | "AvalonDoc" | "AvalonChat" | "AvalonMemory";

/** Keep the originating page below a new record, including when it is a list of search results. */
export function useAvalonWorkLink() {
  const navigation = useNavigation();
  return <Name extends RecordRoute>(name: Name, params: Params[Name]) => {
    const state = navigation.getState();
    const routes = state?.routes ?? [];
    const place = avalonLinkPlace(routes, { name, params });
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
}

/** Opens what a search found: a doc at the section the words are in, a record in its Space. */
export function useAvalonOpenHit(target: AvalonWorkTarget) {
  const openRecord = useAvalonWorkLink();
  const base = { environmentId: String(target.environmentId), orgId: String(target.orgId) };
  return (hit: AvalonSearchHitView) => {
    const record = avalonSearchHitRecord(hit);
    // What memory keeps opens where the owner sees and forgets it.
    if (record === null) openRecord("AvalonMemory", { ...base, find: hit.title });
    else if (record.kind === "doc")
      openRecord("AvalonDoc", {
        ...base,
        doc: record.key,
        ...(record.section === null ? {} : { section: record.section }),
      });
    else openRecord("AvalonRecordLanding", { ...base, key: record.key });
  };
}
