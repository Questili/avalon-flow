import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinEngineNow } from "@t3tools/client-runtime/kin/engine/cells";
import {
  KIN_COLUMN_COPY,
  kinPastedLines,
  makeKinEngineColumnHooks,
} from "@t3tools/client-runtime/kin/engine/column";
import type { KinViewQuery } from "@t3tools/client-runtime/kin/engine/lists";
import type { KinLookContext } from "@t3tools/client-runtime/kin/engine/lookTypes";
import { KIN_MANY_COPY } from "@t3tools/client-runtime/kin/engine/many";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_WORK_COPY } from "@t3tools/client-runtime/kin/kinWorkChanges";
import type { KinEngineColumn, KinEngineListBlock, KinEngineRow } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useRef } from "react";
import { type TextInputInstance, View } from "react-native";

import { IconButton } from "../../../components/ui/IconButton";
import { Notice } from "../../../components/ui/Notice";
import { GroupSlice } from "../../../components/ui/RecordRow";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { AppBar } from "../components/KinAppBar";
import { KinColumnField } from "../components/KinColumnField";
import { NO_LINK, targetOf } from "../components/KinFormShell";
import { KinKeyboardBar } from "../components/KinKeyboardBar";
import { KinKeyboardRoom } from "../components/KinKeyboardRoom";
import { useKinBottomInset } from "../components/KinScrollView";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinWorkStaleNotice, useKinAskBeforeDiscard } from "../components/KinWorkPieces";
import { kinHookApp } from "../state/kinHookApp";
import { useKinHostAt } from "../state/useKinHost";
import { useKinCompanyCountry, useKinHomeCurrency } from "../state/useKinMoney";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineDoneToast } from "./EngineDoneToast";
import { EngineFormField } from "./EngineFormFields";
import { useSaid } from "./EngineMany";
import { engineLocale } from "./enginePage";
import { EngineWaiting } from "./EngineWaiting";
import { kinEngineFileChoices, useKinEnginePage } from "./useKinEngine";

const { useKinColumn } = makeKinEngineColumnHooks(kinHookApp);

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly screen: string;
  readonly record?: string;
  readonly block: string;
  readonly field: string;
  /** How its reader has the list narrowed and sorted. */
  readonly query: KinViewQuery;
};

/** One field of a list, typed down its records and saved together. Opened from that list. */
export function KinEngineColumnScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? NO_LINK : <Live target={target} params={route.params} />;
}

function Live(props: { readonly target: KinWorkTarget; readonly params: Params }) {
  const { params, target } = props;
  const { space, screen, record } = params;
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(record === undefined ? { screen } : { record }),
  });
  if (state._tag !== "ready")
    return <EngineWaiting state={state} title="" onRetry={refresh} record={record !== undefined} />;
  const block = state.value.blocks.find((one) => one._tag === "list" && one.id === params.block);
  const column =
    block?._tag === "list" ? block.columns.find((one) => one.name === params.field) : undefined;
  return block?._tag !== "list" || column === undefined ? (
    <EngineWaiting state={{ _tag: "gone" }} title="" onRetry={refresh} />
  ) : (
    <Filling
      target={target}
      params={params}
      block={block}
      column={column}
      seq={state.value.seq}
      today={state.value.today}
      onRefresh={refresh}
    />
  );
}

