import { useAtomValue } from "@effect/atom-react";
import { KIN_CONNECTIONS_COPY } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_MAIL_RULES } from "@t3tools/client-runtime/kin/kinMailRules";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { KinConnectionsSettings } from "../KinConnections";
import { KinGuideLink } from "../KinGuideLink";
import { KinMailRulePage, KinMailRulesBlock } from "./KinMailRules";
import { kinClient } from "../kinClient";
import { KinMyMailbox } from "../KinMyMailbox";
import { KinOwnConnections } from "../KinOwnConnections";
import { kinNewLeadTarget } from "../KinNewLeadButton";
import { useKinHost } from "../useKinHost";
import { useKinOwnerLevel } from "../useKinOwnerLevel";
import { KinSettingsPage } from "./KinSettingsLayout";
import { KinSettingsSubpage } from "./KinSettingsSubpage";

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
  const m = useMessages();
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  // The owner level, or a teammate handed `connections`, as the host gates `kin.connections.add`.
  const manages = useAtomValue(kinClient.connectionAdd.permissionAtom(props.environmentId));
  const [rule, setRule] = useState<{
    readonly ruleId: string;
    readonly removed: boolean;
    readonly connectionId: string;
  } | null>(null);
  if (ownerLevel || manages) return <KinConnectionsSettings />;
  if (rule !== null)
    return (
      <KinSettingsSubpage
        title={KIN_MAIL_RULES.pageTitle}
        backTo={m(KIN_CONNECTIONS_COPY.title)}
        onBack={() => setRule(null)}
      >
        <KinMailRulePage {...props} {...rule} onGone={() => setRule(null)} />
      </KinSettingsSubpage>
    );
  return (
    <KinSettingsPage purpose={<KinGuideLink context="connections" />}>
      <KinMyMailbox environmentId={props.environmentId} orgId={props.orgId} />
      <KinMailRulesBlock
        environmentId={props.environmentId}
        orgId={props.orgId}
        mine
        onOpen={(ruleId, removed, connectionId) => setRule({ ruleId, removed, connectionId })}
      />
      <KinOwnConnections environmentId={props.environmentId} orgId={props.orgId} />
    </KinSettingsPage>
  );
}
