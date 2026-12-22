import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  AVALON_PLACE_PATH,
  avalonPlaceOfWork,
  validatedSearch,
  validateAvalonPlaceSearch,
} from "../avalon/avalonPlaceSearch";

// Work was one page with a part per tab; its old addresses land on the place that took each part.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/work")({
  validateSearch: (raw: Record<string, unknown>) => ({
    ...validateAvalonPlaceSearch(raw),
    ...validatedSearch(raw, ["show"], typeof raw.show === "string" ? { show: raw.show } : {}),
  }),
  beforeLoad: ({ params, search }) => {
    // Lists left Docs for a page of their own.
    if (search.show === "lists" && search.list === undefined)
      throw redirect({ to: "/avalon/$environmentId/$orgId/lists", params, replace: true });
    const { place, search: kept } = avalonPlaceOfWork(search);
    throw redirect({ to: AVALON_PLACE_PATH[place], params, search: kept, replace: true });
  },
});
