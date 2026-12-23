import { createFileRoute, redirect } from "@tanstack/react-router";

import { kinOldAddress } from "../kin/kinPlaceSearch";

// Pages from before Spaces sat two deep here. A bookmark or a sent link still opens something.
export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/$")({
  beforeLoad: ({ params, location }) => {
    throw redirect(kinOldAddress(location.search, params));
  },
});
