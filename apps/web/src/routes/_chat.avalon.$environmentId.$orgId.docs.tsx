import { createFileRoute, redirect } from "@tanstack/react-router";

import { AVALON_FILES_PATH, validateAvalonFilesSearch } from "../avalon/avalonPlaceSearch";

// Docs became Files: an old address or a bookmark lands on the same doc and section there.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/docs")({
  validateSearch: validateAvalonFilesSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: AVALON_FILES_PATH, params, search, replace: true });
  },
});
