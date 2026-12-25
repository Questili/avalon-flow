import { useAtomValue } from "@effect/atom-react";
import { AVALON_COMPANY_SETTINGS } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";

import { AvalonCompanyExportSection, AvalonCompanyProfileSettings } from "../AvalonCompanyProfile";
import { AvalonCompanyTimeZoneSetting, useAvalonCanSetTimeZone } from "../AvalonCompanyTimeZone";
import { AvalonStopSetting } from "../AvalonStopSetting";
import { AvalonDailyLimitSetting } from "../AvalonDailyLimit";
import { avalonClient } from "../avalonClient";
import { avalonHostKeptTarget, useAvalonHost } from "../useAvalonHost";
import type { AvalonWorkTarget } from "../useAvalonWork";
import {
  AvalonSettingsAnchor,
  AvalonSettingsPage,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";

/** Settings → Company details: the company on paper, how the agents' day runs, and your data. */
export function AvalonCompanyPage() {
  const target = avalonHostKeptTarget(useAvalonHost());
  return (
    <AvalonSettingsPage purpose={AVALON_COMPANY_SETTINGS.purpose}>
      <AvalonCompanyProfileSettings />
      {target === null ? null : <TimeAndLimits {...target} />}
      {target === null ? null : (
        <AvalonSettingsAnchor searchId="avalon-export">
          <AvalonCompanyExportSection {...target} />
        </AvalonSettingsAnchor>
      )}
    </AvalonSettingsPage>
  );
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
