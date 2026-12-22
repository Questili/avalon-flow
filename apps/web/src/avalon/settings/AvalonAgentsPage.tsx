import { useAtomValue } from "@effect/atom-react";
import { avalonAgentGroups } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import {
  AVALON_AGENTS_COPY,
  AVALON_AGENTS_PAGE,
  avalonAgentRowLine,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { PlusIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { AvalonAgentDefaultsSections } from "../AvalonAgentsSetting";
import { AvalonAvatar } from "../AvalonAvatar";
import { avalonClient } from "../avalonClient";
import { openAvalonLeadForm } from "../AvalonNewLeadButton";
import { withAvalonAgentPage } from "../avalonPlaces";
import { AvalonTalkToSection } from "../AvalonTeamAgent";
import { AvalonStopSetting } from "../AvalonStopSetting";
import { useAvalonWorkingAgents } from "../useAvalonHost";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Stop all agents first, where someone in a hurry looks; then the agents, each opening its page, a
 * way to add another, and what new ones start on.
 */
export function AvalonAgentsPage(props: AvalonSettingsTarget) {
  const { environmentId, orgId } = props;
  const atom = avalonClient.leads({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const working = useAvalonWorkingAgents(environmentId, orgId);
  const canAdd = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const canStop = useAtomValue(avalonClient.orgPause.permissionAtom(environmentId));
  const navigate = useNavigate();
  const all = Option.getOrNull(AsyncResult.value(result))?.leads ?? null;
  const agents = all === null ? null : avalonAgentGroups(all).active;
  return (
    <AvalonSettingsPage
      purpose={AVALON_AGENTS_PAGE.purpose}
      action={
        canAdd ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => openAvalonLeadForm({ ...props, lead: null })}
          >
            <PlusIcon />
            {AVALON_AGENTS_PAGE.add}
          </Button>
        ) : undefined
      }
    >
      {canStop ? <AvalonStopSetting /> : null}
      {canAdd ? <AvalonTalkToSection {...props} /> : null}
      <AvalonSettingsSection>
        {agents === null ? (
          AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={() => appAtomRegistry.refresh(atom)}>
              {AVALON_AGENTS_COPY.loadFailed}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={2} />
          )
        ) : agents.length === 0 ? (
          <AvalonSettingsEmpty>{AVALON_AGENTS_COPY.explain}</AvalonSettingsEmpty>
        ) : (
          agents.map((agent) => (
            <AvalonSettingsRow
              key={agent.agentId}
              leading={<AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="sm" />}
              title={agent.name}
              detail={avalonAgentRowLine(agent)}
              status={
                agent.paused !== undefined ? (
                  <AvalonSettingsStatus tone="quiet">
                    {AVALON_AGENTS_PAGE.paused}
                  </AvalonSettingsStatus>
                ) : working.has(agent.agentId) ? (
                  <AvalonSettingsStatus tone="quiet">
                    {AVALON_AGENTS_PAGE.working}
                  </AvalonSettingsStatus>
                ) : null
              }
              openLabel={AVALON_AGENTS_PAGE.open(agent.name)}
              // Over the Avalon page under Settings, which closes as the agent's page opens.
              onOpen={() =>
                void navigate({
                  to: ".",
                  search: (prev) => withAvalonAgentPage(prev, agent.agentId),
                })
              }
            />
          ))
        )}
      </AvalonSettingsSection>
      <AvalonAgentDefaultsSections {...props} />
    </AvalonSettingsPage>
  );
}
