import { useMessages, useGT } from "gt-react";
import { AVALON_WORK_MILESTONE } from "@t3tools/client-runtime/avalon/avalonWork";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_COMPANY_SETTINGS } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";

import { AvalonCompanyExportSection, AvalonCompanyProfileSettings } from "../AvalonCompanyProfile";
import { AvalonCompanyTimeZoneSetting, useAvalonCanSetTimeZone } from "../AvalonCompanyTimeZone";
import { AvalonStopSetting } from "../AvalonStopSetting";
import { AvalonDailyLimitSetting } from "../AvalonDailyLimit";
import { avalonNewLeadTarget } from "../AvalonNewLeadButton";
import { avalonClient } from "../avalonClient";
import { useAvalonHost } from "../useAvalonHost";
import { useAvalonSectionCanSet } from "../useAvalonShell";
import { useAvalonMilestoneSetting, type AvalonWorkTarget } from "../useAvalonWork";
import { AvalonSetUpRow } from "./AvalonSectionSwitch";
import { AvalonSettingsChoice } from "./AvalonSettingsControls";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";

/** Settings → Company details: the company on paper, how the agents' day runs, and your data. */
export function AvalonCompanyPage() {
  const target = avalonNewLeadTarget(useAvalonHost());
  return (
    <AvalonSettingsPage purpose={AVALON_COMPANY_SETTINGS.purpose}>
      <AvalonCompanyProfileSettings />
      {target === null ? null : <CompanySetUp {...target} />}
      {target === null ? null : <TimeAndLimits {...target} />}
      {target === null ? null : <MilestoneSetting {...target} />}
      {target === null ? null : <AvalonCompanyExportSection {...target} />}
    </AvalonSettingsPage>
  );
}

function CompanySetUp(props: AvalonWorkTarget) {
  if (!useAvalonSectionCanSet(props.environmentId)) return null;
  return <AvalonSetUpRow {...props} />;
}

function TimeAndLimits(props: AvalonWorkTarget) {
  const agents = useAtomValue(avalonClient.leadCreate.permissionAtom(props.environmentId));
  const zone = useAvalonCanSetTimeZone(props.environmentId);
  const limit = useAtomValue(avalonClient.budgetSet.permissionAtom(props.environmentId));
  if (!zone && !limit) return null;
  return (
    <>
      <AvalonSettingsSection title={AVALON_COMPANY_SETTINGS.timeAndLimits}>
        <AvalonCompanyTimeZoneSetting />
        <AvalonDailyLimitSetting />
      </AvalonSettingsSection>
      {agents ? null : <AvalonStopSetting />}
    </>
  );
}

function MilestoneSetting(props: AvalonWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const setting = useAvalonMilestoneSetting(props);
  return (
    <AvalonSettingsSection title={gt`Projects`} problem={setting.problem}>
      {setting.failed ? (
        <AvalonSettingsLoadFailed onRetry={setting.refresh}>
          {m(AVALON_WORK_MILESTONE.loadFailed)}
        </AvalonSettingsLoadFailed>
      ) : (
        <AvalonSettingsRow
          title={m(AVALON_WORK_MILESTONE.setting)}
          detail={m(AVALON_WORK_MILESTONE.hint)}
          stack
          wrap
          control={
            <AvalonSettingsChoice
              label={m(AVALON_WORK_MILESTONE.setting)}
              value={setting.value}
              options={AVALON_WORK_MILESTONE.options.map((option) => ({
                ...option,
                label: m(option.label),
              }))}
              disabled={setting.disabled}
              onChange={(value) => void setting.change(value)}
            />
          }
        />
      )}
    </AvalonSettingsSection>
  );
}
