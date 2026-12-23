import {
  AVALON_QUIET_NOTIFICATIONS,
  avalonQuietLine,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";

import { useAvalonProfiles } from "../avalonPictures";
import { useAvalonMe } from "../useAvalonMe";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { useAvalonWorkZone } from "../useAvalonWork";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * The quiet hours that silence this person's alerts and whose they are. The row opens their
 * profile at the hours, where they are set.
 */
export function AvalonQuietHoursSetting(props: AvalonSettingsTarget) {
  const router = useRouter();
  const m = useMessages();
  const { zone } = useAvalonWorkZone(props);
  const me = useAvalonMe(props.environmentId, props.orgId);
  const result = useAvalonProfiles(props.environmentId, props.orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || profile === null)
    return result !== null && AsyncResult.isFailure(result) ? null : (
      <AvalonSettingsSection title={AVALON_QUIET_NOTIFICATIONS.title}>
        <AvalonSettingsLoading rows={1} />
      </AvalonSettingsSection>
    );
  return (
    <AvalonSettingsSection title={AVALON_QUIET_NOTIFICATIONS.title}>
      <AvalonSettingsRow
        title={avalonQuietLine(
          profile,
          {
            companyQuiet: held.quietHours,
            companyZone: zone,
            isOwner: held.ownerPersonId === me,
          },
          undefined,
          m,
        )}
        detail={m(AVALON_QUIET_NOTIFICATIONS.arrive)}
        wrap
        openLabel={AVALON_QUIET_NOTIFICATIONS.change}
        onOpen={() =>
          openAvalonSettings(router.history, "profile", undefined, "avalon-quiet-hours")
        }
      />
    </AvalonSettingsSection>
  );
}
