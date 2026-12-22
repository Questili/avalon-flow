import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_COMPANY,
  avalonCompanyCountrySuggestion,
  avalonCompanyDraftEdit,
  avalonCompanyDraftOf,
  avalonCompanyEmpty,
  avalonCompanyGlance,
  avalonCompanyInput,
  avalonDeviceRegion,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonZoneLabel } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { EnvironmentId, AvalonOrgId, type AvalonCompanyProfile } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkPrivateMark,
} from "./components/AvalonWorkPieces";
import { AvalonCountryPicker } from "./components/AvalonCountryPicker";
import { AvalonLoadFailed, AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonSetUpRow } from "./components/AvalonSectionSwitch";
import { AvalonBankSendersSection } from "./AvalonBankSenders";
import { AvalonBillSendersSection } from "./AvalonBillSenders";
import { AvalonCompanyExportSection } from "./AvalonCompanyExport";
import { AvalonRulesSettingsRow } from "./AvalonRulesScreen";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import { useAvalonCompanyProfile, useAvalonCountryNeeded } from "./state/useAvalonMoney";
import { AVALON_WORK_MILESTONE } from "@t3tools/client-runtime/avalon/avalonWork";
import { useAvalonMilestoneSetting, type AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonCompanyParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly section?: "bankAlerts";
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** The company's legal, tax and bank details, for whoever runs this Avalon and nobody else. */
export function AvalonCompanyScreen({ route }: StaticScreenProps<AvalonCompanyParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <AvalonWorkFrame title={AVALON_COMPANY.title} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_COMPANY.noAvalon} />
      </AvalonWorkFrame>
    );
  }
  return (
    <Permitted
      environmentId={environmentId}
      orgId={orgId}
      bankFirst={route.params.section === "bankAlerts"}
    />
  );
}

function Permitted(props: AvalonWorkTarget & { readonly bankFirst: boolean }) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const allowed = gate === null;
  const { state, refresh } = useAvalonCompanyProfile(props, allowed);
  const back = () => navigation.goBack();
  if (!allowed || state._tag === "refused") {
    return (
      <AvalonWorkFrame title={AVALON_COMPANY.title} onBack={back}>
        <AvalonGateView
          gate={gate ?? "refused"}
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_COMPANY.title}
        />
      </AvalonWorkFrame>
    );
  }
  if (state._tag !== "ready") {
    return (
      <AvalonWorkFrame title={AVALON_COMPANY.title} onBack={back}>
        {state._tag === "loading" ? (
          <AvalonWorkLoading label={AVALON_COMPANY.loading} />
        ) : (
          <AvalonLoadFailed
            title={AVALON_COMPANY.loadFailed}
            cause={state._tag === "failed" ? state.cause : null}
            onRetry={refresh}
          />
        )}
      </AvalonWorkFrame>
    );
  }
  return <Profile {...props} profile={state.value} onRefresh={refresh} />;
}

