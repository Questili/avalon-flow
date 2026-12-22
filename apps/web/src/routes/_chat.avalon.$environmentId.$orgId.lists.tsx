import { AvalonOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AvalonListsPage } from "../avalon/AvalonListsPage";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/lists")({
  component: AvalonListsRoute,
});

function AvalonListsRoute() {
  const { environmentId, orgId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <AvalonListsPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
      onOpenList={(list) =>
        void navigate({
          to: "/avalon/$environmentId/$orgId/list/$list",
          params: { environmentId, orgId, list },
        })
      }
    />
  );
}
