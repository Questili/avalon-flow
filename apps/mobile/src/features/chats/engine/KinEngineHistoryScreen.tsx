import { LegendList } from "@legendapp/list/react-native";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  KIN_ENGINE_HISTORY_STARTED_WITH,
  kinEngineHistoryChanges,
  kinEngineHistoryLine,
  makeKinEngineHistoryHooks,
  useKinEngineUndoOffer,
} from "@t3tools/client-runtime/kin/engine/history";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinEngineHistoryEntry, KinEngineHistoryFieldChange } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "../components/KinAppBar";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { GroupSlice } from "../../../components/ui/RecordRow";
import { RowPressable } from "../../../components/ui/RowPressable";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { useKinBottomInset } from "../components/KinScrollView";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { useKinListPull } from "../components/useKinListPull";
import { kinHaptics } from "../kinHaptics";
import { targetOf } from "../KinWorkFormScreens";
import { kinHookApp } from "../state/kinHookApp";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { engineLocale } from "./enginePage";
import {
  sayKinEngineDone,
  useKinEngineAct,
  useKinEnginePage,
  useKinEngineSpaceOf,
} from "./useKinEngine";

const { useKinEngineHistory } = makeKinEngineHistoryHooks(kinHookApp);

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly record: string;
};

/** "What happened" on one record and what sits under it, newest first, with the way back from this person's last change. */
export function KinEngineHistoryScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? (
    <Frame>
      <Gone />
    </Frame>
  ) : (
    <History target={target} space={route.params.space} record={route.params.record} />
  );
}

function Frame(props: { readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  const gt = useGT();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={gt`What happened`} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">{props.children}</ScreenContent>
    </View>
  );
}

function Gone() {
  const gt = useGT();
  return (
    <EmptyState
      variant="plain"
      title={gt`This isn't here any more`}
      detail={gt`It was removed, or it's no longer shared with you.`}
    />
  );
}

