import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_QUIET_NOTIFICATIONS,
  kinMayEditProfile,
  kinQuietSource,
} from "@t3tools/client-runtime/kin/kinProfiles";
import type { KinPeopleProfilesResult, KinPersonId } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";

import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { kinClient } from "./state/kinClient";
import type { KinWorkTarget } from "./state/useKinWork";

export function KinQuietHoursRows(
  props: KinWorkTarget & {
    readonly profiles: KinPeopleProfilesResult;
    readonly personId: KinPersonId;
  },
) {
  const { environmentId, orgId, profiles, personId } = props;
  const navigation = useNavigation();
  const locale = useLocale();
  const allowed = useAtomValue(kinClient.profileUpdate.permissionAtom(environmentId));
  const profile = profiles.profiles.find((one) => one.personId === personId);
  if (profile === undefined) return null;
  const editable =
    allowed &&
    kinMayEditProfile({
      viewerPersonId: personId,
      ownerPersonId: profiles.ownerPersonId,
      personId,
      canEdit: profile.canEdit,
    });
  const label = kinQuietSource(
    profile,
    {
      companyQuiet: profiles.quietHours,
      isOwner: profiles.ownerPersonId === personId,
    },
    locale,
  );
  return (
    <SettingsSection title={KIN_QUIET_NOTIFICATIONS.title} footer={KIN_QUIET_NOTIFICATIONS.arrive}>
      {editable ? (
        <SettingsRow
          icon="moon"
          label={label}
          onPress={() =>
            navigation.navigate("KinProfileEdit", {
              environmentId,
              orgId,
              personId,
              section: "quietHours",
            })
          }
        />
      ) : (
        <ListRowLayout icon="moon" label={label} />
      )}
    </SettingsSection>
  );
}
