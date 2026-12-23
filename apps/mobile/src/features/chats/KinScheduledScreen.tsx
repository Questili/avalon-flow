import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KinBriefsSection } from "./KinBriefs";
import { KIN_CHECK_INS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { kinHostLacksCall, kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_SCHEDULED,
  kinScheduledAllowance,
  kinScheduledEmpty,
  kinScheduledLine,
  kinScheduledName,
  kinScheduledListZone,
  kinScheduledOffersEveryone,
  kinScheduledPauseNoteShown,
  kinScheduledRefusal,
  kinScheduledRepeat,
  kinScheduledSaid,
  kinScheduledSaidShown,
  kinScheduledSorted,
  kinScheduledStatus,
  kinScheduledWhen,
  kinScheduledCheckInId,
  kinScheduledDraft,
  kinScheduledEditInput,
  kinScheduledWithCheckIn,
  type KinScheduledDraft,
  type KinScheduledSaid,
  type KinScheduledScope,
  type KinScheduledStatus,
} from "@t3tools/client-runtime/kin/kinScheduled";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import { scheduledBehavior, scheduledOutcome } from "@t3tools/client-runtime/kin/scheduledText";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  formatKinWhen,
  KinOrgId,
  KinScheduledId,
  type KinCheckInsResult,
  type KinBriefsResult,
  type KinScheduledDetail,
  type KinScheduledRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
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
import { KinScrollView } from "./components/KinScrollView";
import { KinSegmentedControl } from "./components/KinSegmentedControl";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinWorkLoading, useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { KinScheduledEditView } from "./KinScheduledEdit";
import { useKinHostAt } from "./state/useKinHost";
import { kinScheduled } from "./state/kinScheduled";
import { kinClient, refreshKinBriefs } from "./state/kinClient";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinScheduledParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** "everyone" opens Everyone's; Mine when unset. */
  readonly scope?: string;
};

export type KinScheduledItemParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly id: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeId = Schema.decodeUnknownOption(KinScheduledId);
const quiet = { reportFailure: false } as const;
const noBriefs = Atom.make(AsyncResult.initial<KinBriefsResult, unknown>());
const noCheckIns = Atom.make(AsyncResult.initial<KinCheckInsResult, unknown>());

const STATUS_CLASS: Record<NonNullable<KinScheduledStatus>["tone"], string> = {
  paused: "text-warning-foreground",
  waits: "text-foreground-muted",
  failed: "text-danger-foreground",
};

/** Scheduled on the phone: the same list as the web's, each item opening as a page of its own. */
export function KinScheduledScreen({ route }: StaticScreenProps<KinScheduledParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const [scope, setScope] = useState<KinScheduledScope>(
    route.params.scope === "everyone" ? "everyone" : "mine",
  );
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <KinScheduledFrame title={m(KIN_SCHEDULED.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_SCHEDULED.loadFailed)}
          detail={m(KIN_SCHEDULED.badLink)}
        />
      </KinScheduledFrame>
    );
  return (
    <KinScheduledList
      environmentId={environmentId}
      orgId={orgId}
      scope={scope}
      onScope={setScope}
    />
  );
}

