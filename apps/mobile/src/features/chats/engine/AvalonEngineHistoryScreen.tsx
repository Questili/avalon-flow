import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import { LegendList } from "@legendapp/list/react-native";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  AVALON_ENGINE_HISTORY_STARTED_WITH,
  avalonEngineHistoryChanges,
  avalonEngineHistoryLine,
  makeAvalonEngineHistoryHooks,
  useAvalonEngineUndoOffer,
} from "@t3tools/client-runtime/avalon/engine/history";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonEngineHistoryEntry, AvalonEngineHistoryFieldChange } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "../components/AvalonAppBar";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { GroupSlice } from "../../../components/ui/RecordRow";
import { RowPressable } from "../../../components/ui/RowPressable";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { avalonHaptics } from "../avalonHaptics";
import { targetOf } from "../components/AvalonFormShell";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { engineLocale } from "./enginePage";
import {
  dismissAvalonEngineDone,
  sayAvalonEngineDone,
  useAvalonEngineAct,
  useAvalonEnginePage,
  useAvalonEngineSpaceOf,
} from "./useAvalonEngine";

const { useAvalonEngineHistory } = makeAvalonEngineHistoryHooks(avalonHookApp);

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly record: string;
};

/** "What happened" on one record and what sits under it, newest first, with the way back from this person's last change. */
export function AvalonEngineHistoryScreen({ route }: StaticScreenProps<Params>) {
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
  const m = useMessages();
  return (
    <EmptyState
      variant="plain"
      title={m(AVALON_ENGINE_PAGE_COPY.gone)}
      detail={m(AVALON_ENGINE_PAGE_COPY.goneDetail)}
    />
  );
}

