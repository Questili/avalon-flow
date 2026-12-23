import { createFileRoute, redirect } from "@tanstack/react-router";

import { avalonOldAddress } from "../avalon/avalonPlaceSearch";

// Pages from before Spaces sat two deep here. A bookmark or a sent link still opens something.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/$")({
  beforeLoad: ({ params, location }) => {
    throw redirect(avalonOldAddress(location.search, params));
  },
});