function History(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly record: string;
}) {
  const { target, space, record } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const now = useNowMinuteMs();
  const focused = useIsFocused();
  const bottomInset = useKinBottomInset() + useContentBottomInset();
  const { zone } = useKinWorkZone(target);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { may } = useKinEngineAct(target);
  // The record's own page is still held under this one, so its changes bring the history up to date.
  const page = useKinEnginePage(target, { space, record });
  const about = page._tag === "ready" ? page.value : null;
  const gone = page._tag === "gone" || page._tag === "refused";
  const history = useKinEngineHistory(target, {
    record,
    rev: about?.about?.row.rev ?? 0,
    saves: about?.seq ?? 0,
    enabled: about !== null,
  });
  const pull = useKinListPull(history.loading, () => {
    page.refresh();
    history.refresh();
  });
  const offer = useKinEngineUndoOffer(history.failed === null ? history.undoOffer : undefined, now);
  const { entries, failed } = history;
  const undone = entries.find((one) => one.seq === offer?.seq);

  const undo = async (seq: number) => {
    const outcome = await history.undo(seq);
    if (outcome._tag !== "undone") {
      if (outcome._tag === "unsent") kinHaptics.error();
      else kinHaptics.warning();
      return;
    }
    kinHaptics.success();
    if (undone?.op !== "add") return;
    // Taking back an add leaves no record here to look at, nor its page underneath.
    sayKinEngineDone(target, outcome.say, null);
    navigation.dispatch(StackActions.pop(2));
  };

  if (gone && focused)
    return (
      <Frame>
        <Gone />
      </Frame>
    );
  return (
    <Frame>
      <LegendList<KinEngineHistoryEntry>
        renderScrollComponent={NativeScrollView}
        {...pull}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingTop: 16, paddingBottom: 24 + bottomInset }}
        data={entries}
        keyExtractor={(entry) => `${entry.seq}:${entry.record.id}`}
        extraData={{ now, zone, locale }}
        estimatedItemSize={88}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (history.next !== undefined && history.moreProblem === null && online)
            void history.loadEarlier();
        }}
        ListHeaderComponent={
          <View className="gap-3 px-4">
            {about?.about === undefined ? null : (
              <Text textRole="body" className="px-2 font-t3-medium text-foreground">
                {about.about.row.title}
              </Text>
            )}
            {failed === null || (entries.length === 0 && page._tag === "failed") ? null : (
              <Notice
                message={failed.problem}
                {...(failed.retry
                  ? { action: { label: m(KIN_RETRY), onPress: history.refresh } }
                  : {})}
              />
            )}
            {history.undoProblem === null ? null : (
              <Notice
                tone="danger"
                message={history.undoProblem}
                onDismiss={history.clearUndoProblem}
              />
            )}
            {offer === null ? null : offer.allowed ? (
              <ListSection>
                <ListActionRow
                  icon="arrow.uturn.backward"
                  tone="accent"
                  label={gt`Undo`}
                  {...(undone === undefined ? {} : { description: undone.summary })}
                  loading={history.undoBusy}
                  disabled={!online || !history.mayUndo || !may}
                  onPress={() => void undo(offer.seq)}
                />
              </ListSection>
            ) : offer.why === undefined ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {offer.why}
              </Text>
            )}
            <View className="h-1" />
          </View>
        }
        ListEmptyComponent={
          page._tag === "failed" ? (
            <View className="px-4">
              <Notice
                message={m(KIN_SPACE_COPY.loadFailed)}
                action={{ label: m(KIN_RETRY), onPress: page.refresh }}
              />
            </View>
          ) : failed !== null ? null : history.loading || about === null ? (
            <View className="px-4">
              <KinSkeletonStatus label={gt`Loading`}>
                <KinWorkRowSkeletons />
              </KinSkeletonStatus>
            </View>
          ) : (
            <EmptyState variant="plain" title={gt`No changes recorded yet.`} detail="" />
          )
        }
        renderItem={({ item, index }) => (
          <View className="px-4">
            <GroupSlice first={index === 0} last={index === entries.length - 1}>
              <Entry
                entry={item}
                now={now}
                zone={zone}
                locale={locale}
                onOpen={() =>
                  navigation.dispatch(
                    StackActions.push("KinEngineRecord", {
                      ...target,
                      space: spaceOf(item.record.kind),
                      record: item.record.id,
                    }),
                  )
                }
              />
            </GroupSlice>
          </View>
        )}
        ListFooterComponent={
          history.moreProblem !== null ? (
            <View className="px-4 pt-3">
              <Notice
                message={history.moreProblem}
                action={{ label: m(KIN_RETRY), onPress: () => void history.loadEarlier() }}
              />
            </View>
          ) : history.loadingMore ? (
            <View
              className="items-center py-6"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Loading`}
            >
              <AppActivityIndicator />
            </View>
          ) : null
        }
      />
    </Frame>
  );
}

const ICONS = {
  add: "plus",
  edit: "pencil",
  move: "arrow.right",
  reverse: "trash",
} as const satisfies Record<KinEngineHistoryEntry["op"], AppSymbolName>;

function Entry(props: {
  readonly entry: KinEngineHistoryEntry;
  readonly now: number;
  readonly zone: string | null;
  readonly locale: string | undefined;
  readonly onOpen: () => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const [all, setAll] = useState(false);
  const line = kinEngineHistoryLine(entry, props.now, {
    zone: props.zone ?? undefined,
    locale: props.locale,
  });
  const by = [
    line.who,
    line.forWhom === null ? null : gt`for ${{ name: line.forWhom }}`,
    line.through === null ? null : gt`through ${{ name: line.through }}`,
    line.when,
  ]
    .filter((part) => part !== null)
    .join(", ");
  const changes = kinEngineHistoryChanges(entry);
  const folds = entry.op === "add" && changes.length > KIN_ENGINE_HISTORY_STARTED_WITH;
  const shown = folds && !all ? [] : changes;
  const words = {
    icon: entry.via?.kind === "undo" ? ("arrow.uturn.backward" as const) : ICONS[entry.op],
    label: entry.summary,
    description: by,
    ...(shown.length === 0
      ? {}
      : {
          meta: (
            <View className="gap-1 pt-1">
              {shown.map((change) => (
                <Change key={change.field} change={change} />
              ))}
            </View>
          ),
        }),
  };
  return (
    <>
      {entry.record.own ? (
        <ListRowLayout {...words} />
      ) : (
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={[
            entry.summary,
            by,
            ...shown.map((one) => `${one.label}: ${one.to ?? one.from ?? ""}`),
          ].join(", ")}
          accessibilityHint={gt`Open ${{ record: entry.record.title || entry.record.one }}`}
          onPress={props.onOpen}
        >
          <ListRowLayout
            {...words}
            accessory={
              <SymbolView
                name="chevron.right"
                size={16}
                tintColorClassName="accent-chevron"
                type="monochrome"
                weight="semibold"
              />
            }
          />
        </RowPressable>
      )}
      {folds ? (
        <ListActionRow
          icon={all ? "chevron.up" : "chevron.down"}
          tone="accent"
          label={all ? gt`Show less` : gt`What it started with (${{ count: changes.length }})`}
          onPress={() => setAll(!all)}
        />
      ) : null}
    </>
  );
}

/** One field, from what to what. Long words stand one over the other. */
function Change(props: { readonly change: KinEngineHistoryFieldChange }) {
  const { label, from, to, long } = props.change;
  const gt = useGT();
  const quiet = "text-foreground-muted";
  if (long === true)
    return (
      <View className="gap-0.5">
        <Text textRole="footnote" className={quiet}>
          {label}
        </Text>
        {from === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={3}
            className="text-foreground-muted line-through"
            accessibilityLabel={gt`Before: ${{ text: from }}`}
          >
            {from}
          </Text>
        )}
        {to === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={3}
            className="text-foreground"
            accessibilityLabel={gt`After: ${{ text: to }}`}
          >
            {to}
          </Text>
        )}
      </View>
    );
  if (to === null)
    return from === null ? null : (
      <Text textRole="footnote" className={quiet}>
        {gt`Cleared ${{ field: label }}`}{" "}
        <Text textRole="footnote" className="text-foreground-muted line-through">
          {from}
        </Text>
      </Text>
    );
  return (
    <Text textRole="footnote" className={quiet}>
      {label}:{" "}
      {from === null ? null : (
        <>
          <Text textRole="footnote" className="text-foreground-muted line-through">
            {from}
          </Text>{" "}
          {gt`to`}{" "}
        </>
      )}
      <Text textRole="footnote" className="text-foreground">
        {to}
      </Text>
    </Text>
  );
}
