import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_PROFILE_COPY,
  AVALON_QUIET_NOTIFICATIONS,
  avalonDraftQuietHours,
  avalonMayEditProfile,
  avalonProfileDraft,
  avalonQuietLine,
  avalonSetQuietOn,
  type AvalonProfileHolding,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleProfilesResult,
  AvalonPersonQuietHours,
} from "@t3tools/contracts/avalonPeople";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { AvalonWorkToggleRow } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";

function sameQuietHours(
  a: AvalonPersonQuietHours | undefined,
  b: AvalonPersonQuietHours | undefined,
): boolean {
  return a?.from === b?.from && a?.to === b?.to;
}

/**
 * Quiet hours in Settings › Notifications: the switch toggles immediately (matching web), and
 * while quiet hours are on, a second row opens their start and end times.
 */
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
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Holds the toggled value until the server value moves off what was read at toggle time.
  const [sent, setSent] = useState<{
    readonly quiet: AvalonPersonQuietHours;
    readonly before: AvalonPersonQuietHours | undefined;
  } | null>(null);
  // Restores the person's prior times when toggling quiet hours off and back on.
  const [last, setLast] = useState<AvalonPersonQuietHours | null>(null);

  const read = profiles.profiles.find((one) => one.personId === personId);
  if (read === undefined) return null;

  const serverChanged = sent !== null && !sameQuietHours(read.quietHours, sent.before);
  if (sent !== null && !busy && (serverChanged || sameQuietHours(read.quietHours, sent.quiet))) {
    setSent(null);
  }
  const activeSent = sent !== null && !serverChanged ? sent.quiet : null;
  const profile = activeSent !== null ? { ...read, quietHours: activeSent } : read;

  const holding: AvalonProfileHolding = {
    companyQuiet: profiles.quietHours,
    companyZone: zone,
    isOwner: profiles.ownerPersonId === personId,
  };
  const draft = avalonProfileDraft(profile, holding);
  const editable =
    allowed &&
    avalonMayEditProfile({
      viewerPersonId: personId,
      ownerPersonId: profiles.ownerPersonId,
      personId,
      canEdit: read.canEdit,
    });
  const label = avalonQuietLine(profile, holding, locale, m);

  const toggle = async (on: boolean) => {
    if (busy) return;
    if (!on) setLast({ from: draft.quietFrom, to: draft.quietTo });
    const base = on && last !== null ? { ...draft, quietFrom: last.from, quietTo: last.to } : draft;
    const quietHours = avalonDraftQuietHours(avalonSetQuietOn(base, on));
    setBusy(true);
    setProblem(null);
    setSent({ quiet: quietHours, before: read.quietHours });
    const outcome = await update({
      environmentId,
      input: { orgId, personId, quietHours },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) {
      appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }));
      return;
    }
    setSent(null);
    setProblem(
      avalonFailureText(
        squashAtomCommandFailure(outcome),
        AVALON_PROFILE_COPY.failed,
        undefined,
        m,
      ),
    );
  };

  return (
    <SettingsSection
      title={AVALON_QUIET_NOTIFICATIONS.title}
      footer={m(AVALON_QUIET_NOTIFICATIONS.arrive)}
    >
      {editable ? (
        <>
          <AvalonWorkToggleRow
            label={AVALON_QUIET_NOTIFICATIONS.title}
            description={label}
            value={draft.quietOn}
            disabled={busy}
            onValueChange={(on) => void toggle(on)}
          />
          {draft.quietOn ? (
            <View className="border-t border-border-subtle">
              <SettingsRow
                icon="clock"
                label={AVALON_QUIET_NOTIFICATIONS.change}
                onPress={() =>
                  navigation.navigate("AvalonProfileEdit", {
                    environmentId,
                    orgId,
                    personId,
                    section: "quietHours",
                  })
                }
              />
            </View>
          ) : null}
          {problem === null ? null : (
            <View className="px-4 pb-3">
              <ErrorBanner message={problem} />
            </View>
          )}
        </>
      ) : (
        <ListRowLayout icon="moon" label={label} />
      )}
    </SettingsSection>
  );
}
