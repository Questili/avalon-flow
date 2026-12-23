import type { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { KinFilesPlace } from "../kin/KinFilesPlace";
import { validateKinFilesSearch } from "../kin/kinPlaceSearch";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/files")({
  // The folder and what is open ride in the address, so a doc can be linked to and Back closes it.
  validateSearch: validateKinFilesSearch,
  component: KinFilesRoute,
});

function KinFilesRoute() {
  const { environmentId, orgId } = Route.useParams();
  return (
    <KinFilesPlace
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={orgId}
      search={Route.useSearch()}
    />
  );
}