function Profile(
  props: AvalonWorkTarget & {
    readonly bankFirst: boolean;
    readonly profile: AvalonCompanyProfile;
    readonly onRefresh: () => void;
  },
) {
  const navigation = useNavigation();
  const gt = useGT();
  const { environmentId, orgId, profile } = props;
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  const canSetRules = useAtomValue(avalonClient.memorySaveRules.permissionAtom(environmentId));
  const canSetShell = useAtomValue(avalonClient.shellSet.permissionAtom(environmentId));
  const m = useMessages();
  const waiting = useAvalonCountryNeeded(props);
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const [savingCountry, setSavingCountry] = useState(false);
  const [countryProblem, setCountryProblem] = useState<string | null>(null);
  const saveCountry = async (code: string) => {
    const checked = avalonCompanyInput(
      orgId,
      profile,
      avalonCompanyDraftEdit(avalonCompanyDraftOf(profile), "country", code),
    );
    if (!checked.ok || checked.input === null) return;
    const { input } = checked;
    setSavingCountry(true);
    setCountryProblem(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    setSavingCountry(false);
    props.onRefresh();
    if (!outcome.ok && !outcome.changed) setCountryProblem(outcome.problem);
  };
  const empty = avalonCompanyEmpty(profile);
  const region = avalonDeviceRegion();
  const offer =
    canEdit && waiting
      ? avalonCompanyCountrySuggestion(avalonCompanyDraftOf(profile, region, true), region, true)
      : null;
  const senders = <AvalonBankSendersSection environmentId={environmentId} orgId={orgId} />;
  return (
    <AvalonWorkFrame
      title={AVALON_COMPANY.title}
      form={canEdit}
      onBack={() => navigation.goBack()}
      refresh={{
        accessibilityLabel: gt`Refresh`,
        onPress: () => {
          props.onRefresh();
          appAtomRegistry.refresh(avalonClient.workZone({ environmentId, input: { orgId } }));
          appAtomRegistry.refresh(avalonClient.bankSenders({ environmentId, input: { orgId } }));
          appAtomRegistry.refresh(avalonClient.billSenders({ environmentId, input: { orgId } }));
        },
      }}
    >
      <View className="flex-row items-start gap-2 px-2">
        <View className="pt-0.5">
          <AvalonWorkPrivateMark label="" />
        </View>
        <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
          {AVALON_COMPANY.private}
        </Text>
      </View>
      {props.bankFirst ? senders : null}
      {canEdit ? (
        <ListSection
          {...(waiting ? { title: AVALON_MONEY.countryFirst.title } : {})}
          {...(!empty && !profile.country ? { footer: AVALON_MONEY.countryFirst.detail } : {})}
        >
          {offer === null || region === null ? null : (
            <ListActionRow
              icon="globe"
              label={offer.label}
              disabled={savingCountry}
              loading={savingCountry}
              onPress={() => void saveCountry(region)}
            />
          )}
          <AvalonCountryPicker
            label={AVALON_COMPANY.country}
            value={profile.country ?? null}
            disabled={savingCountry}
            onPick={(code) => void saveCountry(code)}
          />
          {countryProblem === null ? null : <Notice message={countryProblem} tone="danger" />}
        </ListSection>
      ) : null}
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {[
          waiting ? m(AVALON_COMPANY.countryRequired) : null,
          profile.legalName === null ? m(AVALON_COMPANY.templateName) : null,
          m(AVALON_COMPANY.templateOptional),
          m(AVALON_COMPANY.finishOnComputer),
        ]
          .filter(Boolean)
          .join("\n")}
      </Text>
      {empty ? (
        <EmptyState variant="plain" title={AVALON_COMPANY.title} detail={AVALON_COMPANY.empty} />
      ) : (
        avalonCompanyGlance(profile).map((section) => {
          const rows = section.rows.filter((row) => !canEdit || row.id !== "country");
          if (rows.length === 0) return null;
          return (
            <ListSection key={section.title} title={section.title}>
              {rows.map((row) => (
                <View key={row.id} className="min-h-14 justify-center gap-1 px-4 py-3">
                  <Text className="text-sm text-foreground-muted">{row.label}</Text>
                  <Text
                    textRole="body"
                    selectable={!row.missing}
                    className={row.missing ? "text-foreground-muted" : "text-foreground"}
                  >
                    {row.value}
                  </Text>
                </View>
              ))}
            </ListSection>
          );
        })
      )}
      {canSetShell ? <AvalonSetUpRow environmentId={environmentId} orgId={orgId} /> : null}
      {canSetRules ? (
        <ListSection>
          <AvalonRulesSettingsRow environmentId={environmentId} orgId={orgId} />
        </ListSection>
      ) : null}
      <CompanyTimeZone environmentId={environmentId} orgId={orgId} />
      <MilestoneSetting environmentId={environmentId} orgId={orgId} />
      {props.bankFirst ? null : senders}
      <AvalonBillSendersSection environmentId={environmentId} orgId={orgId} />
      <AvalonCompanyExportSection environmentId={environmentId} orgId={orgId} />
    </AvalonWorkFrame>
  );
}

/** What check-ins, due days and the agents' times follow; the owner's phone keeps it set. */
function CompanyTimeZone(props: AvalonWorkTarget) {
  const gt = useGT();
  const atom = avalonClient.workZone({
    environmentId: props.environmentId,
    input: { orgId: props.orgId },
  });
  const result = useAtomValue(atom);
  const zone = Option.getOrNull(AsyncResult.value(result));
  if (zone === null)
    return AsyncResult.isFailure(result) ? (
      <ListSection title={AVALON_COMPANY.timeZone}>
        <AvalonLoadFailedRow
          title={gt`Couldn't load the company's time zone`}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(atom)}
        />
      </ListSection>
    ) : null;
  return (
    <ListSection title={AVALON_COMPANY.timeZone}>
      <ListRowLayout
        icon="clock"
        label={avalonZoneLabel(zone.timeZone)}
        description={
          zone.fromHost === true
            ? AVALON_COMPANY.timeZoneFromHost
            : `${AVALON_COMPANY.timeZoneUse} ${AVALON_COMPANY.timeZoneFollows}`
        }
      />
    </ListSection>
  );
}

function MilestoneSetting(props: AvalonWorkTarget) {
  const m = useMessages();
  const setting = useAvalonMilestoneSetting(props);
  return (
    <ListSection title={m(AVALON_WORK_MILESTONE.setting)} footer={m(AVALON_WORK_MILESTONE.hint)}>
      {setting.failed ? (
        <AvalonLoadFailedRow
          title={m(AVALON_WORK_MILESTONE.loadFailed)}
          cause={null}
          onRetry={setting.refresh}
        />
      ) : (
        AVALON_WORK_MILESTONE.options.map((option) => (
          <ListActionRow
            key={option.value}
            label={m(option.label)}
            {...(option.value === setting.value ? { icon: "checkmark" as const } : {})}
            disabled={setting.disabled}
            onPress={() => {
              if (option.value !== setting.value) void setting.change(option.value);
            }}
          />
        ))
      )}
      {setting.problem === null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-4 py-2 text-danger-foreground"
        >
          {setting.problem}
        </Text>
      )}
    </ListSection>
  );
}
