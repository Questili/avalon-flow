import { useMessages } from "gt-react-native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_CLIENTS,
  KIN_SHORT_FORMS,
  KIN_TOUCH_KINDS,
  kinFormDayText,
  kinLocalDay,
  kinTouchAt,
  kinShortFormFold,
  kinTouchNext,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  KIN_WORK_NEW_COPY,
  kinWorkDueChoices,
  kinWorkDueLabel,
} from "@t3tools/client-runtime/kin/kinWork";
import { EnvironmentId, KinOrgId, KinRecordKey, type KinTouchKind } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { KinDayField } from "./components/KinDayField";
import { KinPageFold } from "./components/KinPageFold";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinWorkFrame, KinWorkTextField, useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";

export type KinTouchFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly party: string;
  readonly zone?: string | null;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeKey = Schema.decodeUnknownOption(KinRecordKey);
const FOLD = kinShortFormFold("touch");

/** Only the optional follow-up is under More. */
export function KinTouchFormScreen({ route }: StaticScreenProps<KinTouchFormParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const party = Option.getOrNull(decodeKey(route.params.party));
  const log = useAtomCommand(kinClient.workTouchLog, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const [kind, setKind] = useState<KinTouchKind>("call");
  const zone = route.params.zone ?? null;
  const [note, setNote] = useState("");
  const [nextTitle, setNextTitle] = useState("");
  const [nextDay, setNextDay] = useState("");
  const [opened] = useState(() => new Date());
  const today = kinLocalDay(opened, zone);
  const [day, setDay] = useState(today);
  const choices = [0, 1, 2].map((back) => {
    const value = kinLocalDay(opened, zone, back);
    return { day: value, label: kinWorkDueLabel(value, opened, zone) };
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const leave = useKinAskBeforeDiscard(
    kind !== "call" ||
      day !== today ||
      [note, nextTitle, nextDay].some((typed) => typed.trim() !== ""),
  );
  if (environmentId === null || orgId === null || party === null)
    return (
      <KinWorkFrame form title={KIN_CLIENTS.logContact} onClose={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't open anything"
          detail="Open the client and log contact from there."
        />
      </KinWorkFrame>
    );
  const save = async () => {
    if (saving) return;
    const next = kinTouchNext(nextTitle, nextDay);
    if (next !== undefined && "problem" in next) return setFailed(next.problem);
    setSaving(true);
    setFailed(null);
    const now = new Date();
    const at = kinTouchAt(day, now, zone);
    const result = await log({
      environmentId,
      input: {
        orgId,
        party,
        kind,
        ...(note.trim() === "" ? {} : { note: note.trim() }),
        ...(at === undefined ? {} : { at }),
        ...(next === undefined ? {} : { next }),
        clientRequestId: requestId,
      },
    });
    setSaving(false);
    if (result._tag !== "Success")
      return setFailed(
        kinFailureText(squashAtomCommandFailure(result), KIN_CLIENTS.touchFailed, undefined, m),
      );
    appAtomRegistry.refresh(kinClient.workClient({ environmentId, input: { orgId, key: party } }));
    leave();
    navigation.goBack();
  };
  return (
    <KinWorkFrame
      form
      title={KIN_CLIENTS.logContact}
      onClose={() => navigation.goBack()}
      confirm={{
        label: KIN_CLIENTS.touchSave,
        onPress: () => void save(),
        loading: saving,
        disabled: saving,
      }}
    >
      {failed ? <Notice message={failed} onDismiss={() => setFailed(null)} /> : null}
      <View className="gap-2">
        <Text className="px-2 text-sm text-foreground-muted">{KIN_CLIENTS.touchKind}</Text>
        <View className="flex-row flex-wrap gap-2">
          {KIN_TOUCH_KINDS.map((option) => (
            <Chip
              key={option.id}
              label={option.label}
              selected={kind === option.id}
              disabled={saving}
              onPress={() => setKind(option.id)}
            />
          ))}
        </View>
      </View>
      <ListSection>
        <KinDayField
          label={KIN_CLIENTS.touchWhen}
          day={day}
          detail={kinFormDayText(day)}
          zone={zone}
          now={opened}
          none={null}
          choices={choices}
          latest={today}
          onPick={(value) => setDay(value ?? today)}
          disabled={saving}
        />
        <KinWorkTextField
          label={m(KIN_CLIENTS.touchNote)}
          value={note}
          multiline
          autoFocus
          disabled={saving}
          maxLength={4_000}
          onChangeText={setNote}
        />
      </ListSection>
      <KinPageFold title={KIN_SHORT_FORMS.more} summary={FOLD.moreLine}>
        <ListSection>
          <KinWorkTextField
            label={KIN_CLIENTS.nextStepTitle}
            value={nextTitle}
            disabled={saving}
            maxLength={280}
            placeholder={KIN_CLIENTS.nextStepPlaceholder}
            onChangeText={setNextTitle}
          />
        </ListSection>
        {nextTitle.trim() === "" ? null : (
          <View className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">{KIN_CLIENTS.nextStepWhen}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label={KIN_WORK_NEW_COPY.noDue}
                selected={nextDay === ""}
                disabled={saving}
                onPress={() => setNextDay("")}
              />
              {kinWorkDueChoices(opened, zone).map((choice) => (
                <Chip
                  key={choice.day}
                  label={choice.label}
                  accessibilityLabel={`${choice.label}, ${kinWorkDueLabel(choice.day, opened, zone)}`}
                  selected={nextDay === choice.day}
                  disabled={saving}
                  onPress={() => setNextDay(choice.day)}
                />
              ))}
            </View>
          </View>
        )}
      </KinPageFold>
    </KinWorkFrame>
  );
}