function Filling(props: {
  readonly target: KinWorkTarget;
  readonly params: Params;
  readonly block: KinEngineListBlock;
  readonly column: KinEngineColumn;
  readonly seq: number;
  readonly today: string | undefined;
  readonly onRefresh: () => void;
}) {
  const { block, column, params, target } = props;
  const { space, screen, record } = params;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const currency = useKinHomeCurrency(target) ?? undefined;
  const country = useKinCompanyCountry(target);
  const { zone } = useKinWorkZone(target);
  const now = kinEngineNow(props.today, useNowMinuteMs(), zone ?? undefined);
  const bottomInset = useKinBottomInset() + useContentBottomInset();
  const say = useSaid(target, props.onRefresh);
  const context: KinLookContext = {
    now,
    zone: zone ?? undefined,
    locale: engineLocale(locale),
    m,
  };
  const finished = useRef(false);
  const filling = useKinColumn({
    target,
    place: { space, screen, ...(record === undefined ? {} : { record }) },
    block,
    column,
    query: params.query,
    seq: props.seq,
    online,
    context: { currency, m },
    look: context,
    onSaved: (saved) => say(m(KIN_MANY_COPY.saved(saved.changes)), saved),
    onDone: () => {
      finished.current = true;
    },
  });
  const { count, says } = filling;
  const leave = useKinAskBeforeDiscard(count > 0, filling.drop);
  const rows = filling.rows ?? [];
  const list = useRef<LegendListRef>(null);
  const inputs = useRef(new Map<string, TextInputInstance>());
  /** The row the typing is in, and the one it goes to once the list has drawn it. */
  const at = useRef(0);
  const wanted = useRef<string | null>(null);
  const show = (index: number) =>
    void list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.3 });
  const goTo = (index: number) => {
    const id = rows[index]?.id ?? "";
    const input = inputs.current.get(id);
    if (input === undefined) wanted.current = id;
    else input.focus();
    show(index);
  };
  const go = (by: 1 | -1) => {
    const open = (row: KinEngineRow) => filling.boxOf(row).may;
    const next =
      by > 0
        ? rows.findIndex((row, index) => index > at.current && open(row))
        : rows.findLastIndex((row, index) => index < at.current && open(row));
    if (next < 0) return inputs.current.get(rows[at.current]?.id ?? "")?.blur();
    goTo(next);
  };
  const save = async () => {
    const wrong = await filling.save();
    if (finished.current) {
      leave();
      return navigation.goBack();
    }
    const first = rows.findIndex((row) => wrong.has(row.id));
    if (first >= 0) show(first);
  };
  const { type } = column;
  const typesText = type._tag === "text" || type._tag === "number" || type._tag === "money";
  const unit = type._tag === "number" ? type.unit : type._tag === "money" ? currency : undefined;
  const draw = (row: KinEngineRow, index: number) => {
    const box = filling.boxOf(row);
    const title = row.title.trim() || m(KIN_ENGINE_COPY.untitled);
    const note = box.moved === null ? null : KIN_WORK_COPY.nowSays(box.moved || gt`nothing`);
    const value = typeof box.value === "string" ? box.value : "";
    if (!typesText)
      return (
        <EngineFormField
          field={{ name: column.name, label: title, type, need: false }}
          value={box.value}
          problem={box.problem ?? undefined}
          note={note}
          currency={currency}
          country={country}
          disabled={!box.may}
          autoFocus={false}
          context={context}
          choices={async () => null}
          files={kinEngineFileChoices(target)}
          uploadFile={async () => ({ ok: true, files: [] })}
          alone
          onUploading={() => undefined}
          onAdd={() => undefined}
          onChange={(value) => filling.put(row, value)}
        />
      );
    return (
      <KinColumnField
        inputRef={(node) => {
          if (node === null) return void inputs.current.delete(row.id);
          inputs.current.set(row.id, node);
          if (wanted.current !== row.id) return;
          wanted.current = null;
          node.focus();
        }}
        label={title}
        value={value}
        numeric={type._tag !== "text"}
        disabled={!box.may}
        problem={box.problem}
        note={note}
        separated={index > 0}
        last={index === rows.length - 1}
        onFocus={() => {
          at.current = index;
        }}
        onNext={() => go(1)}
        onChangeText={(text) => {
          // Return is caught before it types a line, so another line in here was pasted.
          if (kinPastedLines(text).length <= kinPastedLines(value).length)
            return filling.put(row, text);
          const last = filling.fill(row, text);
          goTo(rows.findIndex((one) => one.id === last.id));
        }}
      />
    );
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={unit === undefined ? column.label : `${column.label} (${unit})`}
        onBack={() => navigation.goBack()}
        confirm={{
          label: m(KIN_COLUMN_COPY.save(count)),
          onPress: () => void save(),
          loading: filling.saving,
          disabled: count === 0 || !online,
        }}
      />
      <ScreenContent surface="screen">
        <KinKeyboardRoom>
          <LegendList<KinEngineRow>
            ref={list}
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustKeyboardInsets
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingTop: 12, paddingBottom: 72 + bottomInset }}
            data={rows}
            keyExtractor={(row) => row.id}
            extraData={filling}
            estimatedItemSize={60}
            ListHeaderComponent={
              <View className="gap-3 px-4 pb-3">
                {online ? null : (
                  <KinWorkStaleNotice
                    environmentId={target.environmentId}
                    onRetry={props.onRefresh}
                  />
                )}
                {says === null ? null : <Notice tone="danger" message={says} />}
              </View>
            }
            ListEmptyComponent={
              <View className="px-4">
                {filling.rows !== null ? null : filling.failed === null ? (
                  <KinSkeletonStatus label={gt`Loading`}>
                    <KinWorkRowSkeletons />
                  </KinSkeletonStatus>
                ) : (
                  <Notice
                    message={filling.failed}
                    action={{ label: m(KIN_RETRY), onPress: filling.retry }}
                  />
                )}
              </View>
            }
            renderItem={({ item, index }) => (
              <View className="px-4">
                <GroupSlice first={index === 0} last={index === rows.length - 1}>
                  {draw(item, index)}
                </GroupSlice>
              </View>
            )}
          />
        </KinKeyboardRoom>
        {typesText ? (
          <KinKeyboardBar>
            <IconButton
              icon="chevron.up"
              accessibilityLabel={m(KIN_COLUMN_COPY.previous)}
              onPress={() => go(-1)}
            />
            <IconButton
              icon="chevron.down"
              accessibilityLabel={m(KIN_COLUMN_COPY.next)}
              onPress={() => go(1)}
            />
          </KinKeyboardBar>
        ) : null}
        <EngineDoneToast target={target} />
      </ScreenContent>
    </View>
  );
}
