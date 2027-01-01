import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AvalonBriefsSection } from "./AvalonBriefs";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_CHECK_INS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonHostLacksCall, avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_SCHEDULED,
  avalonScheduledAllowance,
  avalonScheduledDeleteAsk,
  avalonScheduledEmpty,
  avalonScheduledLine,
  avalonScheduledName,
  avalonScheduledListZone,
  avalonScheduledOffersEveryone,
  avalonScheduledPauseNoteShown,
  avalonScheduledRefusal,
  avalonScheduledRepeat,
  avalonScheduledResume,
  avalonScheduledSaid,
  avalonScheduledSaidShown,
  avalonScheduledSorted,
  avalonScheduledStatus,
  avalonScheduledWhen,
  avalonScheduledCheckInId,
  avalonScheduledDraft,
  avalonScheduledEditInput,
  avalonScheduledWithCheckIn,
  type AvalonScheduledDraft,
  type AvalonScheduledSaid,
  type AvalonScheduledScope,
  type AvalonScheduledStatus,
} from "@t3tools/client-runtime/avalon/avalonScheduled";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { scheduledBehavior, scheduledOutcome } from "@t3tools/client-runtime/avalon/scheduledText";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonCheckInsResult, AvalonBriefsResult } from "@t3tools/contracts/avalonPulse";
import {
  AvalonScheduledId,
  type AvalonScheduledDetail,
  type AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonSegmentedControl } from "./components/AvalonSegmentedControl";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  askAvalonDiscard,
  AvalonWorkLoading,
  AvalonWorkStaleNotice,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { sayAvalonEngineDone } from "./engine/engineDone";
import { EngineDoneToast } from "./engine/EngineDoneToast";
import { AvalonScheduledEditView } from "./AvalonScheduledEdit";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { avalonScheduled } from "./state/avalonScheduled";
import { avalonClient, refreshAvalonBriefs } from "./state/avalonClient";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonScheduledParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** "everyone" opens Everyone's; Mine when unset. */
  readonly scope?: string;
};

export type AvalonScheduledItemParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly id: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeId = Schema.decodeUnknownOption(AvalonScheduledId);
const quiet = { reportFailure: false } as const;
const noBriefs = Atom.make(AsyncResult.initial<AvalonBriefsResult, unknown>());
const noCheckIns = Atom.make(AsyncResult.initial<AvalonCheckInsResult, unknown>());

const STATUS_CLASS: Record<NonNullable<AvalonScheduledStatus>["tone"], string> = {
  decides: "text-warning-foreground",
  paused: "text-warning-foreground",
  waits: "text-foreground-muted",
  failed: "text-danger-foreground",
};

/** When what is on screen was read; null when nothing is. */
const readAtOf = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isSuccess(result)
    ? result.timestamp
    : AsyncResult.isFailure(result)
      ? Option.getOrNull(Option.map(result.previousSuccess, (held) => held.timestamp))
      : null;

/** Nothing was read before the connection went. */
function AvalonScheduledOffline() {
  const m = useMessages();
  return (
    <EmptyState
      variant="plain"
      title={m(AVALON_OFFLINE_PAGE.title)}
      detail={m(AVALON_OFFLINE_PAGE.detail)}
    />
  );
}

/** Scheduled on the phone: the same list as the web's, each item opening as a page of its own. */
export function AvalonScheduledScreen({ route }: StaticScreenProps<AvalonScheduledParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const [scope, setScope] = useState<AvalonScheduledScope>(
    route.params.scope === "everyone" ? "everyone" : "mine",
  );
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <AvalonScheduledFrame title={m(AVALON_SCHEDULED.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SCHEDULED.loadFailed)}
          detail={m(AVALON_SCHEDULED.badLink)}
        />
      </AvalonScheduledFrame>
    );
  return (
    <AvalonScheduledList
      environmentId={environmentId}
      orgId={orgId}
      scope={scope}
      onScope={setScope}
    />
  );
}

