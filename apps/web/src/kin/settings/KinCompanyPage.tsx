import { useMessages, useGT } from "gt-react";
import { KIN_WORK_MILESTONE } from "@t3tools/client-runtime/kin/kinWork";
import { useAtomValue } from "@effect/atom-react";
import { KIN_COMPANY_SETTINGS } from "@t3tools/client-runtime/kin/kinCompanyProfile";

import { KinCompanyExportSection, KinCompanyProfileSettings } from "../KinCompanyProfile";
import { KinCompanyTimeZoneSetting, useKinCanSetTimeZone } from "../KinCompanyTimeZone";
import { KinStopSetting } from "../KinStopSetting";
import { KinDailyLimitSetting } from "../KinDailyLimit";
import { kinNewLeadTarget } from "../KinNewLeadButton";
import { kinClient } from "../kinClient";
import { useKinHost } from "../useKinHost";
import { useKinSectionCanSet } from "../useKinShell";
import { useKinMilestoneSetting, type KinWorkTarget } from "../useKinWork";
import { KinSetUpRow } from "./KinSectionSwitch";
import { KinSettingsChoice } from "./KinSettingsControls";
import {
  KinSettingsLoadFailed,
  KinSettingsPage,
  KinSettingsRow,
  KinSettingsSection,
} from "./KinSettingsLayout";

/** Settings → Company details: the company on paper, how the agents' day runs, and your data. */
export function KinCompanyPage() {
  const target = kinNewLeadTarget(useKinHost());
  return (
    <KinSettingsPage purpose={KIN_COMPANY_SETTINGS.purpose}>
      <KinCompanyProfileSettings />
      {target === null ? null : <CompanySetUp {...target} />}
      {target === null ? null : <TimeAndLimits {...target} />}
      {target === null ? null : <MilestoneSetting {...target} />}
      {target === null ? null : <KinCompanyExportSection {...target} />}
    </KinSettingsPage>
  );
}

function CompanySetUp(props: KinWorkTarget) {
  if (!useKinSectionCanSet(props.environmentId)) return null;
  return <KinSetUpRow {...props} />;
}

function TimeAndLimits(props: KinWorkTarget) {
  const agents = useAtomValue(kinClient.leadCreate.permissionAtom(props.environmentId));
  const zone = useKinCanSetTimeZone(props.environmentId);
  const limit = useAtomValue(kinClient.budgetSet.permissionAtom(props.environmentId));
  if (!zone && !limit) return null;
  return (
    <>
      <KinSettingsSection title={KIN_COMPANY_SETTINGS.timeAndLimits}>
        <KinCompanyTimeZoneSetting />
        <KinDailyLimitSetting />
      </KinSettingsSection>
      {agents ? null : <KinStopSetting />}
    </>
  );
}

function MilestoneSetting(props: KinWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const setting = useKinMilestoneSetting(props);
  return (
    <KinSettingsSection title={gt`Projects`} problem={setting.problem}>
      {setting.failed ? (
        <KinSettingsLoadFailed onRetry={setting.refresh}>
          {m(KIN_WORK_MILESTONE.loadFailed)}
        </KinSettingsLoadFailed>
      ) : (
        <KinSettingsRow
          title={m(KIN_WORK_MILESTONE.setting)}
          detail={m(KIN_WORK_MILESTONE.hint)}
          stack
          wrap
          control={
            <KinSettingsChoice
              label={m(KIN_WORK_MILESTONE.setting)}
              value={setting.value}
              options={KIN_WORK_MILESTONE.options.map((option) => ({
                ...option,
                label: m(option.label),
              }))}
              disabled={setting.disabled}
              onChange={(value) => void setting.change(value)}
            />
          }
        />
      )}
    </KinSettingsSection>
  );
}
