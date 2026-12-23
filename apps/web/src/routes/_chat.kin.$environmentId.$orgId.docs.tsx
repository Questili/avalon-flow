import { createFileRoute, redirect } from "@tanstack/react-router";

import { KIN_FILES_PATH, validateKinFilesSearch } from "../kin/kinPlaceSearch";

// Docs became Files: an old address or a bookmark lands on the same doc and section there.
export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/docs")({
  validateSearch: validateKinFilesSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: KIN_FILES_PATH, params, search, replace: true });
  },
});