function History(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly record: string;
}) {
  const { target, space, record } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const focused = useIsFocused();
  const bottomInset = useAvalonBottomInset() + useContentBottomInset();
  const { zone } = useAvalonWorkZone(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const spaceOf = useAvalonEngineSpaceOf(target, space);
  const { may } = useAvalonEngineAct(target);
  // The record's own page is still held under this one, so its changes bring the history up to date.
  const page = useAvalonEnginePage(target, { space, record });
  const about = page._tag === "ready" ? page.value : null;
  const now = avalonEngineNow(about?.today, useNowMinuteMs(), zone ?? undefined);
  const gone = page._tag === "gone" || page._tag === "refused";
  const history = useAvalonEngineHistory(target, {
    record,
    seq: about?.seq ?? 0,
    enabled: about !== null,
  });
  const pull = useAvalonListPull(history.loading, () => {
    page.refresh();
    history.refresh();
  });
  const offer = useAvalonEngineUndoOffer(
    history.failed === null ? history.undoOffer : undefined,
    now,
  );
  const { entries, failed } = history;
  const undone = entries.find((one) => one.seq === offer?.seq);

  const undo = async (seq: number) => {
    const outcome = await history.undo(m, seq);
    if (outcome._tag !== "undone") {
      if (outcome._tag === "unsent") avalonHaptics.error();
      else avalonHaptics.warning();
      return;
    }
    avalonHaptics.success();
    // The record's page may still offer the same way back, and it has now been taken.
    dismissAvalonEngineDone();
    if (undone?.op !== "add") return;
    // Taking back an add leaves no record here to look at, nor its page underneath.
    sayAvalonEngineDone(target, outcome.say, null);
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
      <LegendList<AvalonEngineHistoryEntry>
        renderScrollComponent={NativeScrollView}
        {...pull}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingTop: 16, paddingBottom: 24 + bottomInset }}
        data={entries}
        keyExtractor={(entry) => `${entry.seq}:${entry.record.id}`}
        extraData={{ now, zone, locale, count: entries.length }}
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
                  ? { action: { label: m(AVALON_RETRY), onPress: history.refresh } }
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
                message={m(AVALON_SPACE_COPY.loadFailed)}
                action={{ label: m(AVALON_RETRY), onPress: page.refresh }}
              />
            </View>
          ) : failed !== null ? null : history.loading || about === null ? (
            <View className="px-4">
              <AvalonSkeletonStatus label={gt`Loading`}>
                <AvalonWorkRowSkeletons />
              </AvalonSkeletonStatus>
            </View>
          ) : (
            <EmptyState
              variant="plain"
              title={m(AVALON_ENGINE_PAGE_COPY.noChangesRecordedYet)}
              detail=""
            />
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
                separated={index > 0}
                onOpen={() =>
                  navigation.dispatch(
                    StackActions.push("AvalonEngineRecord", {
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
                action={{ label: m(AVALON_RETRY), onPress: () => void history.loadEarlier() }}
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
} as const satisfies Record<AvalonEngineHistoryEntry["op"], AppSymbolName>;

function Entry(props: {
  readonly entry: AvalonEngineHistoryEntry;
  readonly now: number;
  readonly zone: string | null;
  readonly locale: string | undefined;
  readonly separated: boolean;
  readonly onOpen: () => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const [all, setAll] = useState(false);
  const m = useMessages();
  const line = avalonEngineHistoryLine(entry, {
    now: props.now,
    zone: props.zone ?? undefined,
    locale: props.locale,
    m,
  });
  const by = [
    line.who,
    line.forWhom === null ? null : gt`for ${{ name: line.forWhom }}`,
    line.through === null ? null : gt`through ${{ name: line.through }}`,
    line.when,
  ]
    .filter((part) => part !== null)
    .join(", ");
  const changes = avalonEngineHistoryChanges(entry);
  const folds = entry.op === "add" && changes.length > AVALON_ENGINE_HISTORY_STARTED_WITH;
  const shown = folds && !all ? [] : changes;
  const cut = !folds && changes.some(isCut);
  const spoken = [
    entry.summary,
    by,
    ...shown.map(({ label, from, to }) =>
      to === null
        ? gt`Cleared ${{ field: label }}`
        : from === null
          ? `${label}: ${to}`
          : `${label}: ${from} ${gt`to`} ${to}`,
    ),
  ].join(", ");
  const body = (
    <View className="flex-row items-start gap-3 px-4 py-3">
      <View className="min-h-6 w-6 items-center justify-center">
        <SymbolView
          name={entry.via?.kind === "undo" ? "arrow.uturn.backward" : ICONS[entry.op]}
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text textRole="body" className="text-foreground">
          {entry.summary}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {by}
        </Text>
        {shown.map((change) => (
          <Change key={change.field} change={change} whole={all} />
        ))}
      </View>
      {entry.record.own ? null : (
        <View className="min-h-6 justify-center">
          <SymbolView
            name="chevron.right"
            size={16}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </View>
      )}
    </View>
  );
  return (
    <>
      {props.separated ? <View className="ms-13 border-t border-border-subtle" /> : null}
      {entry.record.own ? (
        <View accessible accessibilityLabel={spoken}>
          {body}
        </View>
      ) : (
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityHint={gt`Open ${{ record: entry.record.title || entry.record.one }}`}
          onPress={props.onOpen}
        >
          {body}
        </RowPressable>
      )}
      {folds || cut ? (
        <ListActionRow
          icon={all ? "chevron.up" : "chevron.down"}
          tone="accent"
          label={
            all
              ? gt`Show less`
              : folds
                ? m(AVALON_ENGINE_PAGE_COPY.startedWith(changes.length))
                : gt`Show all of it`
          }
          onPress={() => setAll(!all)}
        />
      ) : null}
    </>
  );
}

const LINES = 3;
/** Whether long words are likely to run past the lines shown at first. */
const isCut = ({ from, to, long }: AvalonEngineHistoryFieldChange) =>
  long === true &&
  [from, to].some(
    (text) => text !== null && (text.length > 100 || text.split("\n").length > LINES),
  );

/** One field, from what to what. Long words stand one over the other. */
function Change(props: {
  readonly change: AvalonEngineHistoryFieldChange;
  readonly whole: boolean;
}) {
  const lines = props.whole ? {} : { numberOfLines: LINES };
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
          <Text textRole="footnote" {...lines} className="text-foreground-muted line-through">
            {from}
          </Text>
        )}
        {to === null ? null : (
          <Text textRole="footnote" {...lines} className="text-foreground">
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
