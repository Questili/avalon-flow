import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_COLUMN_COPY,
  avalonPastedLines,
  avalonColumnKey,
  avalonColumnForget,
  avalonColumnFields,
  makeAvalonEngineColumnHooks,
} from "@t3tools/client-runtime/avalon/engine/column";
import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import type { AvalonLookContext } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_MANY_COPY } from "@t3tools/client-runtime/avalon/engine/many";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type {
  AvalonEngineColumn,
  AvalonEngineListBlock,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useRef } from "react";
import { type TextInputInstance, View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { GroupSlice } from "../../../components/ui/RecordRow";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { AppBar } from "../components/AvalonAppBar";
import { AvalonColumnField } from "../components/AvalonColumnField";
import { NO_LINK, targetOf } from "../components/AvalonFormShell";
import { AvalonKeyboardBar } from "../components/AvalonKeyboardBar";
import { AvalonKeyboardRoom } from "../components/AvalonKeyboardRoom";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonWorkStaleNotice, useAvalonAskBeforeDiscard } from "../components/AvalonWorkPieces";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonHostAt } from "../state/useAvalonHost";
import {
  useAvalonClosedDays,
  useAvalonCompanyCountry,
  useAvalonHomeCurrency,
} from "../state/useAvalonMoney";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineDoneToast } from "./EngineDoneToast";
import { EngineFormField } from "./EngineFormFields";
import { engineNoticeSpace } from "./engineDone";
import { useSaid } from "./EngineMany";
import { engineLocale } from "./enginePage";
import { EngineWaiting } from "./EngineWaiting";
import { avalonEngineFileChoices, useAvalonEnginePage } from "./useAvalonEngine";

const { useAvalonColumn } = makeAvalonEngineColumnHooks(avalonHookApp);

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly screen: string;
  readonly record?: string;
  readonly from?: string | null;
  readonly block: string;
  readonly field: string;
  /** How its reader has the list narrowed and sorted. */
  readonly query: AvalonViewQuery;
};

/** One field of a list, typed down its records and saved together. Opened from that list. */
export function AvalonEngineColumnScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? NO_LINK : <Live target={target} params={route.params} />;
}

