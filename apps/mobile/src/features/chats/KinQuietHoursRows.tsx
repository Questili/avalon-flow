import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_QUIET_NOTIFICATIONS,
  kinMayEditProfile,
  kinQuietLine,
} from "@t3tools/client-runtime/kin/kinProfiles";
import type { KinPeopleProfilesResult, KinPersonId } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";

import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { kinClient } from "./state/kinClient";
import { useKinWorkZone, type KinWorkTarget } from "./state/useKinWork";

export function KinQuietHoursRows(
  props: KinWorkTarget & {
    readonly profiles: KinPeopleProfilesResult;
    readonly personId: KinPersonId;
  },
) {
  const { environmentId, orgId, profiles, personId } = props;
  const navigation = useNavigation();
  const locale = useLocale();
  const m = useMessages();
  const { zone } = useKinWorkZone(props);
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
  const label = kinQuietLine(
    profile,
    {
      companyQuiet: profiles.quietHours,
      companyZone: zone,
      isOwner: profiles.ownerPersonId === personId,
    },
    locale,
    m,
  );
  return (
    <SettingsSection
      title={KIN_QUIET_NOTIFICATIONS.title}
      footer={m(KIN_QUIET_NOTIFICATIONS.arrive)}
    >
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
