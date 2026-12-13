import { KIN_QUIET_NOTIFICATIONS, kinQuietLine } from "@t3tools/client-runtime/kin/kinProfiles";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";

import { useKinProfiles } from "../kinPictures";
import { useKinMe } from "../KinProfileSheet";
import { openKinSettings } from "../kinSettingsAddress";
import { useKinWorkZone } from "../useKinWork";
import { KinSettingsLoading, KinSettingsRow, KinSettingsSection } from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/**
 * The quiet hours that silence this person's alerts and whose they are. The row opens their
 * profile at the hours, where they are set.
 */
export function KinQuietHoursSetting(props: KinSettingsTarget) {
  const router = useRouter();
  const m = useMessages();
  const { zone } = useKinWorkZone(props);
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
        title={kinQuietLine(
          profile,
          {
            companyQuiet: held.quietHours,
            companyZone: zone,
            isOwner: held.ownerPersonId === me,
          },
          undefined,
          m,
        )}
        detail={m(KIN_QUIET_NOTIFICATIONS.arrive)}
        wrap
        openLabel={KIN_QUIET_NOTIFICATIONS.change}
        onOpen={() => openKinSettings(router.history, "profile", undefined, "kin-quiet-hours")}
      />
    </KinSettingsSection>
  );
}
