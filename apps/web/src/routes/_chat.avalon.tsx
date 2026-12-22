import { createFileRoute } from "@tanstack/react-router";

import { AvalonPage } from "../avalon/AvalonPage";
import { validateAvalonAgentSearch } from "../avalon/avalonPlaceSearch";

export const Route = createFileRoute("/_chat/avalon")({
  validateSearch: validateAvalonAgentSearch,
  component: AvalonPage,
});
