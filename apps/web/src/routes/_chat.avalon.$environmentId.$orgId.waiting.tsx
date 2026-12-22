import { AvalonOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { AvalonWaitingPage } from "../avalon/AvalonWaitingPage";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/waiting")({
  component: AvalonWaitingRoute,
});

function AvalonWaitingRoute() {
  const { environmentId, orgId } = Route.useParams();
  return (
    <AvalonWaitingPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
    />
  );
}