function AvalonScheduledFrame(props: {
  readonly title: string;
  readonly onBack: () => void;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  /** Said over the page, such as what was just deleted. */
  readonly over?: ReactNode;
  readonly children: ReactNode;
}) {
  const { onRefresh } = props;
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        onBack={props.onBack}
        {...(onRefresh === undefined
          ? {}
          : { refresh: { accessibilityLabel: "Refresh", onPress: onRefresh } })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}
          {...(onRefresh === undefined
            ? {}
            : {
                refreshControl: (
                  <RefreshControl refreshing={props.refreshing === true} onRefresh={onRefresh} />
                ),
              })}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
      {props.over}
    </View>
  );
}

function AvalonScheduledList(
  props: AvalonWorkTarget & {
    readonly scope: AvalonScheduledScope;
    readonly onScope: (scope: AvalonScheduledScope) => void;
  },
) {
  const { environmentId, orgId, scope } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const listAtom = avalonScheduled.list({ environmentId, input: { orgId, scope } });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const now = useNowMinuteMs();
  const refresh = () => appAtomRegistry.refresh(listAtom);
  const open = (row: AvalonScheduledRow) =>
    navigation.dispatch(
      StackActions.push("AvalonScheduledItem", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        id: String(row.id),
      }),
    );

  let body: ReactNode;
  if (link === "offline" && listed === null) {
    body = <AvalonScheduledOffline />;
  } else if (AsyncResult.isFailure(result) && listed === null) {
    body = avalonHostLacksCall(result.cause) ? (
      <>
        <EmptyState
          variant="plain"
          title={m(AVALON_SCHEDULED.loadFailed)}
          detail={m(AVALON_SCHEDULED.older)}
        />
        <AvalonBriefsSection environmentId={environmentId} orgId={orgId} checkIns />
      </>
    ) : (
      <AvalonLoadFailed
        title={m(AVALON_SCHEDULED.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
      />
    );
  } else if (listed === null) {
    body = <AvalonWorkLoading label={m(AVALON_SCHEDULED.title)} />;
  } else if (listed.items.length === 0) {
    const empty = avalonScheduledEmpty(scope);
    body = <EmptyState variant="plain" title={m(empty.title)} detail={m(empty.detail)} />;
  } else {
    const { upcoming, finished } = avalonScheduledSorted(listed.items);
    const { zone, note } = avalonScheduledListZone(listed.items, m);
    const rows = (items: ReadonlyArray<AvalonScheduledRow>) =>
      items.map((row) => (
        <AvalonScheduledRowView
          key={row.id}
          row={row}
          listZone={zone}
          now={now}
          withOwner={scope === "everyone"}
          onOpen={() => open(row)}
        />
      ));
    body = (
      <>
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {note}
        </Text>
        {upcoming.length === 0 ? null : <ListSection>{rows(upcoming)}</ListSection>}
        {finished.length === 0 ? null : (
          <ListSection title={m(AVALON_SCHEDULED.finished)}>{rows(finished)}</ListSection>
        )}
      </>
    );
  }

  return (
    <AvalonScheduledFrame
      title={m(AVALON_SCHEDULED.title)}
      onBack={() => navigation.goBack()}
      onRefresh={refresh}
      refreshing={result.waiting && listed !== null && link !== "offline"}
      over={<EngineDoneToast target={{ environmentId, orgId }} />}
    >
      {listed !== null && (link === "offline" || AsyncResult.isFailure(result)) ? (
        <AvalonWorkStaleNotice
          environmentId={environmentId}
          onRetry={refresh}
          readAt={readAtOf(result)}
        />
      ) : null}
      {avalonScheduledOffersEveryone(listed, scope) ? (
        <AvalonSegmentedControl
          options={[
            { value: "mine" as const, label: m(AVALON_SCHEDULED.mine) },
            { value: "everyone" as const, label: m(AVALON_SCHEDULED.everyone) },
          ]}
          selected={scope}
          onSelect={(picked) => {
            if (picked !== scope) props.onScope(picked);
          }}
        />
      ) : null}
      {listed === null ||
      link === "offline" ||
      avalonScheduledAllowance(listed.allowance, now, m) === null ? null : (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {avalonScheduledAllowance(listed.allowance, now, m)}
        </Text>
      )}
      {body}
    </AvalonScheduledFrame>
  );
}

function AvalonScheduledRowView(props: {
  readonly row: AvalonScheduledRow;
  readonly now: number;
  readonly listZone: string;
  readonly withOwner: boolean;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const { row } = props;
  const status = avalonScheduledStatus(row, m);
  const when = avalonScheduledWhen(row, props.now, m);
  const paused = status?.tone === "paused";
  const meta = paused ? (
    <Text textRole="footnote" className="text-foreground-muted">
      {avalonScheduledRepeat(row, props.listZone, m)}
    </Text>
  ) : status !== null ? (
    <Text textRole="footnote" className={`font-t3-medium ${STATUS_CLASS[status.tone]}`}>
      {status.text}
    </Text>
  ) : undefined;
  return (
    <ListRow
      label={avalonScheduledName(row)}
      description={avalonScheduledLine(row, props.withOwner)}
      detail={paused ? status.text : when.text}
      meta={meta}
      onPress={props.onOpen}
    />
  );
}

/** One scheduled item: its state, the actions the host allows this person, what it says and its runs. */
export function AvalonScheduledItemScreen({ route }: StaticScreenProps<AvalonScheduledItemParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const id = Option.getOrNull(decodeId(route.params.id));
  if (environmentId === null || orgId === null || id === null)
    return (
      <AvalonScheduledFrame title={m(AVALON_SCHEDULED.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SCHEDULED.itemFailed)}
          detail={m(AVALON_SCHEDULED.badLink)}
        />
      </AvalonScheduledFrame>
    );
  return <AvalonScheduledItem environmentId={environmentId} orgId={orgId} id={id} />;
}

function AvalonScheduledItem(props: AvalonWorkTarget & { readonly id: AvalonScheduledId }) {
  const { environmentId, orgId, id } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const itemAtom = avalonScheduled.get({ environmentId, input: { orgId, id } });
  const result = useAtomValue(itemAtom);
  const read = Option.getOrNull(AsyncResult.value(result));
  const canEdit = useAtomValue(avalonClient.checkInSave.permissionAtom(environmentId));
  const checkInId = avalonScheduledCheckInId(id);
  const canSwitchCheckIn = useAtomValue(avalonClient.checkInAct.permissionAtom(environmentId));
  const checkInsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonCheckInsResult, unknown>> =
    checkInId === null || (!canSwitchCheckIn && !canEdit)
      ? noCheckIns
      : avalonClient.checkIns({ environmentId, input: { orgId } });
  const checkIns = useAtomValue(checkInsAtom);
  const checkIn =
    Option.getOrNull(AsyncResult.value(checkIns))?.checkIns.find(
      (one) => one.scheduleId === checkInId,
    ) ?? null;
  const canEditBrief = useAtomValue(avalonClient.briefSave.permissionAtom(environmentId));
  const seeded =
    canEditBrief &&
    (checkInId === "checkin-morning" ||
      checkInId === "checkin-afternoon" ||
      checkInId === "checkin-evening");
  const briefsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonBriefsResult, unknown>> = seeded
    ? avalonClient.briefs({ environmentId, input: { orgId } })
    : noBriefs;
  const briefsRead = useAtomValue(briefsAtom);
  const briefs = Option.getOrNull(AsyncResult.value(briefsRead));
  const brief = briefs?.briefs.find((one) => !one.page && `checkin-${one.kind}` === checkInId);
  const detail =
    read === null ? null : avalonScheduledWithCheckIn(read, canSwitchCheckIn ? checkIn : null);
  const switchCheckIn = useAtomCommand(avalonClient.checkInAct, quiet);
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const now = useNowMinuteMs();
  const run = {
    pause: useAtomCommand(avalonScheduled.pause, quiet),
    resume: useAtomCommand(avalonScheduled.resume, quiet),
    runNow: useAtomCommand(avalonScheduled.runNow, quiet),
    delete: useAtomCommand(avalonScheduled.delete, quiet),
    edit: useAtomCommand(avalonScheduled.edit, quiet),
  };
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [editing, setEditing] = useState<AvalonScheduledDraft | null>(null);
  const [opened, setOpened] = useState<AvalonScheduledDraft | null>(null);
  const typed = editing !== null && opened !== null && avalonFormTyped(opened, editing);
  useAvalonAskBeforeDiscard(typed, undefined, editing !== null && busy);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<AvalonScheduledSaid | null>(null);
  const refresh = () => {
    appAtomRegistry.refresh(itemAtom);
    if (checkInsAtom === noCheckIns && !seeded) return;
    // A check-in's switch tells the host's Scheduled nothing: the list behind reads again now.
    refreshAvalonBriefs(environmentId, orgId);
    for (const scope of ["mine", "everyone"] as const)
      appAtomRegistry.refresh(avalonScheduled.list({ environmentId, input: { orgId, scope } }));
  };

  /** One change: a fresh read and a line saying so, or the host's refusal in its own words. */
  const act = async (
    send: () => Promise<AtomCommandResult<unknown, unknown>>,
    done: string,
    paused: boolean | null,
    gone = false,
  ) => {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    const answer = await send();
    setBusy(false);
    refresh();
    if (!AsyncResult.isSuccess(answer)) {
      setProblem(avalonScheduledRefusal(squashAtomCommandFailure(answer), m));
      return false;
    }
    if (gone) {
      sayAvalonEngineDone({ environmentId, orgId }, done, null);
      navigation.goBack();
    } else setSaid(avalonScheduledSaid(done, detail?.item ?? null, paused));
    return true;
  };
  const key = { environmentId, input: { orgId, id } };

  let content: ReactNode;
  if (link === "offline" && detail === null) {
    content = <AvalonScheduledOffline />;
  } else if (detail === null && AsyncResult.isFailure(result)) {
    content = (
      <AvalonLoadFailed
        title={m(AVALON_SCHEDULED.itemFailed)}
        cause={result.cause}
        onRetry={refresh}
      />
    );
  } else if (detail === null) {
    content = <AvalonWorkLoading label={m(AVALON_SCHEDULED.title)} />;
  } else if (editing !== null) {
    content = (
      <AvalonScheduledEditView
        draft={editing}
        zone={detail.item.timeZone}
        around={detail.item.around === true}
        busy={busy}
        offline={link === "offline"}
        problem={problem}
        onChange={setEditing}
        onDismissProblem={() => setProblem(null)}
        onCancel={() => {
          const close = () => {
            setProblem(null);
            setEditing(null);
          };
          if (typed) askAvalonDiscard(close);
          else close();
        }}
        onSave={() =>
          void act(
            () =>
              run.edit({ environmentId, input: avalonScheduledEditInput({ orgId, id }, editing) }),
            m(AVALON_SCHEDULED.saved),
            null,
          ).then((saved) => {
            if (saved) setEditing(null);
          })
        }
      />
    );
  } else {
    // A check-in keeps its own editor and Run now; any other item uses Scheduled's, as on the web.
    const draft = checkIn === null ? avalonScheduledDraft(detail.item, detail.words) : null;
    const card = detail.item.decision?.card ?? null;
    content = (
      <AvalonScheduledItemView
        detail={detail}
        starting={starting}
        now={now}
        // What was read stays; nothing can be changed until the connection is back.
        busy={busy || link === "offline"}
        problem={problem}
        said={avalonScheduledSaidShown(said, detail.item)}
        onEdit={
          draft === null
            ? null
            : () => {
                setProblem(null);
                setSaid(null);
                setOpened(draft);
                setEditing(draft);
              }
        }
        onChangeTime={
          detail.item.completed
            ? null
            : brief
              ? () =>
                  navigation.dispatch(
                    StackActions.push("AvalonBriefForm", {
                      environmentId,
                      orgId,
                      kind: brief.kind,
                      scheduledTitle: avalonScheduledName(detail.item),
                    }),
                  )
              : checkIn && canEdit && (!seeded || briefs !== null)
                ? () =>
                    navigation.dispatch(
                      StackActions.push("AvalonCheckInForm", {
                        environmentId,
                        orgId,
                        checkIn: checkIn.scheduleId,
                        fromScheduled: true,
                      }),
                    )
                : null
        }
        runNow={
          checkIn && canSwitchCheckIn && !detail.item.completed
            ? {
                label: AVALON_CHECK_INS.runNow,
                pending: checkIn.runNowPending,
                onPress: () =>
                  void act(
                    () =>
                      switchCheckIn({
                        environmentId,
                        input: { orgId, scheduleId: checkIn.scheduleId, action: "run_now" },
                      }),
                    AVALON_CHECK_INS.runNowPending,
                    null,
                  ),
              }
            : checkIn === null && detail.item.can.runNow
              ? {
                  label: m(AVALON_SCHEDULED.runNow),
                  pending: detail.item.runState !== undefined,
                  onPress: () => {
                    setStarting(true);
                    void act(() => run.runNow(key), m(AVALON_SCHEDULED.running), null).then(() =>
                      setStarting(false),
                    );
                  },
                }
              : null
        }
        onDismissProblem={() => setProblem(null)}
        onResume={() =>
          void act(
            () =>
              checkIn === null
                ? run.resume(key)
                : switchCheckIn({
                    environmentId,
                    input: { orgId, scheduleId: checkIn.scheduleId, action: "turn_on" },
                  }),
            m(avalonScheduledResume(detail.item.pause?.note).done),
            false,
          )
        }
        onPause={() =>
          void act(
            () =>
              checkIn === null
                ? run.pause(key)
                : switchCheckIn({
                    environmentId,
                    input: { orgId, scheduleId: checkIn.scheduleId, action: "turn_off" },
                  }),
            m(AVALON_SCHEDULED.paused),
            true,
          )
        }
        onOpenCard={
          card === null
            ? null
            : () =>
                navigation.navigate("AvalonChat", {
                  environmentId,
                  orgId,
                  chatId: card.chatId,
                  message: card.messageId,
                })
        }
        onDelete={() => {
          const ask = avalonScheduledDeleteAsk(m, detail.item);
          Dialog.confirm({
            title: ask.title,
            message: ask.detail,
            cancelText: m(AVALON_SCHEDULED.cancel),
            confirmText: ask.action,
            destructive: true,
            onConfirm: () =>
              void act(() => run.delete(key), m(AVALON_SCHEDULED.deleted), null, true),
          });
        }}
      />
    );
  }

  return (
    <AvalonScheduledFrame
      title={detail === null ? m(AVALON_SCHEDULED.title) : avalonScheduledName(detail.item)}
      onBack={() => navigation.goBack()}
      onRefresh={refresh}
      refreshing={result.waiting && detail !== null && link !== "offline"}
    >
      {detail !== null && (link === "offline" || AsyncResult.isFailure(result)) ? (
        <AvalonWorkStaleNotice
          environmentId={environmentId}
          onRetry={refresh}
          readAt={readAtOf(result)}
        />
      ) : null}
      {content}
      {link !== "offline" &&
      detail &&
      (AsyncResult.isFailure(checkIns) || AsyncResult.isFailure(briefsRead)) ? (
        <AvalonLoadFailed
          title={AVALON_CHECK_INS.title}
          cause={AsyncResult.isFailure(checkIns) ? checkIns.cause : briefsRead}
          onRetry={refresh}
        />
      ) : null}
    </AvalonScheduledFrame>
  );
}

/** An item as read, with only the buttons its `can` allows. */
export function AvalonScheduledItemView(props: {
  readonly detail: AvalonScheduledDetail;
  readonly now: number;
  readonly busy: boolean;
  /** Run now was just pressed and the host hasn't said it is running yet. */
  readonly starting?: boolean;
  readonly problem: string | null;
  readonly said: string | null;
  readonly onEdit?: (() => void) | null;
  readonly onChangeTime: (() => void) | null;
  readonly runNow: {
    readonly label: string;
    readonly pending: boolean;
    readonly onPress: () => void;
  } | null;
  readonly onDismissProblem: () => void;
  /** Opens the card whose decision this person can make; null when there is none. */
  readonly onOpenCard?: (() => void) | null;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onDelete: () => void;
}) {
  const m = useMessages();
  const { item, words, runs } = props.detail;
  const status = avalonScheduledStatus(
    props.starting === true && item.runState === undefined
      ? { ...item, runState: "starting" }
      : item,
    m,
  );
  const when = avalonScheduledWhen(item, props.now, m);
  const { onEdit } = props;
  const pauseNote = avalonScheduledPauseNoteShown(item.pause);
  const { can } = item;
  const facts: ReadonlyArray<readonly [string, string, string | null]> = [
    [m(AVALON_SCHEDULED.when), avalonScheduledRepeat(item, null, m), null],
    ...(status?.tone === "paused" || item.onMail !== undefined
      ? []
      : [[m(AVALON_SCHEDULED.next), when.text, when.full] as const]),
    [m(AVALON_SCHEDULED.setBy), item.owner.name, null],
    ...(item.agent === null ? [] : [[m(AVALON_SCHEDULED.agent), item.agent.name, null] as const]),
    ...(item.destination === null
      ? []
      : [[m(AVALON_SCHEDULED.chat), item.destination.name, null] as const]),
  ];
  return (
    <>
      <View className="gap-1.5 px-1">
        <Text textRole="footnote" className="text-foreground-muted">
          {scheduledBehavior(item.agentRuns)}
        </Text>
        {status === null ? null : (
          <Text textRole="body" className={`font-t3-medium ${STATUS_CLASS[status.tone]}`}>
            {status.text}
          </Text>
        )}
        {status?.tone === "paused" && pauseNote !== null ? (
          <Text textRole="body" className="text-foreground-secondary">
            “{pauseNote}”
          </Text>
        ) : null}
      </View>
      {props.onOpenCard ||
      can.resume ||
      can.pause ||
      can.delete ||
      onEdit ||
      props.onChangeTime ||
      props.runNow ? (
        <View className="flex-row flex-wrap gap-2">
          {props.onOpenCard ? (
            <Button
              tone="primary"
              label={m(AVALON_SCHEDULED.openCard)}
              onPress={props.onOpenCard}
            />
          ) : null}
          {can.resume ? (
            <Button
              tone="primary"
              label={m(avalonScheduledResume(item.pause?.note).action)}
              disabled={props.busy}
              onPress={props.onResume}
            />
          ) : null}
          {can.pause ? (
            <Button
              tone="secondary"
              label={m(AVALON_SCHEDULED.pause)}
              disabled={props.busy}
              onPress={props.onPause}
            />
          ) : null}
          {onEdit ? (
            <Button
              tone="secondary"
              label={m(AVALON_SCHEDULED.edit)}
              disabled={props.busy}
              onPress={onEdit}
            />
          ) : null}
          {props.onChangeTime ? (
            <Button
              tone="secondary"
              label={AVALON_CHECK_INS.changeTime}
              disabled={props.busy}
              onPress={props.onChangeTime}
            />
          ) : null}
          {props.runNow ? (
            <Button
              tone="secondary"
              label={props.runNow.pending ? AVALON_CHECK_INS.runNowPending : props.runNow.label}
              disabled={props.busy || props.runNow.pending}
              onPress={props.runNow.onPress}
            />
          ) : null}
          {can.delete ? (
            <Button
              tone="danger"
              label={m(AVALON_SCHEDULED.delete)}
              disabled={props.busy}
              onPress={props.onDelete}
            />
          ) : null}
        </View>
      ) : null}
      {props.said === null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-1 text-foreground-muted"
        >
          {props.said}
        </Text>
      )}
      {props.problem === null ? null : (
        <Notice tone="danger" message={props.problem} onDismiss={props.onDismissProblem} />
      )}
      <ListSection>
        {facts.map(([label, value, full]) => (
          <View key={label} className="gap-0.5 bg-grouped-card px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              {label}
            </Text>
            <Text textRole="body" className="text-foreground">
              {value}
            </Text>
            {full === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {full}
              </Text>
            )}
          </View>
        ))}
      </ListSection>
      <ListSection title={m(AVALON_SCHEDULED.words)}>
        <View className="bg-grouped-card px-4 py-3">
          <Text textRole="body" selectable className="text-foreground">
            {words}
          </Text>
        </View>
      </ListSection>
      <ListSection title={m(AVALON_SCHEDULED.runs)}>
        {runs.length === 0 ? (
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="body" className="text-foreground-muted">
              {m(AVALON_SCHEDULED.noRuns)}
            </Text>
          </View>
        ) : (
          runs.map((one) => (
            <View key={one.at} className="flex-row gap-3 bg-grouped-card px-4 py-3">
              <Text textRole="footnote" className="w-28 text-foreground-muted">
                {formatAvalonWhen(Date.parse(one.at), "dayTime", { zone: item.timeZone })}
              </Text>
              <Text
                textRole="body"
                className={`min-w-0 flex-1 ${
                  one.outcome === "could_not_run" ? "text-danger-foreground" : "text-foreground"
                }`}
              >
                {scheduledOutcome(one)}
              </Text>
            </View>
          ))
        )}
      </ListSection>
    </>
  );
}
