import { useMessages } from "gt-react-native";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_CLIENTS,
  AVALON_SHORT_FORMS,
  AVALON_TOUCH_KINDS,
  avalonFormDayText,
  avalonLocalDay,
  avalonTouchAt,
  avalonShortFormFold,
  avalonTouchNext,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkDueChoices,
  avalonWorkDueLabel,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonTouchKind,
} from "@t3tools/contracts";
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
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AvalonWorkFrame,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";

export type AvalonTouchFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly party: string;
  readonly zone?: string | null;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);
const FOLD = avalonShortFormFold("touch");

/** Only the optional follow-up is under More. */
export function AvalonTouchFormScreen({ route }: StaticScreenProps<AvalonTouchFormParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const party = Option.getOrNull(decodeKey(route.params.party));
  const log = useAtomCommand(avalonClient.workTouchLog, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const [kind, setKind] = useState<AvalonTouchKind>("call");
  const zone = route.params.zone ?? null;
  const [note, setNote] = useState("");
  const [nextTitle, setNextTitle] = useState("");
  const [nextDay, setNextDay] = useState("");
  const [opened] = useState(() => new Date());
  const today = avalonLocalDay(opened, zone);
  const [day, setDay] = useState(today);
  const choices = [0, 1, 2].map((back) => {
    const value = avalonLocalDay(opened, zone, back);
    return { day: value, label: avalonWorkDueLabel(value, opened, zone) };
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const leave = useAvalonAskBeforeDiscard(
    kind !== "call" ||
      day !== today ||
      [note, nextTitle, nextDay].some((typed) => typed.trim() !== ""),
  );
  if (environmentId === null || orgId === null || party === null)
    return (
      <AvalonWorkFrame form title={AVALON_CLIENTS.logContact} onClose={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't open anything"
          detail="Open the client and log contact from there."
        />
      </AvalonWorkFrame>
    );
  const save = async () => {
    if (saving) return;
    const next = avalonTouchNext(nextTitle, nextDay);
    if (next !== undefined && "problem" in next) return setFailed(next.problem);
    setSaving(true);
    setFailed(null);
    const now = new Date();
    const at = avalonTouchAt(day, now, zone);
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
        avalonFailureText(
          squashAtomCommandFailure(result),
          AVALON_CLIENTS.touchFailed,
          undefined,
          m,
        ),
      );
    appAtomRegistry.refresh(
      avalonClient.workClient({ environmentId, input: { orgId, key: party } }),
    );
    leave();
    navigation.goBack();
  };
  return (
    <AvalonWorkFrame
      form
      title={AVALON_CLIENTS.logContact}
      onClose={() => navigation.goBack()}
      confirm={{
        label: AVALON_CLIENTS.touchSave,
        onPress: () => void save(),
        loading: saving,
        disabled: saving,
      }}
    >
      {failed ? <Notice message={failed} onDismiss={() => setFailed(null)} /> : null}
      <View className="gap-2">
        <Text className="px-2 text-sm text-foreground-muted">{AVALON_CLIENTS.touchKind}</Text>
        <View className="flex-row flex-wrap gap-2">
          {AVALON_TOUCH_KINDS.map((option) => (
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
        <AvalonDayField
          label={AVALON_CLIENTS.touchWhen}
          day={day}
          detail={avalonFormDayText(day)}
          zone={zone}
          now={opened}
          none={null}
          choices={choices}
          latest={today}
          onPick={(value) => setDay(value ?? today)}
          disabled={saving}
        />
        <AvalonWorkTextField
          label={m(AVALON_CLIENTS.touchNote)}
          value={note}
          multiline
          autoFocus
          disabled={saving}
          maxLength={4_000}
          onChangeText={setNote}
        />
      </ListSection>
      <AvalonPageFold title={AVALON_SHORT_FORMS.more} summary={FOLD.moreLine}>
        <ListSection>
          <AvalonWorkTextField
            label={AVALON_CLIENTS.nextStepTitle}
            value={nextTitle}
            disabled={saving}
            maxLength={280}
            placeholder={AVALON_CLIENTS.nextStepPlaceholder}
            onChangeText={setNextTitle}
          />
        </ListSection>
        {nextTitle.trim() === "" ? null : (
          <View className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">
              {AVALON_CLIENTS.nextStepWhen}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label={AVALON_WORK_NEW_COPY.noDue}
                selected={nextDay === ""}
                disabled={saving}
                onPress={() => setNextDay("")}
              />
              {avalonWorkDueChoices(opened, zone).map((choice) => (
                <Chip
                  key={choice.day}
                  label={choice.label}
                  accessibilityLabel={`${choice.label}, ${avalonWorkDueLabel(choice.day, opened, zone)}`}
                  selected={nextDay === choice.day}
                  disabled={saving}
                  onPress={() => setNextDay(choice.day)}
                />
              ))}
            </View>
          </View>
        )}
      </AvalonPageFold>
    </AvalonWorkFrame>
  );
}
