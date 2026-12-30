import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";

import { AvalonFilesPlace } from "../avalon/AvalonFilesPlace";
import { validateAvalonFilesSearch } from "../avalon/avalonPlaceSearch";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/files")({
  // The folder and what is open ride in the address, so a doc can be linked to and Back closes it.
  validateSearch: validateAvalonFilesSearch,
  component: AvalonFilesRoute,
});

function AvalonFilesRoute() {
  const { environmentId, orgId } = Route.useParams();
  return (
    <AvalonFilesPlace
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={orgId}
      search={Route.useSearch()}
    />
  );
}
