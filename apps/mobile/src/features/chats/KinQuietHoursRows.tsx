import { KIN_QUIET_NOTIFICATIONS, kinQuietSource } from "@t3tools/client-runtime/kin/kinProfiles";
import type { KinPeopleProfilesResult, KinPersonId } from "@t3tools/contracts";

import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsSection } from "../settings/components/SettingsSection";

/**
 * The quiet hours that silence this person's alerts and whose they are. The hours themselves are
 * set in their profile.
 */
export function KinQuietHoursRows(props: {
  readonly profiles: KinPeopleProfilesResult;
  readonly personId: KinPersonId;
}) {
  const profile = props.profiles.profiles.find((one) => one.personId === props.personId);
  if (profile === undefined) return null;
  return (
    <SettingsSection title={KIN_QUIET_NOTIFICATIONS.title}>
      <ListRowLayout
        icon="moon"
        label={kinQuietSource(profile, {
          companyQuiet: props.profiles.quietHours,
          isOwner: props.profiles.ownerPersonId === profile.personId,
        })}
        description={KIN_QUIET_NOTIFICATIONS.arrive}
      />
    </SettingsSection>
  );
}