function Live(props: { readonly target: AvalonWorkTarget; readonly params: Params }) {
  const { params, target } = props;
  const { space, screen, record } = params;
  const { refresh, viewer, ...state } = useAvalonEnginePage(target, {
    space,
    ...(record === undefined ? { screen } : { record }),
  });
  const draftKey = avalonColumnKey(target, params, params.block, viewer, params.query);
  const block =
    state._tag === "ready"
      ? state.value.blocks.find((one) => one._tag === "list" && one.id === params.block)
      : undefined;
  const column =
    block?._tag === "list"
      ? avalonColumnFields(block, null).find((one) => one.name === params.field)
      : undefined;
  const revoked =
    state._tag === "refused" ||
    state._tag === "gone" ||
    (state._tag === "ready" && column === undefined);
  const previous = useRef<{ key: string; field: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a host refusal retires the open editor even if the viewer is no longer readable
  useEffect(() => {
    if (revoked) {
      if (previous.current !== null)
        avalonColumnForget(previous.current.key, previous.current.field);
      if (draftKey !== null) avalonColumnForget(draftKey, params.field);
      previous.current = null;
    } else if (draftKey !== null && state._tag === "ready") {
      previous.current = { key: draftKey, field: params.field };
    }
  }, [draftKey, params.field, previous, revoked, state._tag]);
  if (state._tag !== "ready")
    return <EngineWaiting state={state} title="" onRetry={refresh} record={record !== undefined} />;
  return draftKey === null || block?._tag !== "list" || column === undefined ? (
    <EngineWaiting state={{ _tag: "gone" }} title="" onRetry={refresh} />
  ) : (
    <Filling
      key={JSON.stringify([draftKey, column.name])}
      draftKey={draftKey}
      target={target}
      params={params}
      block={block}
      column={column}
      seq={state.value.seq}
      readAt={state.value.readAt}
      today={state.value.today}
      onRefresh={refresh}
    />
  );
}

function Filling(props: {
  readonly draftKey: string;
  readonly target: AvalonWorkTarget;
  readonly params: Params;
  readonly block: AvalonEngineListBlock;
  readonly column: AvalonEngineColumn;
  readonly seq: number;
  readonly readAt: number;
  readonly today: string | undefined;
  readonly onRefresh: () => void;
}) {
  const { block, column, params, target } = props;
  const { space, screen, record } = params;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const currency = useAvalonHomeCurrency(target) ?? undefined;
  const country = useAvalonCompanyCountry(target);
  const closed = useAvalonClosedDays(target);
  const { zone } = useAvalonWorkZone(target);
  const now = avalonEngineNow(props.today, useNowMinuteMs(), zone ?? undefined);
  const bottomInset = useAvalonBottomInset() + useContentBottomInset();
  const noticeSpace = engineNoticeSpace(space, params.from);
  const say = useSaid(target, noticeSpace, props.onRefresh);
  const context: AvalonLookContext = {
    now,
    zone: zone ?? undefined,
    locale: engineLocale(locale),
    m,
  };
  const finished = useRef(false);
  const filling = useAvalonColumn({
    target,
    draftKey: props.draftKey,
    place: { space, screen, ...(record === undefined ? {} : { record }) },
    block,
    column,
    query: params.query,
    seq: props.seq,
    online,
    context: { currency, m, locale },
    look: context,
    onSaved: (saved) => say(m(AVALON_MANY_COPY.saved(saved.changes)), saved),
    onDone: () => {
      finished.current = true;
    },
  });
  const { count, missing, says, stale } = filling;
  const leave = useAvalonAskBeforeDiscard(count > 0 || missing.length > 0, filling.drop);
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
    const open = (row: AvalonEngineRow) => filling.boxOf(row).may;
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
  const unit = type._tag === "number" ? type.unit : undefined;
  const draw = (row: AvalonEngineRow, index: number) => {
    const box = filling.boxOf(row);
    const title = row.title.trim() || m(AVALON_ENGINE_COPY.untitled);
    const note = box.moved === null ? null : AVALON_WORK_COPY.nowSays(box.moved || gt`nothing`);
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
          closed={closed}
          disabled={!box.may}
          autoFocus={false}
          context={context}
          choices={async () => null}
          files={avalonEngineFileChoices(target)}
          uploadFile={async () => ({ ok: true, files: [] })}
          alone
          onUploading={() => undefined}
          onAdd={() => undefined}
          onChange={(value) => filling.put(row, value)}
        />
      );
    return (
      <AvalonColumnField
        inputRef={(node) => {
          if (node === null) return void inputs.current.delete(row.id);
          inputs.current.set(row.id, node);
          if (wanted.current !== row.id) return;
          wanted.current = null;
          node.focus();
        }}
        label={title}
        value={value}
        unit={box.currency}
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
          if (avalonPastedLines(text).length <= avalonPastedLines(value).length)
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
          label: m(AVALON_COLUMN_COPY.save(count)),
          onPress: () => void save(),
          loading: filling.saving,
          disabled: count === 0 || filling.saving || !online,
        }}
      />
      <ScreenContent surface="screen">
        <AvalonKeyboardRoom>
          <LegendList<AvalonEngineRow>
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
                  <AvalonWorkStaleNotice
                    environmentId={target.environmentId}
                    readAt={props.readAt}
                    onRetry={props.onRefresh}
                  />
                )}
                {stale === null ? null : (
                  <Notice
                    message={stale}
                    action={{ label: m(AVALON_RETRY), onPress: filling.retry }}
                  />
                )}
                {missing.length === 0 ? null : (
                  <View className="gap-2">
                    <Notice
                      tone="danger"
                      message={m(AVALON_COLUMN_COPY.removedFromList(missing.length))}
                      action={{
                        label: m(AVALON_COLUMN_COPY.discardRemoved),
                        onPress: () => filling.dropMissing(),
                      }}
                    />
                    <ListSection>
                      {missing.map((one) => (
                        <ListRowLayout
                          key={one.id}
                          label={one.title}
                          description={m(AVALON_COLUMN_COPY.removedRowDetail)}
                          accessory={
                            <Button
                              tone="secondary"
                              size="compact"
                              label={m(AVALON_COLUMN_COPY.discardRemoved)}
                              onPress={() => filling.dropMissing(one.id)}
                            />
                          }
                        />
                      ))}
                    </ListSection>
                  </View>
                )}
                {says === null ? null : <Notice tone="danger" message={says} />}
              </View>
            }
            ListEmptyComponent={
              <View className="px-4">
                {filling.rows !== null ? null : filling.failed === null ? (
                  <AvalonSkeletonStatus label={gt`Loading`}>
                    <AvalonWorkRowSkeletons />
                  </AvalonSkeletonStatus>
                ) : (
                  <Notice
                    message={filling.failed}
                    action={{ label: m(AVALON_RETRY), onPress: filling.retry }}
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
        </AvalonKeyboardRoom>
        {typesText ? (
          <AvalonKeyboardBar>
            <IconButton
              icon="chevron.up"
              accessibilityLabel={m(AVALON_COLUMN_COPY.previous)}
              onPress={() => go(-1)}
            />
            <IconButton
              icon="chevron.down"
              accessibilityLabel={m(AVALON_COLUMN_COPY.next)}
              onPress={() => go(1)}
            />
          </AvalonKeyboardBar>
        ) : null}
        <EngineDoneToast target={target} space={noticeSpace} />
      </ScreenContent>
    </View>
  );
}
