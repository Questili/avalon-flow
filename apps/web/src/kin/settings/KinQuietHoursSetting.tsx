import { KIN_QUIET_NOTIFICATIONS, kinQuietSource } from "@t3tools/client-runtime/kin/kinProfiles";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { useKinProfiles } from "../kinPictures";
import { useKinMe } from "../KinProfileSheet";
import { openKinSettings } from "../kinSettingsAddress";
import { KinSettingsLoading, KinSettingsRow, KinSettingsSection } from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/**
 * The quiet hours that silence this person's alerts and whose they are. The row opens their
 * profile at the hours, where they are set.
 */
export function KinQuietHoursSetting(props: KinSettingsTarget) {
  const router = useRouter();
  const me = useKinMe(props.environmentId, props.orgId);
  const result = useKinProfiles(props.environmentId, props.orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || profile === null)
    return result !== null && AsyncResult.isFailure(result) ? null : (
      <KinSettingsSection title={KIN_QUIET_NOTIFICATIONS.title}>
        <KinSettingsLoading rows={1} />
      </KinSettingsSection>
    );
  return (
    <KinSettingsSection title={KIN_QUIET_NOTIFICATIONS.title}>
      <KinSettingsRow
        title={kinQuietSource(profile, {
          companyQuiet: held.quietHours,
          isOwner: held.ownerPersonId === me,
        })}
        detail={KIN_QUIET_NOTIFICATIONS.arrive}
        wrap
        openLabel={KIN_QUIET_NOTIFICATIONS.change}
        onOpen={() => openKinSettings(router.history, "profile", undefined, "kin-quiet-hours")}
      />
    </KinSettingsSection>
  );
}
