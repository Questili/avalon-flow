import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_BILLS,
  kinBillCurrencies,
  kinBillFixFirstNeed,
  kinBillFixInput,
  kinBillFixNeeds,
  kinBillFixStillNeeded,
  type KinBillFixDraft,
  type KinBillFixField,
} from "@t3tools/client-runtime/kin/kinBills";
import { kinCurrencyName } from "@t3tools/client-runtime/kin/kinCurrency";
import { kinWorkDayOf, kinWorkDueLabel } from "@t3tools/client-runtime/kin/kinWork";
import { KIN_DEFAULT_HOME_CURRENCY, KinBillSha256 } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import type { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { KinDayField } from "./components/KinDayField";
import { targetOf } from "./components/KinFormShell";
import { KinWorkFrame, KinWorkTextField, useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { KinBillPicture } from "./KinBills";
import {
  kinBillFixPictureOf,
  kinBillFixStartOf,
  type KinBillFixParams,
} from "./state/kinBillsPick";
import { useKinBillFix } from "./state/useKinBills";
import { useKinHomeCurrency } from "./state/useKinMoney";
import type { KinWorkTarget } from "./state/useKinWork";

const decodeBill = Schema.decodeUnknownOption(KinBillSha256);

/** A bill not read cleanly: what was read is filled in, the person finishes it, and Save keeps it. */
export function KinBillFixScreen({ route }: StaticScreenProps<KinBillFixParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  const bill = Option.getOrNull(decodeBill(route.params.bill));
  if (target === null || bill === null)
    return (
      <KinWorkFrame title={KIN_BILLS.fix.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...KIN_BILLS.gone} />
      </KinWorkFrame>
    );
  return <BillFixForm {...target} bill={bill} params={route.params} />;
}

function BillFixForm(
  props: KinWorkTarget & { readonly bill: KinBillSha256; readonly params: KinBillFixParams },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const home = useKinHomeCurrency(props) ?? KIN_DEFAULT_HOME_CURRENCY;
  const [opened] = useState(() => kinBillFixStartOf(props.params, home));
  const [draft, setDraft] = useState<KinBillFixDraft>(opened);
  const [problem, setProblem] = useState<{
    readonly field: KinBillFixField;
    readonly text: string;
  } | null>(null);
  const fix = useKinBillFix(props);
  const typed = JSON.stringify(draft) !== JSON.stringify(opened);
  const leave = useKinAskBeforeDiscard(typed && !fix.busy);
  const needList = kinBillFixNeeds(draft);
  const needs = new Set<string>(needList);
  const [opensOn] = useState(() => kinBillFixFirstNeed(opened));
  const copy = KIN_BILLS.fix;
  const field = KIN_BILLS.field;
  const needed = (key: keyof KinBillFixDraft) => (needs.has(key) ? copy.needed : undefined);
  const set = (patch: Partial<KinBillFixDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };
  const days = [0, 1, 2].map((back) => {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    return { day: kinWorkDayOf(day), label: kinWorkDueLabel(kinWorkDayOf(day), now) };
  });
  const scroll = useRef<ComponentRef<typeof ScreenScrollView>>(null);
  const tops = useRef<Partial<Record<KinBillFixField, number>>>({});
  const bar = useBarOverlap();
  const save = async () => {
    const checked = kinBillFixInput(draft);
    if (!checked.ok) {
      setProblem({ field: checked.field, text: checked.problem });
      // Drawn beside its field, which may sit above the screen at large text: brought into view.
      return scroll.current?.scrollTo({
        y: Math.max(0, (tops.current[checked.field] ?? 0) - bar - 8),
        animated: true,
      });
    }
    if (!(await fix.save(props.bill, checked.entered))) return;
    leave();
    navigation.goBack();
  };
  const at = (key: KinBillFixField) => ({
    className: "gap-2",
    onLayout: (event: { readonly nativeEvent: { readonly layout: { readonly y: number } } }) => {
      tops.current[key] = event.nativeEvent.layout.y;
    },
  });
  const beside = (key: KinBillFixField) =>
    problem?.field === key ? <Notice message={problem.text} tone="danger" /> : null;
  const picture = kinBillFixPictureOf(props.params);
  const stillNeeded = kinBillFixStillNeeded(needList);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  // Only a refusal about no one field shows at the top, right under Keep in the bar.
  const shown = fix.problem;
  return (
    <KinWorkFrame
      title={copy.title}
      form
      scrollRef={scroll}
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
      {picture === null ? null : (
        <KinBillPicture
          {...picture}
          name={props.params.receiptName}
          environmentId={props.environmentId}
          large
          onPreview={setPreview}
        />
      )}
      {stillNeeded === null ? null : (
        <Text textRole="footnote" className="px-2 text-warning-foreground">
          {stillNeeded}
        </Text>
      )}
      <View {...at("vendor")}>
        <KinWorkTextField
          label={field.vendor}
          value={draft.vendor}
          maxLength={200}
          wraps
          autoFocus={opensOn === "vendor"}
          hint={needed("vendor")}
          onChangeText={(vendor) => set({ vendor })}
        />
        {beside("vendor")}
      </View>
      <View {...at("date")}>
        <ListSection>
          <KinDayField
            label={field.date}
            icon="clock"
            day={draft.date === "" ? null : draft.date}
            zone={null}
            now={now}
            none={null}
            hint={needed("date") ?? null}
            choices={days}
            latest={days[0]!.day}
            onPick={(date) => set({ date: date ?? "" })}
          />
        </ListSection>
        {beside("date")}
      </View>
      <View {...at("amount")}>
        <KinWorkTextField
          label={field.amount}
          value={draft.amount}
          placeholder={gt`Such as 2,350`}
          keyboard="numbers"
          autoFocus={opensOn === "amount"}
          hint={needed("amount")}
          onChangeText={(amount) => set({ amount })}
        />
        {beside("amount")}
      </View>
      <ListSection>
        <Menu
          title={copy.currency}
          accessibilityRole="button"
          accessibilityLabel={gt`Currency: ${kinCurrencyName(draft.currency)}. Change`}
          actions={kinBillCurrencies(home, opened.currency).map((one) => ({
            id: one,
            title: kinCurrencyName(one),
            state: one === draft.currency ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) => set({ currency: nativeEvent.event })}
        >
          <View pointerEvents="none">
            <ListRowLayout label={kinCurrencyName(draft.currency)} detail={copy.currency} />
          </View>
        </Menu>
      </ListSection>
      <View {...at("tax")}>
        <KinWorkTextField
          label={field.tax}
          value={draft.tax}
          keyboard="numbers"
          onChangeText={(tax) => set({ tax })}
        />
        {beside("tax")}
      </View>
      <KinWorkTextField
        label={field.category}
        value={draft.category}
        maxLength={200}
        onChangeText={(category) => set({ category })}
      />
      <KinWorkTextField
        label={field.number}
        value={draft.number}
        maxLength={200}
        onChangeText={(number) => set({ number })}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </KinWorkFrame>
  );
}
