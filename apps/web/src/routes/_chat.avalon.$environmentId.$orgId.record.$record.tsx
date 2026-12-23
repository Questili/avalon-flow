import { AvalonOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { AvalonRecordOpen } from "../avalon/AvalonRecordOpen";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/record/$record")({
  component: AvalonRecordRoute,
});

function AvalonRecordRoute() {
  const { environmentId, orgId, record } = Route.useParams();
  return (
    <AvalonRecordOpen
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
      record={record}
    />
  );
}
