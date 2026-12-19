import {
  KIN_OTHER_PROVIDER_AGENTS,
  kinOtherProviderAgentsSwitch,
} from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { AuthSettingsWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { KIN_ONLY } from "../../../lib/kinOnlyProviders";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../settings/components/SettingsSwitchRow";

/** The host's experimental switch that lets agents run on other providers, as on the web. */
export function KinOtherProvidersSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(props.environmentId);
  // A teammate's chat-only session holds defaults, not the host's settings, and can't write them.
  const canWrite = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "kinNonClaudeAgents update",
    reportFailure: true,
  });
  const state = kinOtherProviderAgentsSwitch(config, canWrite);
  if (!KIN_OTHER_PROVIDER_AGENTS.available || state === null) return null;
  const detail = KIN_OTHER_PROVIDER_AGENTS.rowDetail(KIN_OTHER_PROVIDER_AGENTS.signInPhone);
  return (
    <SettingsSection title={KIN_OTHER_PROVIDER_AGENTS.section}>
      <SettingsSwitchRow
        icon="robot"
        label={KIN_OTHER_PROVIDER_AGENTS.row}
        subtitle={
          state.managed
            ? `${detail}\n${gt`Managed by ${{ organization: state.organization }}.`}`
            : detail
        }
        {...(state.managed ? { disabled: true } : {})}
        value={state.checked}
        onValueChange={(value) =>
          void updateSettings({
            environmentId: props.environmentId,
            input: { patch: state.patch(value) },
          })
        }
      />
    </SettingsSection>
  );
}

/** Shown under Providers in the Kin-only app so an owner can reveal other providers before signing in. */
export function KinProvidersOtherAgents(props: {
  readonly targets: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly kinOnly?: boolean;
}) {
  if (!(props.kinOnly ?? KIN_ONLY)) return null;
  return (
    <>
      {props.targets.map((target) => (
        <KinOtherProvidersSection key={target.environmentId} environmentId={target.environmentId} />
      ))}
    </>
  );
}
