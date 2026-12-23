import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_QUIET_NOTIFICATIONS,
  avalonMayEditProfile,
  avalonQuietLine,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import type { AvalonPeopleProfilesResult, AvalonPersonId } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";

import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";

export function AvalonQuietHoursRows(
  props: AvalonWorkTarget & {
    readonly profiles: AvalonPeopleProfilesResult;
    readonly personId: AvalonPersonId;
  },
) {
  const { environmentId, orgId, profiles, personId } = props;
  const navigation = useNavigation();
  const locale = useLocale();
  const m = useMessages();
  const { zone } = useAvalonWorkZone(props);
  const allowed = useAtomValue(avalonClient.profileUpdate.permissionAtom(environmentId));
  const profile = profiles.profiles.find((one) => one.personId === personId);
  if (profile === undefined) return null;
  const editable =
    allowed &&
    avalonMayEditProfile({
      viewerPersonId: personId,
      ownerPersonId: profiles.ownerPersonId,
      personId,
      canEdit: profile.canEdit,
    });
  const label = avalonQuietLine(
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
      title={AVALON_QUIET_NOTIFICATIONS.title}
      footer={m(AVALON_QUIET_NOTIFICATIONS.arrive)}
    >
      {editable ? (
        <SettingsRow
          icon="moon"
          label={label}
          onPress={() =>
            navigation.navigate("AvalonProfileEdit", {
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
