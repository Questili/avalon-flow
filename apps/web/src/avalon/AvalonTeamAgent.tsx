import { useAtomValue } from "@effect/atom-react";
import { avalonManagedAgents } from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import {
  AVALON_COMPANY_CHAT_COPY,
  AVALON_TEAM_AGENT_COPY,
  avalonTeamAgentChoices,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonTeamAgentDetail } from "@t3tools/client-runtime/avalon/avalonReach";
import { AVALON_TEAM_PAGE } from "@t3tools/client-runtime/avalon/avalonTeam";
import { AvalonAgentId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsChoice, useAvalonSettingsSave } from "./settings/AvalonSettingsControls";
import { AvalonSettingsRow, AvalonSettingsSection } from "./settings/AvalonSettingsLayout";

const OFF = "off";

/**
 * Settings → Team's "Talk to": the agent everyone can chat with, and the company chat with the
 * agent that answers in it. Each choice saves the moment it is picked.
 */
export function AvalonTalkToSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const { environmentId, orgId } = props;
  const leadsAtom = avalonClient.leads({ environmentId, input: { orgId } });
  const held = Option.getOrNull(AsyncResult.value(useAtomValue(leadsAtom)));
  const reach = useAtomValue(avalonClient.reach({ environmentId, input: { orgId } }));
  const setTeamAgent = useAtomCommand(avalonClient.teamAgentSet, { reportFailure: false });
  const setCompany = useAtomCommand(avalonClient.groupSetCompany, { reportFailure: false });
  const maySetTeamAgent = useAtomValue(avalonClient.teamAgentSet.permissionAtom(environmentId));
  const maySetCompany = useAtomValue(avalonClient.groupSetCompany.permissionAtom(environmentId));
  const save = useAvalonSettingsSave();
  // What was just picked, shown until the host's next read agrees or refuses.
  const [picked, setPicked] = useState<{ readonly key: string; readonly value: string } | null>(
    null,
  );
  if (held === null || (!maySetTeamAgent && !maySetCompany)) return null;
  const choices = avalonTeamAgentChoices(avalonManagedAgents(held));
  const teamAgent = held.teamAgentId ?? null;
  const companyAgent = held.companyChat?.leadAgentId ?? null;
  const shown = (key: string, current: string | null) =>
    picked?.key === key ? picked.value : (current ?? OFF);
  const options = (current: string | null, suggest: boolean) =>
    choices.map((choice) => ({
      value: choice.agentId ?? OFF,
      label:
        suggest && choice.suggested && choice.agentId !== current
          ? AVALON_TEAM_PAGE.suggested(choice.label)
          : choice.label,
    }));
  const pick = async (
    key: string,
    value: string,
    failed: string,
    sent: Parameters<typeof save.run>[2],
  ) => {
    setPicked({ key, value });
    await save.run(key, failed, sent);
    appAtomRegistry.refresh(leadsAtom);
    setPicked(null);
  };
  const restricted =
    avalonTeamAgentDetail(Option.getOrNull(AsyncResult.value(reach)), teamAgent) !==
    AVALON_TEAM_AGENT_COPY.detail;
  return (
    <AvalonSettingsSection
      title={AVALON_TEAM_PAGE.talkTo}
      searchId="avalon-talk-to"
      problem={save.problem}
    >
      {maySetTeamAgent ? (
        <AvalonSettingsRow
          title={AVALON_TEAM_AGENT_COPY.label}
          wrap
          detail={
            restricted ? AVALON_TEAM_PAGE.teamAgentRestricted : AVALON_TEAM_PAGE.teamAgentDetail
          }
          control={
            <AvalonSettingsChoice
              label={AVALON_TEAM_AGENT_COPY.label}
              value={shown("team-agent", teamAgent)}
              options={options(teamAgent, true)}
              disabled={save.busy !== null}
              onChange={(value) =>
                void pick("team-agent", value, AVALON_TEAM_AGENT_COPY.failed, () =>
                  setTeamAgent({
                    environmentId,
                    input: { orgId, agentId: value === OFF ? null : AvalonAgentId.make(value) },
                  }),
                )
              }
            />
          }
        />
      ) : null}
      {maySetCompany ? (
        <AvalonSettingsRow
          title={AVALON_COMPANY_CHAT_COPY.label}
          wrap
          detail={AVALON_COMPANY_CHAT_COPY.detail}
          control={
            <AvalonSettingsChoice
              label={AVALON_COMPANY_CHAT_COPY.label}
              value={shown("company-chat", companyAgent)}
              options={options(companyAgent, false)}
              disabled={save.busy !== null}
              onChange={(value) =>
                void pick("company-chat", value, AVALON_COMPANY_CHAT_COPY.failed, () =>
                  setCompany({
                    environmentId,
                    input: { orgId, leadAgentId: value === OFF ? null : AvalonAgentId.make(value) },
                  }),
                )
              }
            />
          }
        />
      ) : null}
    </AvalonSettingsSection>
  );
}
