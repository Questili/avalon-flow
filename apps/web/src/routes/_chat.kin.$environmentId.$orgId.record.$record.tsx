import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { KinRecordOpen } from "../kin/KinRecordOpen";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/record/$record")({
  component: KinRecordRoute,
});

function KinRecordRoute() {
  const { environmentId, orgId, record } = Route.useParams();
  return (
    <KinRecordOpen
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
      record={record}
    />
  );
}
