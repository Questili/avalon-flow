import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_WEEKDAYS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  AVALON_WORKDAYS,
  avalonWorkdaysDraftOf,
  avalonWorkdaysInput,
  avalonWorkdaysRead,
} from "@t3tools/client-runtime/avalon/avalonWorkdays";
import type { AvalonCompanyProfile } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { useAtomCommand } from "../../state/use-atom-command";

import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonGateView,
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/AvalonFormShell";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import { useAvalonCompanyProfile } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** Which days the company works, under Company details. */
export function AvalonWorkdaysSection(
  props: AvalonWorkTarget & { readonly profile: AvalonCompanyProfile; readonly canEdit: boolean },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const [now] = useState(avalonNow);
  const read = avalonWorkdaysRead(props.profile, now, m);
  return (
    <ListSection title={m(AVALON_WORKDAYS.title)} footer={m(AVALON_WORKDAYS.detail)}>
      {[
        { label: m(AVALON_WORKDAYS.off), value: read.off },
        { label: m(AVALON_WORKDAYS.holidays), value: read.holidays },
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
          label={m(AVALON_WORKDAYS.edit)}
          onPress={() =>
            navigation.navigate("AvalonWorkdaysForm", {
              environmentId: props.environmentId,
              orgId: props.orgId,
            })
          }
        />
      ) : null}
    </ListSection>
  );
}

export type AvalonWorkdaysFormParams = { readonly environmentId: string; readonly orgId: string };

export function AvalonWorkdaysFormScreen({ route }: StaticScreenProps<AvalonWorkdaysFormParams>) {
  const m = useMessages();
  const target = targetOf(route.params);
  return target === null ? (
    <FormMessage title={m(AVALON_WORKDAYS.edit)}>{NO_LINK}</FormMessage>
  ) : (
    <WorkdaysRead {...target} />
  );
}

function WorkdaysRead(props: AvalonWorkTarget) {
  const m = useMessages();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(props.environmentId));
  const { state, refresh } = useAvalonCompanyProfile(props, gate === null);
  if (gate === null && canEdit && state._tag === "ready")
    return <WorkdaysForm {...props} profile={state.value} refresh={refresh} />;
  return (
    <FormMessage title={m(AVALON_WORKDAYS.edit)}>
      {gate !== null || !canEdit || state._tag === "refused" ? (
        <AvalonGateView
          gate={gate ?? "refused"}
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_COMPANY.title}
        />
      ) : state._tag === "loading" ? (
        <AvalonWorkLoading label={AVALON_COMPANY.loading} />
      ) : (
        <AvalonLoadFailed
          variant="sheet"
          title={AVALON_COMPANY.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      )}
    </FormMessage>
  );
}

function WorkdaysForm(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly refresh: () => void;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const [opened] = useState(() => avalonWorkdaysDraftOf(profile));
  const [draft, setDraft] = useState(opened);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(opened, draft));
  const save = async () => {
    const checked = avalonWorkdaysInput(orgId, profile, draft, m);
    setProblem(checked.ok ? null : checked.problem);
    if (!checked.ok) return;
    const { input } = checked;
    if (input !== null) {
      setSaving(true);
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () => set({ environmentId, input }),
      });
      setSaving(false);
      props.refresh();
      if (!outcome.ok)
        return setProblem(outcome.changed ? AVALON_COMPANY.changed : outcome.problem);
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
      title={m(AVALON_WORKDAYS.edit)}
      submit={AVALON_COMPANY.save}
      saving={saving}
      canSave
      problem={problem}
      onSave={() => void save()}
    >
      <ListSection title={m(AVALON_WORKDAYS.off)}>
        {AVALON_WEEKDAYS.map(({ day, long }) => (
          <ListChoiceRow
            key={day}
            label={long}
            selected={draft.daysOff.includes(day)}
            disabled={saving}
            onPress={() => toggle(day)}
          />
        ))}
      </ListSection>
      <ListSection
        footer={[AVALON_WORKDAYS.holidaysHelp, AVALON_WORKDAYS.past, AVALON_WORKDAYS.later]
          .map((line) => m(line))
          .join(" ")}
      >
        <AvalonWorkTextField
          label={m(AVALON_WORKDAYS.holidays)}
          value={draft.holidays}
          placeholder={m(AVALON_WORKDAYS.example)}
          multiline
          disabled={saving}
          onChangeText={(holidays) => change({ holidays })}
        />
      </ListSection>
    </FormShell>
  );
}
