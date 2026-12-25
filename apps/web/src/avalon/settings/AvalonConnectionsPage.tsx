import { useAtomValue } from "@effect/atom-react";
import { AVALON_CONNECTIONS_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_MAIL_RULES } from "@t3tools/client-runtime/avalon/avalonMailRules";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { AvalonConnectionsSettings } from "../AvalonConnections";
import { AvalonGuideLink } from "../AvalonGuideLink";
import { AvalonMailRulePage, AvalonMailRulesBlock } from "./AvalonMailRules";
import { avalonClient } from "../avalonClient";
import { AvalonMyMailbox } from "../AvalonMyMailbox";
import { AvalonOwnConnections } from "../AvalonOwnConnections";
import { avalonHostKeptTarget, useAvalonHost } from "../useAvalonHost";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { AvalonSettingsAnchor, AvalonSettingsPage } from "./AvalonSettingsLayout";
import { AvalonSettingsSubpage } from "./AvalonSettingsSubpage";

/**
 * Settings → Connections, on the shared anatomy; an account opens as its own page within it. A
 * teammate's holds only their own mailboxes, their mail rules and key connections.
 */
export function AvalonConnectionsPage() {
  const target = avalonHostKeptTarget(useAvalonHost());
  return target === null ? <AvalonConnectionsSettings /> : <ConnectionsFor {...target} />;
}

function ConnectionsFor(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const m = useMessages();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  // The owner level, or a teammate handed `connections`, as the host gates `avalon.connections.add`.
  const manages = useAtomValue(avalonClient.connectionAdd.permissionAtom(props.environmentId));
  const [rule, setRule] = useState<{
    readonly ruleId: string;
    readonly removed: boolean;
    readonly connectionId: string;
  } | null>(null);
  if (ownerLevel || manages) return <AvalonConnectionsSettings />;
  if (rule !== null)
    return (
      <AvalonSettingsSubpage
        title={AVALON_MAIL_RULES.pageTitle}
        backTo={m(AVALON_CONNECTIONS_COPY.title)}
        onBack={() => setRule(null)}
      >
        <AvalonMailRulePage {...props} {...rule} onGone={() => setRule(null)} />
      </AvalonSettingsSubpage>
    );
  return (
    <AvalonSettingsPage purpose={<AvalonGuideLink context="connections" />}>
      <AvalonSettingsAnchor searchId="avalon-own-mail">
        <AvalonMyMailbox environmentId={props.environmentId} orgId={props.orgId} />
      </AvalonSettingsAnchor>
      <AvalonMailRulesBlock
        environmentId={props.environmentId}
        orgId={props.orgId}
        mine
        onOpen={(ruleId, removed, connectionId) => setRule({ ruleId, removed, connectionId })}
      />
      <AvalonSettingsAnchor searchId="avalon-own-connections">
        <AvalonOwnConnections environmentId={props.environmentId} orgId={props.orgId} />
      </AvalonSettingsAnchor>
    </AvalonSettingsPage>
  );
}
