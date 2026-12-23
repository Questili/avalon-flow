import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_WEEKDAYS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { KIN_COMPANY } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  KIN_WORKDAYS,
  kinClockText,
  kinWorkdaysDraftOf,
  kinWorkdaysInput,
  kinWorkdaysRead,
} from "@t3tools/client-runtime/kin/kinWorkdays";
import type { KinCompanyProfile } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { TimeField } from "../../components/ui/TimeField";
import { useAtomCommand } from "../../state/use-atom-command";

import { KinWorkTextField, useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/KinFormShell";
import { KinCompanyEditing } from "./KinCompanyForm";
import { kinClient } from "./state/kinClient";
import { kinHostConnected } from "./state/useKinHost";
import type { KinWorkTarget } from "./state/useKinWork";

/** Which days the company works, under Company details. */
export function KinWorkdaysSection(
  props: KinWorkTarget & { readonly profile: KinCompanyProfile; readonly canEdit: boolean },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const [now] = useState(kinNow);
  const read = kinWorkdaysRead(props.profile, now, m, useLocale());
  return (
    <ListSection title={m(KIN_WORKDAYS.title)} footer={m(KIN_WORKDAYS.detail)}>
      {[
        { label: m(KIN_WORKDAYS.off), value: read.off },
        { label: m(KIN_WORKDAYS.hours), value: read.hours },
        { label: m(KIN_WORKDAYS.holidays), value: read.holidays },
      ].map((row) => (
        <View key={row.label} className="min-h-14 justify-center gap-1 px-4 py-3">
          <Text className="text-sm text-foreground-muted">{row.label}</Text>
          <Text textRole="body" className="text-foreground">
            {row.value}
          </Text>
        </View>
      ))}
      {props.canEdit ? (
        <ListActionRow
          icon="pencil"
          label={m(KIN_WORKDAYS.edit)}
          onPress={() =>
            navigation.navigate("KinWorkdaysForm", {
              environmentId: props.environmentId,
              orgId: props.orgId,
            })
          }
        />
      ) : null}
    </ListSection>
  );
}

export type KinWorkdaysFormParams = { readonly environmentId: string; readonly orgId: string };

export function KinWorkdaysFormScreen({ route }: StaticScreenProps<KinWorkdaysFormParams>) {
  const m = useMessages();
  const target = targetOf(route.params);
  return target === null ? (
    <FormMessage title={m(KIN_WORKDAYS.edit)}>{NO_LINK}</FormMessage>
  ) : (
    <KinCompanyEditing {...target} title={m(KIN_WORKDAYS.edit)} form={WorkdaysForm} />
  );
}

function WorkdaysForm(
  props: KinWorkTarget & { readonly profile: KinCompanyProfile; readonly refresh: () => void },
) {
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(kinClient.companyProfileSet, { reportFailure: false });
  const [opened] = useState(() => kinWorkdaysDraftOf(profile));
  const [draft, setDraft] = useState(opened);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useKinAskBeforeDiscard(kinFormTyped(opened, draft));
  const save = async () => {
    const checked = kinWorkdaysInput(orgId, profile, draft, m);
    setProblem(checked.ok ? null : checked.problem);
    if (!checked.ok) return;
    const { input } = checked;
    if (input !== null) {
      setSaving(true);
      const outcome = await kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () => set({ environmentId, input }),
      });
      setSaving(false);
      props.refresh();
      if (!outcome.ok) return setProblem(outcome.changed ? KIN_COMPANY.changed : outcome.problem);
    }
    leave();
    navigation.goBack();
  };
  const change = (typed: Partial<typeof draft>) => {
    setDraft({ ...draft, ...typed });
    setProblem(null);
  };
  const toggle = (day: number) =>
    change({
      daysOff: draft.daysOff.includes(day)
        ? draft.daysOff.filter((one) => one !== day)
        : [...draft.daysOff, day].sort((a, b) => a - b),
    });
  return (
    <FormShell
      title={m(KIN_WORKDAYS.edit)}
      submit={KIN_COMPANY.save}
      saving={saving}
      canSave
      problem={problem}
      onSave={() => void save()}
    >
      <ListSection title={m(KIN_WORKDAYS.off)}>
        {KIN_WEEKDAYS.map(({ day, long }) => (
          <ListChoiceRow
            key={day}
            label={long}
            selected={draft.daysOff.includes(day)}
            disabled={saving}
            onPress={() => toggle(day)}
          />
        ))}
      </ListSection>
      <ListSection title={m(KIN_WORKDAYS.hours)}>
        <TimeField
          label={m(KIN_WORKDAYS.opens)}
          time={draft.from}
          shown={kinClockText(draft.from, locale)}
          is24Hour={kinClockText("13:00", locale).includes("13")}
          disabled={saving}
          onPick={(from) => change({ from })}
        />
        <TimeField
          label={m(KIN_WORKDAYS.closes)}
          time={draft.to}
          shown={kinClockText(draft.to, locale)}
          is24Hour={kinClockText("13:00", locale).includes("13")}
          disabled={saving}
          onPick={(to) => change({ to })}
        />
      </ListSection>
      <ListSection
        footer={[KIN_WORKDAYS.holidaysHelp, KIN_WORKDAYS.past, KIN_WORKDAYS.later]
          .map((line) => m(line))
          .join(" ")}
      >
        <KinWorkTextField
          label={m(KIN_WORKDAYS.holidays)}
          value={draft.holidays}
          placeholder={m(KIN_WORKDAYS.example)}
          multiline
          disabled={saving}
          onChangeText={(holidays) => change({ holidays })}
        />
      </ListSection>
    </FormShell>
  );
}
