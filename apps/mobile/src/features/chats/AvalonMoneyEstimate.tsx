import { msg, useMessages } from "gt-react-native";
import {
  AVALON_RETRY,
  AVALON_CHECK_CONNECTION,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_CURRENCY,
  avalonCurrencyName,
  avalonInvoiceCurrency,
  avalonRateInput,
  avalonRateLine,
  avalonSettled,
  avalonSettledPayment,
  type AvalonRateDraft,
  type AvalonRates,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  avalonNoOwnRatesLine,
  avalonRatesLine,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonCompanyProfile,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { cn } from "../../lib/cn";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { useAvalonCompanyProfile } from "./state/useAvalonMoney";
import { avalonHostConnected } from "./state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";

/** "about ₹x" in a quieter style; a tap says what rate and day it is from. */
export function AvalonEstimateText(props: {
  readonly text: string;
  readonly basis: string | ReadonlyArray<string>;
  readonly align?: "start" | "end";
}) {
  const basis = typeof props.basis === "string" ? props.basis : props.basis.join("\n");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.text}, ${AVALON_CURRENCY.estimate.toLowerCase()}`}
      accessibilityHint="Says which rate it uses"
      hitSlop={6}
      onPress={() =>
        Dialog.alert(AVALON_CURRENCY.estimate, `${basis}\n\n${AVALON_CURRENCY.exactStays}`)
      }
      className={cn("active:opacity-60", props.align === "end" && "items-end")}
    >
      <Text textRole="footnote" className="tabular-nums text-foreground-muted">
        {props.text}
      </Text>
    </Pressable>
  );
}

/** "Set a rate for USD": no estimate is shown without one, so this is the way to get it. */
export function AvalonSetRateLink(
  props: AvalonWorkTarget & { readonly currencies: ReadonlyArray<string> },
) {
  const navigation = useNavigation();
  const allowed = useAtomValue(avalonClient.companyProfileSet.permissionAtom(props.environmentId));
  const first = props.currencies[0];
  if (!allowed || first === undefined) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        navigation.navigate("AvalonRates", {
          environmentId: String(props.environmentId),
          orgId: String(props.orgId),
          currency: first,
        })
      }
      className="min-h-12 justify-center active:opacity-60"
    >
      <Text textRole="footnote" className="font-t3-medium text-primary-text">
        {`${AVALON_CURRENCY.setRate} for ${props.currencies.join(" and ")}`}
      </Text>
    </Pressable>
  );
}

export type AvalonRatesParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly currency?: string;
  readonly rate?: string;
  readonly asOf?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

function Frame(props: { readonly onClose: () => void; readonly children: React.ReactNode }) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_CURRENCY.rates} onClose={props.onClose} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** The owner's rates for estimates: one per currency, each with the day it was true. */
export function AvalonRatesScreen({ route }: StaticScreenProps<AvalonRatesParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const close = () => navigation.goBack();
  const profile = useAvalonCompanyProfile(
    { environmentId: environmentId ?? ("" as EnvironmentId), orgId: orgId ?? ("" as AvalonOrgId) },
    environmentId !== null && orgId !== null,
  );
  if (environmentId === null || orgId === null)
    return (
      <Frame onClose={close}>
        <EmptyState
          variant="plain"
          title="This link doesn't name a company"
          detail="Open Money from Avalon Flow."
        />
      </Frame>
    );
  const { state } = profile;
  if (state._tag !== "ready")
    return (
      <Frame onClose={close}>
        {state._tag === "loading" ? (
          <View className="items-center py-12">
            <AppActivityIndicator />
          </View>
        ) : (
          <EmptyState
            variant="plain"
            title="Couldn't load the rates"
            detail={m(AVALON_CHECK_CONNECTION)}
            action={<Button tone="secondary" label={m(AVALON_RETRY)} onPress={profile.refresh} />}
          />
        )}
      </Frame>
    );
  return (
    <Frame onClose={close}>
      <AvalonRatesForm
        environmentId={environmentId}
        orgId={orgId}
        profile={state.value}
        start={{
          // oxlint-disable-next-line t3code/avalon-one-format -- default foreign currency when adding an exchange rate
          currency: route.params.currency ?? "USD",
          rate: route.params.rate ?? "",
          asOf: route.params.asOf ?? avalonWorkDayOf(avalonNow()),
        }}
      />
    </Frame>
  );
}

function AvalonRatesForm(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly start: AvalonRateDraft;
  },
) {
  const { environmentId, orgId, profile } = props;
  const m = useMessages();
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  const [draft, setDraft] = useState<AvalonRateDraft>(() => {
    const held = profile.rates.find((one) => one.currency === props.start.currency);
    return props.start.rate === "" && held !== undefined ? { ...held } : props.start;
  });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { zone } = useAvalonWorkZone(props);
  const [opened] = useState(() => new Date());
  const edit = (next: AvalonRateDraft) => {
    setDraft(next);
    setProblem(null);
  };
  const send = async (next: AvalonRateDraft, remove: boolean) => {
    const made = avalonRateInput(orgId, profile, next, remove);
    if ("problem" in made) return setProblem(made.problem);
    setSaving(true);
    setProblem(null);
    setSaved(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input: made.input }),
    });
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    setSaved(
      remove
        ? `Removed the ${next.currency} rate.`
        : `Saved the ${next.currency.toUpperCase()} rate.`,
    );
  };
  return (
    <>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_CURRENCY.ratesDetail}
      </Text>
      {problem === null ? null : <ErrorBanner message={problem} />}
      {saved === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {saved}
        </Text>
      )}
      <ListSection
        title={`${AVALON_CURRENCY.reference} · ${avalonCurrencyName(profile.homeCurrency)}`}
        footer={profile.autoRates ? AVALON_CURRENCY.referenceDetail : undefined}
      >
        <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
          {avalonRatesLine(profile, opened, zone)}
        </Text>
      </ListSection>
      <ListSection title={AVALON_CURRENCY.ownRates}>
        {profile.rates.length === 0 ? (
          <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
            {avalonNoOwnRatesLine(profile)}
          </Text>
        ) : (
          profile.rates.map((rate) => (
            <View
              key={rate.currency}
              className="min-h-12 flex-row items-center gap-3 bg-grouped-card px-4 py-2"
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Change the ${rate.currency} rate`}
                onPress={() => edit({ ...rate })}
                className="min-w-0 flex-1 gap-0.5 active:opacity-60"
              >
                <Text textRole="body" className="text-foreground">
                  {avalonCurrencyName(rate.currency)}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {m(msg("Your override"))} · {avalonRateLine(rate, profile.homeCurrency)}
                </Text>
              </Pressable>
              {canEdit ? (
                <Button
                  tone="secondary"
                  size="compact"
                  label="Remove"
                  disabled={saving}
                  onPress={() => void send(rate, true)}
                />
              ) : null}
            </View>
          ))
        )}
      </ListSection>
      {canEdit ? (
        <ListSection title={AVALON_CURRENCY.setOwn}>
          <AvalonWorkTextField
            label="Currency"
            value={draft.currency}
            hint={draft.currency.length === 3 ? avalonCurrencyName(draft.currency) : undefined}
            maxLength={3}
            keyboard="plain"
            disabled={saving}
            onChangeText={(currency) => edit({ ...draft, currency: currency.toUpperCase() })}
          />
          <AvalonWorkTextField
            label={`${profile.homeCurrency} for 1 ${draft.currency || "unit"}`}
            value={draft.rate}
            keyboard="numbers"
            disabled={saving}
            onChangeText={(rate) => edit({ ...draft, rate })}
          />
          <AvalonDayField
            label={AVALON_CURRENCY.asOf}
            day={draft.asOf}
            zone={zone}
            now={opened}
            none={null}
            disabled={saving}
            onPick={(asOf) => edit({ ...draft, asOf: asOf ?? draft.asOf })}
          />
        </ListSection>
      ) : null}
      {canEdit ? (
        <Button
          tone="primary"
          label={AVALON_CURRENCY.save}
          loading={saving}
          disabled={saving}
          onPress={() => void send(draft, false)}
        />
      ) : null}
      {(profile.referenceRates ?? []).length === 0 ? null : (
        <ListSection title={AVALON_CURRENCY.referenceAll}>
          {(profile.referenceRates ?? []).map((rate) => (
            <View
              key={rate.currency}
              className="min-h-11 justify-center gap-0.5 bg-grouped-card px-4 py-2"
            >
              <Text textRole="body" className="text-foreground">
                {avalonCurrencyName(rate.currency)}
              </Text>
              <Text textRole="footnote" className="tabular-nums text-foreground-muted">
                {rate.source} · {avalonRateLine({ ...rate, asOf: rate.day }, profile.homeCurrency)}
              </Text>
            </View>
          ))}
        </ListSection>
      )}
    </>
  );
}