function KinScheduledFrame(props: {
  readonly title: string;
  readonly onBack: () => void;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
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
        <KinScrollView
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
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function KinScheduledList(
  props: KinWorkTarget & {
    readonly scope: KinScheduledScope;
    readonly onScope: (scope: KinScheduledScope) => void;
  },
) {
  const { environmentId, orgId, scope } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const listAtom = kinScheduled.list({ environmentId, input: { orgId, scope } });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  const link = kinHostLink(useKinHostAt(environmentId));
  const now = useNowMinuteMs();
  const refresh = () => appAtomRegistry.refresh(listAtom);
  const open = (row: KinScheduledRow) =>
    navigation.dispatch(
      StackActions.push("KinScheduledItem", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        id: String(row.id),
      }),
    );

  let body: ReactNode;
  if (link === "offline") {
    // Rows read before the drop would offer Pause and Resume the host can't answer.
    const empty = {
      title: KIN_SCHEDULED.reconnectingTitle,
      detail: KIN_SCHEDULED.reconnectingDetail,
    };
    body = <EmptyState variant="plain" title={m(empty.title)} detail={m(empty.detail)} />;
  } else if (AsyncResult.isFailure(result) && listed === null) {
    body = kinHostLacksCall(result.cause) ? (
      <>
        <EmptyState
          variant="plain"
          title={m(KIN_SCHEDULED.loadFailed)}
          detail={m(KIN_SCHEDULED.older)}
        />
        <KinBriefsSection environmentId={environmentId} orgId={orgId} checkIns />
      </>
    ) : (
      <KinLoadFailed title={m(KIN_SCHEDULED.loadFailed)} cause={result.cause} onRetry={refresh} />
    );
  } else if (listed === null) {
    body = <KinWorkLoading label={m(KIN_SCHEDULED.title)} />;
  } else if (listed.items.length === 0) {
    const empty = kinScheduledEmpty(scope);
    body = <EmptyState variant="plain" title={m(empty.title)} detail={m(empty.detail)} />;
  } else {
    const { upcoming, finished } = kinScheduledSorted(listed.items);
    const { zone, note } = kinScheduledListZone(listed.items, m);
    const rows = (items: ReadonlyArray<KinScheduledRow>) =>
      items.map((row) => (
        <KinScheduledRowView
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
          <ListSection title={m(KIN_SCHEDULED.finished)}>{rows(finished)}</ListSection>
        )}
      </>
    );
  }

  return (
    <KinScheduledFrame
      title={m(KIN_SCHEDULED.title)}
      onBack={() => navigation.goBack()}
      onRefresh={refresh}
      refreshing={result.waiting && listed !== null}
    >
      {kinScheduledOffersEveryone(listed, scope) ? (
        <KinSegmentedControl
          options={[
            { value: "mine" as const, label: m(KIN_SCHEDULED.mine) },
            { value: "everyone" as const, label: m(KIN_SCHEDULED.everyone) },
          ]}
          selected={scope}
          onSelect={(picked) => {
            if (picked !== scope) props.onScope(picked);
          }}
        />
      ) : null}
      {listed === null ||
      link === "offline" ||
      kinScheduledAllowance(listed.allowance, now, m) === null ? null : (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {kinScheduledAllowance(listed.allowance, now, m)}
        </Text>
      )}
      {body}
    </KinScheduledFrame>
  );
}

