import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";

import { KinConnectionsSettings } from "../KinConnections";
import { KinMailRulesBlock } from "./KinMailRules";
import { kinClient } from "../kinClient";
import { KinMyMailbox } from "../KinMyMailbox";
import { KinOwnConnections } from "../KinOwnConnections";
import { kinNewLeadTarget } from "../KinNewLeadButton";
import { useKinHost } from "../useKinHost";
import { useKinOwnerLevel } from "../useKinOwnerLevel";
import { KinSettingsPage } from "./KinSettingsLayout";

/**
 * Settings → Connections, on the shared anatomy; an account opens as its own page within it. A
 * teammate's holds only their own mailboxes, their mail rules and key connections.
 */
export function KinConnectionsPage() {
  const target = kinNewLeadTarget(useKinHost());
  return target === null ? <KinConnectionsSettings /> : <ConnectionsFor {...target} />;
}

function ConnectionsFor(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  // The owner level, or a teammate handed `connections`, as the host gates `kin.connections.add`.
  const manages = useAtomValue(kinClient.connectionAdd.permissionAtom(props.environmentId));
  if (ownerLevel || manages) return <KinConnectionsSettings />;
  return (
    <KinSettingsPage>
      <KinMyMailbox environmentId={props.environmentId} orgId={props.orgId} />
      <KinMailRulesBlock environmentId={props.environmentId} orgId={props.orgId} mine />
      <KinOwnConnections environmentId={props.environmentId} orgId={props.orgId} />
    </KinSettingsPage>
  );
}
