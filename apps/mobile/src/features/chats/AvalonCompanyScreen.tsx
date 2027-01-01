import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_COMPANY_CHANGES } from "@t3tools/client-runtime/avalon/avalonCompanyChanges";
import {
  AVALON_COMPANY,
  AVALON_COUNTRY_FIRST,
  AVALON_COMPANY_SETTINGS,
  AVALON_COMPANY_TEXT,
  avalonCompanyCountrySuggestion,
  avalonCompanyDraftEdit,
  avalonCompanyDraftOf,
  avalonCompanyEmpty,
  avalonCompanyGlance,
  avalonCompanyInput,
  avalonCompanyNamed,
  avalonDeviceRegion,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_PROMISES, avalonPromisesLine } from "@t3tools/client-runtime/avalon/avalonPromises";
import {
  AVALON_WAITS_FOR_OWNER,
  avalonWaitsForOwner,
} from "@t3tools/client-runtime/avalon/avalonWaitsForOwner";
import { avalonZoneLabel, avalonZoneName } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useGT, useLocale, useMessages } from "gt-react-native";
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
import { SettingsRow } from "../settings/components/SettingsRow";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkPrivateMark,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { AvalonTimeZonePicker } from "./components/AvalonTimeZonePicker";
import { AvalonCountryPicker } from "./components/AvalonCountryPicker";
import { AvalonLoadFailed, AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonBillSendersSection } from "./AvalonBillSenders";
import { AvalonCompanyExportSection } from "./AvalonCompanyExport";
import { AvalonRulesSettingsRow } from "./AvalonRulesScreen";
import { AvalonWorkdaysSection } from "./AvalonWorkdays";
import { sayAvalonEngineDone } from "./engine/engineDone";
import { EngineDoneToast } from "./engine/EngineDoneToast";
import { useAvalonEnginePage } from "./engine/useAvalonEngine";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate, useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonCompanyProfile, useAvalonCountryNeeded } from "./state/useAvalonMoney";
import { type AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonCompanyParams = {
  readonly environmentId: string;
  readonly orgId: string;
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
  return <Permitted environmentId={environmentId} orgId={orgId} />;
}

function Permitted(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const allowed = gate === null;
  const { state, refresh } = useAvalonCompanyProfile(props, allowed);
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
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
        {state._tag === "loading" && link === "offline" ? (
          <AvalonGateView
            gate="offline"
            refused={AVALON_COMPANY.onlyOwner}
            label={AVALON_COMPANY.title}
          />
        ) : state._tag === "loading" ? (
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
  return (
    <View className="flex-1">
      <Profile
        {...props}
        profile={state.value}
        stale={state.stale || link === "offline"}
        onRefresh={refresh}
      />
      <EngineDoneToast target={props} />
    </View>
  );
}

function Profile(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly stale: boolean;
    readonly onRefresh: () => void;
  },
) {
  const navigation = useNavigation();
  const gt = useGT();
  const { environmentId, orgId, profile } = props;
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  const canSetRules = useAtomValue(avalonClient.memorySaveRules.permissionAtom(environmentId));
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
    if (outcome.ok && avalonWaitsForOwner(outcome.value))
      sayAvalonEngineDone({ environmentId, orgId }, m(AVALON_WAITS_FOR_OWNER), null);
  };
  const empty = avalonCompanyEmpty(profile);
  const quickCountry = canEdit && (waiting || (profile.country ?? null) === null);
  const region = avalonDeviceRegion();
  const offer =
    canEdit && waiting
      ? avalonCompanyCountrySuggestion(avalonCompanyDraftOf(profile, region, true), region, true)
      : null;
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
      {props.stale ? (
        <AvalonWorkStaleNotice environmentId={environmentId} onRetry={props.onRefresh} />
      ) : null}
      {quickCountry ? (
        <ListSection
          {...(waiting ? { title: m(AVALON_COUNTRY_FIRST.title) } : {})}
          {...(!empty && !profile.country ? { footer: m(AVALON_COUNTRY_FIRST.detail) } : {})}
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
      {waiting || !avalonCompanyNamed(profile) ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {[
            waiting ? m(AVALON_COMPANY.countryRequired) : null,
            avalonCompanyNamed(profile) ? null : m(AVALON_COMPANY.nameNeeded),
          ]
            .filter(Boolean)
            .join("\n")}
        </Text>
      ) : null}
      {empty ? (
        <EmptyState variant="plain" title={AVALON_COMPANY.title} detail={AVALON_COMPANY.empty} />
      ) : (
        avalonCompanyGlance(profile).map((section) => {
          const rows = section.rows.filter((row) => !quickCountry || row.id !== "country");
          if (rows.length === 0) return null;
          return (
            <ListSection key={section.title} title={section.title}>
              {rows.map((row) => (
                <View key={row.id} className="min-h-14 justify-center gap-1 px-4 py-3">
                  <Text className="text-sm text-foreground-muted">{m(row.label)}</Text>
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
      {canEdit ? (
        <ListSection>
          <ListActionRow
            icon="pencil"
            label={empty ? AVALON_COMPANY_SETTINGS.add : AVALON_COMPANY_SETTINGS.editTitle}
            onPress={() => navigation.navigate("AvalonCompanyForm", { environmentId, orgId })}
          />
        </ListSection>
      ) : null}
      <AvalonWorkdaysSection
        environmentId={environmentId}
        orgId={orgId}
        profile={profile}
        canEdit={canEdit}
      />
      {canSetRules ? (
        <ListSection>
          <AvalonRulesSettingsRow environmentId={environmentId} orgId={orgId} />
        </ListSection>
      ) : null}
      <CompanyTimeZone environmentId={environmentId} orgId={orgId} />
      <AvalonBillSendersSection environmentId={environmentId} orgId={orgId} />
      <PromisesRow environmentId={environmentId} orgId={orgId} />
      <ListSection footer={m(AVALON_COMPANY_CHANGES.detail)}>
        <SettingsRow
          labelWholeWords
          icon="clock.arrow.circlepath"
          label={m(AVALON_COMPANY_CHANGES.title)}
          onPress={() => navigation.navigate("AvalonCompanyChanges", { environmentId, orgId })}
        />
      </ListSection>
      <ListSection footer={m(AVALON_COMPANY_TEXT.detail)}>
        <SettingsRow
          labelWholeWords
          icon="doc.text"
          label={m(AVALON_COMPANY_TEXT.title)}
          onPress={() => navigation.navigate("AvalonCompanyText", { environmentId, orgId })}
        />
      </ListSection>
      <AvalonCompanyExportSection environmentId={environmentId} orgId={orgId} />
    </AvalonWorkFrame>
  );
}

/** How many promises and dates are open, and the way in. An older host has no such list. */
function PromisesRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const page = useAvalonEnginePage(props, { space: AVALON_PROMISES.space });
  if (page._tag !== "ready") return null;
  return (
    <ListSection footer={m(avalonPromisesLine(page.value, locale))}>
      <SettingsRow
        labelWholeWords
        icon="flag"
        label={m(AVALON_PROMISES.title)}
        onPress={() =>
          navigation.navigate("AvalonEngine", {
            environmentId: props.environmentId,
            orgId: props.orgId,
            space: AVALON_PROMISES.space,
          })
        }
      />
    </ListSection>
  );
}

/** What check-ins, due days and the agents' times follow, for the whole company. */
function CompanyTimeZone(props: AvalonWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const canSet = useAtomValue(avalonClient.timeZoneSet.permissionAtom(props.environmentId));
  const set = useAtomCommand(avalonClient.timeZoneSet, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const atom = avalonClient.workZone({
    environmentId: props.environmentId,
    input: { orgId: props.orgId },
  });
  const result = useAtomValue(atom);
  const zone = Option.getOrNull(AsyncResult.value(result));
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  if (zone === null)
    return AsyncResult.isFailure(result) ? (
      <ListSection title={AVALON_COMPANY.timeZone}>
        <AvalonLoadFailedRow
          title={gt`Couldn't load the company's time zone`}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(atom)}
        />
      </ListSection>
    ) : link === "offline" ? (
      <ListSection title={AVALON_COMPANY.timeZone}>
        <ListRowLayout label={m(offlinePage.detail)} />
      </ListSection>
    ) : null;
  const about =
    zone.fromHost === true
      ? m(AVALON_COMPANY.timeZoneFromHost)
      : `${AVALON_COMPANY.timeZoneUse} ${m(AVALON_COMPANY.timeZoneStays)}`;
  if (!canSet)
    return (
      <ListSection title={AVALON_COMPANY.timeZone}>
        <ListRowLayout icon="clock" label={avalonZoneLabel(zone.timeZone)} description={about} />
      </ListSection>
    );
  const choose = async (timeZone: string) => {
    setProblem(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(props.environmentId),
      send: () =>
        set({
          environmentId: props.environmentId,
          input: { orgId: props.orgId, timeZone, chosen: true },
        }),
    });
    appAtomRegistry.refresh(atom);
    if (!outcome.ok) setProblem(outcome.problem);
  };
  return (
    <>
      <AvalonTimeZonePicker
        value={avalonZoneName(zone.timeZone)}
        footer={about}
        onChange={(timeZone) => void choose(timeZone)}
      />
      {problem === null ? null : <Notice message={problem} tone="danger" />}
    </>
  );
}