function KinScheduledRowView(props: {
  readonly row: KinScheduledRow;
  readonly now: number;
  readonly listZone: string;
  readonly withOwner: boolean;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const { row } = props;
  const status = kinScheduledStatus(row, m);
  const when = kinScheduledWhen(row, props.now, m);
  const paused = status?.tone === "paused";
  const meta = paused ? (
    <Text textRole="footnote" className="text-foreground-muted">
      {kinScheduledRepeat(row, props.listZone, m)}
    </Text>
  ) : status !== null ? (
    <Text textRole="footnote" className={`font-t3-medium ${STATUS_CLASS[status.tone]}`}>
      {status.text}
    </Text>
  ) : undefined;
  return (
    <ListRow
      label={kinScheduledName(row)}
      description={kinScheduledLine(row, props.withOwner)}
      detail={paused ? status.text : when.text}
      meta={meta}
      onPress={props.onOpen}
    />
  );
}

/** One scheduled item: its state, the actions the host allows this person, what it says and its runs. */
export function KinScheduledItemScreen({ route }: StaticScreenProps<KinScheduledItemParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const id = Option.getOrNull(decodeId(route.params.id));
  if (environmentId === null || orgId === null || id === null)
    return (
      <KinScheduledFrame title={m(KIN_SCHEDULED.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_SCHEDULED.itemFailed)}
          detail={m(KIN_SCHEDULED.badLink)}
        />
      </KinScheduledFrame>
    );
  return <KinScheduledItem environmentId={environmentId} orgId={orgId} id={id} />;
}

function KinScheduledItem(props: KinWorkTarget & { readonly id: KinScheduledId }) {
  const { environmentId, orgId, id } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const itemAtom = kinScheduled.get({ environmentId, input: { orgId, id } });
  const result = useAtomValue(itemAtom);
  const read = Option.getOrNull(AsyncResult.value(result));
  const canEdit = useAtomValue(kinClient.checkInSave.permissionAtom(environmentId));
  const checkInId = kinScheduledCheckInId(id);
  const canSwitchCheckIn = useAtomValue(kinClient.checkInAct.permissionAtom(environmentId));
  const checkInsAtom: Atom.Atom<AsyncResult.AsyncResult<KinCheckInsResult, unknown>> =
    checkInId === null || (!canSwitchCheckIn && !canEdit)
      ? noCheckIns
      : kinClient.checkIns({ environmentId, input: { orgId } });
  const checkIns = useAtomValue(checkInsAtom);
  const checkIn =
    Option.getOrNull(AsyncResult.value(checkIns))?.checkIns.find(
      (one) => one.scheduleId === checkInId,
    ) ?? null;
  const canEditBrief = useAtomValue(kinClient.briefSave.permissionAtom(environmentId));
  const seeded =
    canEditBrief &&
    (checkInId === "checkin-morning" ||
      checkInId === "checkin-afternoon" ||
      checkInId === "checkin-evening");
  const briefsAtom: Atom.Atom<AsyncResult.AsyncResult<KinBriefsResult, unknown>> = seeded
    ? kinClient.briefs({ environmentId, input: { orgId } })
    : noBriefs;
  const briefsRead = useAtomValue(briefsAtom);
  const briefs = Option.getOrNull(AsyncResult.value(briefsRead));
  const brief = briefs?.briefs.find((one) => !one.page && `checkin-${one.kind}` === checkInId);
  const detail =
    read === null ? null : kinScheduledWithCheckIn(read, canSwitchCheckIn ? checkIn : null);
  const switchCheckIn = useAtomCommand(kinClient.checkInAct, quiet);
  const link = kinHostLink(useKinHostAt(environmentId));
  const now = useNowMinuteMs();
  const run = {
    pause: useAtomCommand(kinScheduled.pause, quiet),
    resume: useAtomCommand(kinScheduled.resume, quiet),
    runNow: useAtomCommand(kinScheduled.runNow, quiet),
    delete: useAtomCommand(kinScheduled.delete, quiet),
    edit: useAtomCommand(kinScheduled.edit, quiet),
  };
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [editing, setEditing] = useState<KinScheduledDraft | null>(null);
  const [opened, setOpened] = useState<KinScheduledDraft | null>(null);
  useKinAskBeforeDiscard(editing !== null && opened !== null && kinFormTyped(opened, editing));
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<KinScheduledSaid | null>(null);
  const refresh = () => {
    appAtomRegistry.refresh(itemAtom);
    if (checkInsAtom === noCheckIns && !seeded) return;
    // A check-in's switch tells the host's Scheduled nothing: the list behind reads again now.
    refreshKinBriefs(environmentId, orgId);
    for (const scope of ["mine", "everyone"] as const)
      appAtomRegistry.refresh(kinScheduled.list({ environmentId, input: { orgId, scope } }));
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
      setProblem(kinScheduledRefusal(squashAtomCommandFailure(answer), m));
      return false;
    }
    if (gone) navigation.goBack();
    else setSaid(kinScheduledSaid(done, detail?.item ?? null, paused));
    return true;
  };
  const key = { environmentId, input: { orgId, id } };

  let content: ReactNode;
  if (link === "offline") {
    content = (
      <EmptyState
        variant="plain"
        title={m(KIN_SCHEDULED.reconnectingTitle)}
        detail={m(KIN_SCHEDULED.reconnectingDetail)}
      />
    );
  } else if (detail === null && AsyncResult.isFailure(result)) {
    content = (
      <KinLoadFailed title={m(KIN_SCHEDULED.itemFailed)} cause={result.cause} onRetry={refresh} />
    );
  } else if (detail === null) {
    content = <KinWorkLoading label={m(KIN_SCHEDULED.title)} />;
  } else if (editing !== null) {
    content = (
      <KinScheduledEditView
        draft={editing}
        zone={detail.item.timeZone}
        around={detail.item.around === true}
        busy={busy}
        problem={problem}
        onChange={setEditing}
        onDismissProblem={() => setProblem(null)}
        onCancel={() => {
          setProblem(null);
          setEditing(null);
        }}
        onSave={() =>
          void act(
            () => run.edit({ environmentId, input: kinScheduledEditInput({ orgId, id }, editing) }),
            m(KIN_SCHEDULED.saved),
            null,
          ).then((saved) => {
            if (saved) setEditing(null);
          })
        }
      />
    );
  } else {
    // A check-in keeps its own editor and Run now; any other item uses Scheduled's, as on the web.
    const draft = checkInId === null ? kinScheduledDraft(detail.item, detail.words) : null;
    content = (
      <KinScheduledItemView
        detail={detail}
        starting={starting}
        now={now}
        busy={busy}
        problem={problem}
        said={kinScheduledSaidShown(said, detail.item)}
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
                    StackActions.push("KinBriefForm", {
                      environmentId,
                      orgId,
                      kind: brief.kind,
                      scheduledTitle: kinScheduledName(detail.item),
                    }),
                  )
              : checkIn && canEdit && (!seeded || briefs !== null)
                ? () =>
                    navigation.dispatch(
                      StackActions.push("KinCheckInForm", {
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
                label: KIN_CHECK_INS.runNow,
                pending: checkIn.runNowPending,
                onPress: () =>
                  void act(
                    () =>
                      switchCheckIn({
                        environmentId,
                        input: { orgId, scheduleId: checkIn.scheduleId, action: "run_now" },
                      }),
                    KIN_CHECK_INS.runNowPending,
                    null,
                  ),
              }
            : checkInId === null && detail.item.can.runNow
              ? {
                  label: m(KIN_SCHEDULED.runNow),
                  pending: detail.item.runState !== undefined,
                  onPress: () => {
                    setStarting(true);
                    void act(() => run.runNow(key), m(KIN_SCHEDULED.running), null).then(() =>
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
            m(KIN_SCHEDULED.resumed),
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
            m(KIN_SCHEDULED.paused),
            true,
          )
        }
        onDelete={() =>
          Dialog.confirm({
            title: m(KIN_SCHEDULED.deleteTitle),
            message: m(KIN_SCHEDULED.deleteDetail),
            cancelText: m(KIN_SCHEDULED.cancel),
            confirmText: m(KIN_SCHEDULED.delete),
            destructive: true,
            onConfirm: () => void act(() => run.delete(key), m(KIN_SCHEDULED.deleted), null, true),
          })
        }
      />
    );
  }

  return (
    <KinScheduledFrame
      title={detail === null ? m(KIN_SCHEDULED.title) : kinScheduledName(detail.item)}
      onBack={() => navigation.goBack()}
      onRefresh={refresh}
      refreshing={result.waiting && detail !== null}
    >
      {content}
      {link !== "offline" &&
      detail &&
      (AsyncResult.isFailure(checkIns) || AsyncResult.isFailure(briefsRead)) ? (
        <KinLoadFailed
          title={KIN_CHECK_INS.title}
          cause={AsyncResult.isFailure(checkIns) ? checkIns.cause : briefsRead}
          onRetry={refresh}
        />
      ) : null}
    </KinScheduledFrame>
  );
}

/** An item as read, with only the buttons its `can` allows. */
export function KinScheduledItemView(props: {
  readonly detail: KinScheduledDetail;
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
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onDelete: () => void;
}) {
  const m = useMessages();
  const { item, words, runs } = props.detail;
  const status = kinScheduledStatus(
    props.starting === true && item.runState === undefined
      ? { ...item, runState: "starting" }
      : item,
    m,
  );
  const when = kinScheduledWhen(item, props.now, m);
  const { onEdit } = props;
  const pauseNote = kinScheduledPauseNoteShown(item.pause);
  const { can } = item;
  const facts: ReadonlyArray<readonly [string, string, string | null]> = [
    [m(KIN_SCHEDULED.when), kinScheduledRepeat(item, null, m), null],
    ...(status?.tone === "paused" ? [] : [[m(KIN_SCHEDULED.next), when.text, when.full] as const]),
    [m(KIN_SCHEDULED.setBy), item.owner.name, null],
    ...(item.agent === null ? [] : [[m(KIN_SCHEDULED.agent), item.agent.name, null] as const]),
    ...(item.destination === null
      ? []
      : [[m(KIN_SCHEDULED.chat), item.destination.name, null] as const]),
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
      {can.resume || can.pause || can.delete || onEdit || props.onChangeTime || props.runNow ? (
        <View className="flex-row flex-wrap gap-2">
          {can.resume ? (
            <Button
              tone="primary"
              label={m(KIN_SCHEDULED.resume)}
              disabled={props.busy}
              onPress={props.onResume}
            />
          ) : null}
          {can.pause ? (
            <Button
              tone="secondary"
              label={m(KIN_SCHEDULED.pause)}
              disabled={props.busy}
              onPress={props.onPause}
            />
          ) : null}
          {onEdit ? (
            <Button
              tone="secondary"
              label={m(KIN_SCHEDULED.edit)}
              disabled={props.busy}
              onPress={onEdit}
            />
          ) : null}
          {props.onChangeTime ? (
            <Button
              tone="secondary"
              label={KIN_CHECK_INS.changeTime}
              disabled={props.busy}
              onPress={props.onChangeTime}
            />
          ) : null}
          {props.runNow ? (
            <Button
              tone="secondary"
              label={props.runNow.pending ? KIN_CHECK_INS.runNowPending : props.runNow.label}
              disabled={props.busy || props.runNow.pending}
              onPress={props.runNow.onPress}
            />
          ) : null}
          {can.delete ? (
            <Button
              tone="danger"
              label={m(KIN_SCHEDULED.delete)}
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
      <ListSection title={m(KIN_SCHEDULED.words)}>
        <View className="bg-grouped-card px-4 py-3">
          <Text textRole="body" selectable className="text-foreground">
            {words}
          </Text>
        </View>
      </ListSection>
      <ListSection title={m(KIN_SCHEDULED.runs)}>
        {runs.length === 0 ? (
          <View className="bg-grouped-card px-4 py-3">
            <Text textRole="body" className="text-foreground-muted">
              {m(KIN_SCHEDULED.noRuns)}
            </Text>
          </View>
        ) : (
          runs.map((one) => (
            <View key={one.at} className="flex-row gap-3 bg-grouped-card px-4 py-3">
              <Text textRole="footnote" className="w-28 text-foreground-muted">
                {formatKinWhen(Date.parse(one.at), "dayTime", { zone: item.timeZone })}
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
