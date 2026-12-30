import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_BILLS,
  avalonBillCurrencies,
  avalonBillFixFirstNeed,
  avalonBillFixInput,
  avalonLocalBillFix,
  avalonBillFixNeeds,
  avalonBillFixStillNeeded,
  type AvalonBillFixDraft,
  type AvalonBillFixField,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { avalonAmountTyped } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { avalonWorkDayOf, avalonWorkDueLabel } from "@t3tools/client-runtime/avalon/avalonWork";
import { AvalonBillSha256 } from "@t3tools/contracts/avalonBills";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT, useLocale } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "./components/AvalonMenu";
import { Notice } from "../../components/ui/Notice";
import type { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonDayField } from "./components/AvalonDayField";
import { targetOf } from "./components/AvalonFormShell";
import {
  AvalonWorkFrame,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { AvalonBillPicture } from "./components/AvalonBillPicture";
import {
  avalonBillFixPictureOf,
  avalonBillFixStartOf,
  type AvalonBillFixParams,
} from "./state/avalonBillsPick";
import { useAvalonBillFix } from "./state/useAvalonBills";
import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

// From this width the bill sits beside its fields, so it stays in view while they are filled in.
const BESIDE_MIN_WIDTH = 760;

const decodeBill = Schema.decodeUnknownOption(AvalonBillSha256);

/** A bill not read cleanly: what was read is filled in, the person finishes it, and Save keeps it. */
export function AvalonBillFixScreen({ route }: StaticScreenProps<AvalonBillFixParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  const bill = Option.getOrNull(decodeBill(route.params.bill));
  if (target === null || bill === null)
    return (
      <AvalonWorkFrame title={AVALON_BILLS.fix.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_BILLS.gone} />
      </AvalonWorkFrame>
    );
  return <BillFixForm {...target} bill={bill} params={route.params} />;
}

function BillFixForm(
  props: AvalonWorkTarget & {
    readonly bill: AvalonBillSha256;
    readonly params: AvalonBillFixParams;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const home = useAvalonHomeCurrency(props) ?? AVALON_NO_CURRENCY;
  const locale = useLocale();
  const [opened] = useState(() =>
    avalonLocalBillFix(avalonBillFixStartOf(props.params, home), locale),
  );
  const [draft, setDraft] = useState<AvalonBillFixDraft>(opened);
  const [problem, setProblem] = useState<{
    readonly field: AvalonBillFixField;
    readonly text: string;
  } | null>(null);
  const fix = useAvalonBillFix(props);
  const typed = JSON.stringify(draft) !== JSON.stringify(opened);
  const leave = useAvalonAskBeforeDiscard(typed, undefined, fix.busy);
  const needList = avalonBillFixNeeds(draft);
  const needs = new Set<string>(needList);
  const [opensOn] = useState(() => avalonBillFixFirstNeed(opened));
  const copy = AVALON_BILLS.fix;
  const field = AVALON_BILLS.field;
  const needed = (key: keyof AvalonBillFixDraft) => (needs.has(key) ? copy.needed : undefined);
  const set = (patch: Partial<AvalonBillFixDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const amountTyped = (key: "amount" | "tax") =>
    avalonAmountTyped(draft[key], draft.currency, locale) ?? undefined;
  const days = [0, 1, 2].map((back) => {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    return { day: avalonWorkDayOf(day), label: avalonWorkDueLabel(avalonWorkDayOf(day), now) };
  });
  const scroll = useRef<ComponentRef<typeof ScreenScrollView>>(null);
  const tops = useRef<Partial<Record<AvalonBillFixField, number>>>({});
  const fields = useRef({ form: 0, column: 0 });
  const bar = useBarOverlap();
  const save = async () => {
    const checked = avalonBillFixInput(draft, locale);
    if (!checked.ok) {
      setProblem({ field: checked.field, text: checked.problem });
      // Drawn beside its field, which may sit above the screen at large text: brought into view.
      return scroll.current?.scrollTo({
        y: Math.max(
          0,
          fields.current.form +
            fields.current.column +
            (tops.current[checked.field] ?? 0) -
            bar -
            8,
        ),
        animated: true,
      });
    }
    if (!(await fix.save(props.bill, checked.entered))) return;
    leave();
    navigation.goBack();
  };
  const at = (key: AvalonBillFixField) => ({
    className: "gap-2",
    onLayout: (event: { readonly nativeEvent: { readonly layout: { readonly y: number } } }) => {
      tops.current[key] = event.nativeEvent.layout.y;
    },
  });
  const beside = (key: AvalonBillFixField) =>
    problem?.field === key ? <Notice message={problem.text} tone="danger" /> : null;
  const picture = avalonBillFixPictureOf(props.params);
  const sideBySide = useWindowDimensions().width >= BESIDE_MIN_WIDTH && picture !== null;
  const stillNeeded = avalonBillFixStillNeeded(needList);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  // Only a refusal about no one field shows at the top, right under Keep in the bar.
  const shown = fix.problem;
  const currency = (
    <View pointerEvents="none">
      <ListRowLayout
        label={avalonCurrencyName(draft.currency)}
        detail={copy.currency}
        disabled={fix.busy}
      />
    </View>
  );
  return (
    <AvalonWorkFrame
      title={copy.title}
      form
      scrollRef={scroll}
      guardBack={fix.busy}
      showTop={shown}
      onClose={() => navigation.goBack()}
      confirm={{
        label: copy.keep,
        onPress: () => void save(),
        loading: fix.busy,
        disabled: fix.busy,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {copy.hint}
      </Text>
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      <View
        className={sideBySide ? "flex-row gap-5" : "gap-5"}
        onLayout={({ nativeEvent }) => {
          fields.current.form = nativeEvent.layout.y;
        }}
      >
        {picture === null ? null : (
          <View className={sideBySide ? "w-72" : ""}>
            <AvalonBillPicture
              {...picture}
              name={props.params.receiptName}
              environmentId={props.environmentId}
              large
              disabled={fix.busy}
              onPreview={setPreview}
            />
          </View>
        )}
        <View
          className={sideBySide ? "min-w-0 flex-1 gap-5" : "gap-5"}
          onLayout={({ nativeEvent }) => {
            fields.current.column = nativeEvent.layout.y;
          }}
        >
          {stillNeeded === null ? null : (
            <Text textRole="footnote" className="px-2 text-warning-foreground">
              {stillNeeded}
            </Text>
          )}
          <View {...at("vendor")}>
            <AvalonWorkTextField
              label={field.vendor}
              value={draft.vendor}
              maxLength={200}
              wraps
              autoFocus={opensOn === "vendor"}
              hint={needed("vendor")}
              disabled={fix.busy}
              onChangeText={(vendor) => set({ vendor })}
            />
            {beside("vendor")}
          </View>
          <View {...at("date")}>
            <ListSection>
              <AvalonDayField
                label={field.date}
                icon="clock"
                day={draft.date === "" ? null : draft.date}
                zone={null}
                now={now}
                none={null}
                hint={needed("date") ?? null}
                choices={days}
                latest={days[0]!.day}
                disabled={fix.busy}
                onPick={(date) => set({ date: date ?? "" })}
              />
            </ListSection>
            {beside("date")}
          </View>
          <View {...at("amount")}>
            <AvalonWorkTextField
              label={field.amount}
              value={draft.amount}
              placeholder={gt`Such as 2,350`}
              keyboard="plain"
              autoFocus={opensOn === "amount"}
              hint={needed("amount") ?? amountTyped("amount")}
              disabled={fix.busy}
              onChangeText={(amount) => set({ amount })}
            />
            {beside("amount")}
          </View>
          <ListSection>
            {fix.busy ? (
              currency
            ) : (
              <Menu
                title={copy.currency}
                accessibilityRole="button"
                accessibilityLabel={gt`Currency: ${avalonCurrencyName(draft.currency)}. Change`}
                actions={avalonBillCurrencies(home, opened.currency).map((one) => ({
                  id: one,
                  title: avalonCurrencyName(one),
                  state: one === draft.currency ? ("on" as const) : ("off" as const),
                }))}
                onPressAction={({ nativeEvent }) => set({ currency: nativeEvent.event })}
              >
                {currency}
              </Menu>
            )}
          </ListSection>
          {draft.paidPersonally ? null : (
            <View {...at("paymentStatus")}>
              <ListSection>
                <Menu
                  title={field.paymentStatus}
                  accessibilityRole="button"
                  accessibilityLabel={`${field.paymentStatus}: ${copy.statuses[draft.paymentStatus ?? "unknown"]}`}
                  actions={(["paid", "unpaid"] as const).map((id) => ({
                    id,
                    title: copy.statuses[id],
                    state: id === draft.paymentStatus ? ("on" as const) : ("off" as const),
                  }))}
                  onPressAction={({ nativeEvent: { event } }) => {
                    if (!fix.busy && (event === "paid" || event === "unpaid"))
                      set({ paymentStatus: event });
                  }}
                >
                  <View pointerEvents="none">
                    <ListRowLayout
                      label={copy.statuses[draft.paymentStatus ?? "unknown"]}
                      detail={field.paymentStatus}
                      disabled={fix.busy}
                    />
                  </View>
                </Menu>
              </ListSection>
              {beside("paymentStatus")}
            </View>
          )}
          <View {...at("tax")}>
            <AvalonWorkTextField
              label={field.tax}
              value={draft.tax}
              hint={amountTyped("tax")}
              keyboard="plain"
              disabled={fix.busy}
              onChangeText={(tax) => set({ tax })}
            />
            {beside("tax")}
          </View>
          <AvalonWorkTextField
            label={field.category}
            value={draft.category}
            maxLength={200}
            disabled={fix.busy}
            onChangeText={(category) => set({ category })}
          />
          <AvalonWorkTextField
            label={field.number}
            value={draft.number}
            maxLength={200}
            disabled={fix.busy}
            onChangeText={(number) => set({ number })}
          />
        </View>
      </View>
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </AvalonWorkFrame>
  );
}