const noBankAtom: ReturnType<typeof avalonClient.workItem> = Atom.make(AsyncResult.initial());

/**
 * A foreign-currency invoice's currency, said at the top, with what it is about worth at home and,
 * once a bank row settled it, the rupees that actually came in and how far they were from the estimate.
 */
export function AvalonInvoiceCurrency(
  props: AvalonWorkTarget & {
    readonly item: Pick<AvalonRecordDetail, "amount" | "links" | "balance" | "payments">;
    readonly rates: AvalonRates | null;
    readonly settled: boolean;
  },
) {
  const navigation = useNavigation();
  const { environmentId, orgId, rates } = props;
  const view = avalonInvoiceCurrency(props.item, rates);
  const stored = avalonSettledPayment(props.item, rates);
  const bankAtom =
    stored !== null || !props.settled || view?.bank == null
      ? noBankAtom
      : avalonClient.workItem({ environmentId, input: { orgId, key: view.bank } });
  const bank = Option.getOrNull(AsyncResult.value(useAtomValue(bankAtom)));
  const canSet = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  if (view === null || props.item.amount === undefined) return null;
  const bankDay = bank?.dateAt?.slice(0, 10) ?? null;
  const settled =
    stored ??
    (!props.settled || bank?.amount === undefined || bankDay === null
      ? null
      : avalonSettled(props.item.amount, bank.amount, bankDay, rates));
  return (
    <View className="gap-1 rounded-2xl bg-grouped-card px-4 py-3">
      <Text textRole="body" className="font-t3-medium text-foreground">
        {view.label}
      </Text>
      {view.estimate === null ? (
        <View className="flex-row flex-wrap items-center gap-x-2">
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_CURRENCY.noRate(view.currency)}
          </Text>
          <AvalonSetRateLink
            environmentId={environmentId}
            orgId={orgId}
            currencies={[view.currency]}
          />
        </View>
      ) : (
        <AvalonEstimateText text={`Total ${view.estimate.text}`} basis={view.estimate.basis} />
      )}
      {settled === null ? (
        props.settled ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_CURRENCY.paidUnlinked(view.currency, view.home)}
          </Text>
        ) : null
      ) : (
        <View className="gap-1 pt-1">
          <Text textRole="footnote" className="text-foreground">
            {`Received ${settled.received}, ${settled.implied}.`}
          </Text>
          {settled.difference === null ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              {settled.difference}
            </Text>
          )}
          {canSet ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                navigation.navigate("AvalonRates", {
                  environmentId: String(environmentId),
                  orgId: String(orgId),
                  ...settled.impliedRate,
                })
              }
              className="min-h-12 justify-center self-start active:opacity-60"
            >
              <Text textRole="footnote" className="font-t3-medium text-primary-text">
                {AVALON_CURRENCY.rateForEstimates}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}
