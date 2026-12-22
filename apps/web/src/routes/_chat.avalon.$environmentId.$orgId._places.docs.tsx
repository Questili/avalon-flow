import { createFileRoute, redirect } from "@tanstack/react-router";

import { AVALON_PLACE_PATH } from "../avalon/avalonPlaceSearch";

// Docs became Files: an old address, a bookmark or a link lands on the same doc and section there.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/_places/docs")({
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: AVALON_PLACE_PATH.files, params, search, replace: true });
  },
});
