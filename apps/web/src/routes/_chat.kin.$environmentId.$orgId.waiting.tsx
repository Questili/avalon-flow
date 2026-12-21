import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { KinWaitingPage } from "../kin/KinWaitingPage";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/waiting")({
  component: KinWaitingRoute,
});

function KinWaitingRoute() {
  const { environmentId, orgId } = Route.useParams();
  return (
    <KinWaitingPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
    />
  );
}
