import { createFileRoute, redirect } from "@tanstack/react-router";

import { KIN_PLACE_PATH } from "../kin/kinPlaceSearch";

// Docs became Files: an old address, a bookmark or a link lands on the same doc and section there.
export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/_places/docs")({
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: KIN_PLACE_PATH.files, params, search, replace: true });
  },
});
