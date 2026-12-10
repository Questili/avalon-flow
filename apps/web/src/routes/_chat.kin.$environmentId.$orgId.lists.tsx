import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { KinListsPage } from "../kin/KinListsPage";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/lists")({
  component: KinListsRoute,
});

function KinListsRoute() {
  const { environmentId, orgId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <KinListsPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
      onOpenList={(list) =>
        void navigate({
          to: "/kin/$environmentId/$orgId/list/$list",
          params: { environmentId, orgId, list },
        })
      }
    />
  );
}
