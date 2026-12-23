import { createFileRoute, redirect } from "@tanstack/react-router";

import { AvalonPlacesRoute } from "../avalon/AvalonPlaceView";
import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  avalonDealAddress,
  avalonPlaceNamed,
  validateAvalonPlaceSearch,
} from "../avalon/avalonPlaceSearch";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/_places")({
  // What is open rides in the address, so a record can be linked to and Back closes it.
  validateSearch: validateAvalonPlaceSearch,
  beforeLoad: ({ location, params, search }) => {
    // Deals live in Prospects now: an old Deals address, or a deal opened over a place, goes there.
    const deal = avalonDealAddress(search);
    if (deal !== null)
      throw redirect({
        ...deal,
        params: { ...params, space: AVALON_PROSPECTS_SPACE },
        state: { ...location.state, avalonDialogPushed: false },
        replace: true,
      });
    if (search.invalidLink === undefined) return;
    const place = avalonPlaceNamed(location.pathname.split("/").at(-1));
    const { invalidLink, ...rest } = search;
    throw redirect({
      to: AVALON_PLACE_PATH[place],
      params,
      search: rest,
      state: { ...location.state, avalonInvalidLink: invalidLink },
      replace: true,
    });
  },
  component: AvalonPlacesRoute,
});
