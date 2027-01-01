import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_OFFLINE_PAGE,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_WAITS_FOR_OWNER,
  avalonWaitsForOwner,
} from "@t3tools/client-runtime/avalon/avalonWaitsForOwner";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_ACCOUNT_PAGE as ACCOUNT,
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_MY_MAILBOX_COPY as MINE,
  AVALON_MAIL_COPY as MAIL,
  AVALON_TOOL_AUDIENCES,
  avalonTakesMailbox,
  avalonTeammatesSwitch,
  AVALON_MAIL_PERMISSIONS,
  avalonAcceptAll,
  avalonCallRow,
  avalonConnectionChange,
  avalonConnectionStatus,
  avalonIsMailConnection,
  avalonMailAccountValue,
  avalonMailModes,
  avalonMailToolOrder,
  avalonRuleMailboxes,
  avalonSuggestedModes,
  avalonToolAudienceOptionLabel,
  avalonToolCopy,
  avalonToolHoldCopy,
  avalonToolModeOptionLabel,
  avalonToolOwnerOnlyCopy,
  avalonToolRows,
  avalonToolMark,
  type AvalonMailPermission,
  type AvalonToolRow,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonMailRuleMailboxOff } from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonConnectionCallsInput,
  AvalonConnectionId,
  AvalonConnectionToolMode,
} from "@t3tools/contracts/avalonConnections";
import type { AvalonConnectionToolAudience } from "@t3tools/contracts/avalonDecisionModel";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { AvalonSegmentedControl } from "../components/AvalonSegmentedControl";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { useNowMinuteMs } from "../../../lib/clock";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonCanReplaceConnectionKey } from "../avalonGuideRoutes";
import { avalonOwnerLevelAtom } from "../state/avalonChatOnly";
import { avalonClient } from "../state/avalonClient";
import { avalonReadDisplay } from "../state/avalonFormLatch";
import { useAvalonConnectionSecrets } from "../state/useAvalonConnectionSecrets";
import { useAvalonHostAt } from "../state/useAvalonHost";
import {
  avalonSignInInApp,
  avalonSignInReturn,
  useAvalonConnectionActions,
} from "./avalonConnectionSignIn";
import {
  decodeConnectionId,
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import {
  AvalonFoldSection,
  AvalonWorkStaleNotice,
  AvalonWorkToggleRow,
} from "../components/AvalonWorkPieces";
import { avalonConnectionDot } from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { AvalonConnectionMark } from "./AvalonConnectionItem";
import { AvalonMailRulesSection } from "./AvalonMailRules";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";

/** One connection as its record: how it stands, its tools inline, recent use, and its controls. */
export function AvalonConnectionScreen({ route }: StaticScreenProps<AvalonConnectionParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  const connectionId = decodeConnectionId(route.params);
  return target === null || connectionId === null ? (
    <AvalonConnectionsMissing title={m(COPY.title)} />
  ) : (
    <ConnectionRecord params={route.params} target={target} connectionId={connectionId} />
  );
}

function ConnectionRecord(props: {
  readonly params: AvalonConnectionParams;
  readonly target: AvalonConnectionsTarget;
  readonly connectionId: AvalonConnectionId;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const ref = { orgId, connectionId: props.connectionId };
  const detailAtom = avalonClient.connection({ environmentId, input: ref });
  const result = useAtomValue(detailAtom);
  const reload = useAtomRefresh(detailAtom);
  const detail = Option.getOrNull(AsyncResult.value(result));
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const display = avalonReadDisplay({
    hasData: detail !== null,
    failed: AsyncResult.isFailure(result),
    link,
  });
  const nowMs = useNowMinuteMs();
  const setModes = useAtomCommand(avalonClient.connectionSetToolModes, { reportFailure: false });
  const setAudience = useAtomCommand(avalonClient.connectionSetToolAudience, {
    reportFailure: false,
  });
  const canSetAudience = useAtomValue(
    avalonClient.connectionSetToolAudience.permissionAtom(environmentId),
  );
  const setTeammatesAllowed = useAtomCommand(avalonClient.connectionSetTeammatesAllowed, {
    reportFailure: false,
  });
  const canSetTeammates = useAtomValue(
    avalonClient.connectionSetTeammatesAllowed.permissionAtom(environmentId),
  );
  const canSetKey = useAtomValue(avalonClient.connectionSetKey.permissionAtom(environmentId));
  const may = useAvalonConnectionSecrets(environmentId);
  const accept = useAtomCommand(avalonClient.connectionAccept, { reportFailure: false });
  const refresh = useAtomCommand(avalonClient.connectionRefresh, { reportFailure: false });
  const update = useAtomCommand(avalonClient.connectionUpdate, { reportFailure: false });
  const setReach = useAtomCommand(avalonClient.connectionSetReach, { reportFailure: false });
  const actions = useAvalonConnectionActions(environmentId, orgId, reload);
  const move = useAtomCommand(avalonClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(avalonClient.mailboxMove.permissionAtom(environmentId));
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  const takes = avalonTakesMailbox(me?.access);
  const ownerLevel = useAtomValue(avalonOwnerLevelAtom(environmentId));
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState<boolean | null>(null);
  const [earlierCalls, setEarlierCalls] = useState(0);

  const run = async (
    key: string,
    doing: string,
    sent: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    if (busy !== null) return;
    setBusy(key);
    setProblem(null);
    const failed = await avalonConnectionChange(sent(), doing, m);
    setBusy(null);
    reload();
    setProblem(failed);
  };

  if (detail === null)
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={m(COPY.title)} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <View className="p-4">
            {/* A removed one says it is gone, with no Retry; Back is the list. */}
            {display.kind === "failed" ? (
              <AvalonLoadFailed
                title="Couldn't load this connection"
                cause={result}
                onRetry={reload}
              />
            ) : display.kind === "offline" ? (
              <EmptyState
                variant="plain"
                title={m(AVALON_OFFLINE_PAGE.title)}
                detail={m(AVALON_OFFLINE_PAGE.detail)}
              />
            ) : (
              <AppActivityIndicator />
            )}
          </View>
        </ScreenContent>
      </View>
    );

  const { connection } = detail;
  const status = avalonConnectionStatus(connection, m, may.key);
  const mail = avalonIsMailConnection(connection);
  const opening = avalonTeammatesSwitch(connection, { personId: me?.personId, ownerLevel }, m);
  const openToTeammates = (teammatesAllowed: boolean) =>
    void run("teammates", "change that", () =>
      setTeammatesAllowed({ environmentId, input: { ...ref, teammatesAllowed } }).then((sent) => {
        if (AsyncResult.isSuccess(sent) && avalonWaitsForOwner(sent.value))
          Dialog.alert(m(AVALON_WAITS_FOR_OWNER));
        return sent;
      }),
    );
  // A stopped sign-in says what it stopped and that the account's settings and rules are kept.
  const stopped = mail && connection.state === "needs_sign_in" && !connection.paused;
  const allRows = avalonToolRows(detail.tools);
  const rows = mail ? avalonMailToolOrder(allRows) : allRows;
  const suggested = avalonSuggestedModes(rows);
  const changed = rows.filter((row) => row.state === "changed");
  const markTool = (row: AvalonToolRow, mode: AvalonConnectionToolMode) => {
    if (busy !== null || mode === row.mode) return;
    void run(`tool:${row.name}`, "change that tool", () =>
      setModes({ environmentId, input: { ...ref, modes: avalonToolMark(row, mode) } }),
    );
  };
  const markPermission = (permission: AvalonMailPermission, mode: AvalonConnectionToolMode) => {
    const modes = avalonMailModes(detail.tools, permission, mode);
    if (modes.length === 0) return;
    void run(`mail:${permission}`, "change that", () =>
      setModes({ environmentId, input: { ...ref, modes } }),
    );
  };
  const markAudience = (row: AvalonToolRow, audience: AvalonConnectionToolAudience) => {
    if (busy !== null || audience === row.audience) return;
    void run(`audience:${row.name}`, "change who can use that tool", () =>
      setAudience({
        environmentId,
        input: { ...ref, tool: row.name, audience, digest: row.digest },
      }),
    );
  };
  const signInAgain = async () => {
    if (busy !== null) return;
    setBusy("signIn");
    setProblem(null);
    const started = await actions.signInAgain(props.connectionId, avalonSignInReturn());
    const response = started.ok
      ? await avalonSignInInApp(started.value.authorizationUrl, started.value.signInId)
      : null;
    const done = response === null ? null : await actions.signInFinish(response);
    setBusy(null);
    reload();
    if (!started.ok) setProblem(started.problem);
    else if (done !== null && !done.ok) setProblem(done.problem);
  };
  const confirmRemove = () =>
    Dialog.alert(
      COPY.removeTitle(connection.label, m),
      m(COPY.removeDetail),
      [
        { text: "Cancel", style: "cancel" },
        {
          text: m(COPY.removeConfirm),
          style: "destructive",
          onPress: () =>
            void actions.remove(props.connectionId).then((outcome) => {
              if (outcome.ok) navigation.goBack();
              else setProblem(outcome.problem);
            }),
        },
      ],
      { cancelable: true },
    );

  // iOS cuts an alert title after two lines, so a long address goes in the message.
  const confirmTake = () =>
    Dialog.alert(
      `${m(MINE.makeMine)}?`,
      `${connection.accountLabel ?? connection.label}\n\n${m(MINE.makeMineDetail)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: m(MINE.makeMineAction),
          onPress: () =>
            void move({
              environmentId,
              input: { orgId, connectionId: props.connectionId, to: "mine" },
            }).then((done) => {
              if (AsyncResult.isSuccess(done)) navigation.goBack();
              else setProblem(avalonFailureText(done, m(MINE.moveFailed), undefined, m));
            }),
        },
      ],
      { cancelable: true },
    );

  const toolRows = (
    <>
      {changed.length > 1 ? (
        <ListActionRow
          tone="accent"
          label={m(COPY.acceptAll)}
          loading={busy === "accept"}
          disabled={busy !== null}
          onPress={() =>
            void run("accept", "allow the changes", () =>
              accept({ environmentId, input: avalonAcceptAll(ref, connection, rows) }),
            )
          }
        />
      ) : null}
      {suggested.length > 0 ? (
        <ListActionRow
          tone="accent"
          label={`${m(COPY.suggested)} (${suggested.length})`}
          loading={busy === "suggested"}
          disabled={busy !== null}
          onPress={() =>
            void run("suggested", "turn those on", () =>
              setModes({ environmentId, input: { ...ref, modes: suggested } }),
            )
          }
        />
      ) : null}
      {rows.length === 0 ? (
        <View className="bg-grouped-card">
          <ListRowLayout label={m(COPY.noTools)} />
        </View>
      ) : (
        rows.map((row) => {
          const rawCopy = mail ? avalonToolCopy(row) : { title: row.title, line: null };
          const title = mail ? m(rawCopy.title) : rawCopy.title;
          const mailLine = mail && rawCopy.line !== null ? m(rawCopy.line) : null;
          const holdCopy = avalonToolHoldCopy(row);
          const reasonLine = holdCopy === null ? null : m(holdCopy);
          const ownerOnlyCopy = mail ? null : avalonToolOwnerOnlyCopy(row, connection);
          const ownerOnlyLine = ownerOnlyCopy === null ? null : m(ownerOnlyCopy);
          const showAudience =
            !mail &&
            row.audience !== null &&
            canSetAudience &&
            connection.teammatesAllowed !== false;
          return (
            <View key={row.name}>
              <View className="gap-1 bg-grouped-card pb-3">
                <ListRowLayout
                  label={title}
                  description={toolLine(row, reasonLine, ownerOnlyLine, mailLine, m)}
                />
                <View className="gap-2 px-4">
                  <View className="gap-1">
                    {showAudience ? (
                      <Text textRole="footnote" className="text-foreground-secondary">
                        {m(COPY.modeLabel)}
                      </Text>
                    ) : null}
                    <AvalonSegmentedControl
                      options={row.modes.map((mode) => {
                        const label = m(avalonToolModeOptionLabel(mode, mail));
                        return {
                          value: mode,
                          label,
                          accessibilityLabel: `${title}: ${label}`,
                        };
                      })}
                      selected={row.mode}
                      onSelect={(mode) => markTool(row, mode)}
                      size="compact"
                      variant="card"
                    />
                  </View>
                  {showAudience ? (
                    <View className="gap-1">
                      <Text textRole="footnote" className="text-foreground-secondary">
                        {m(COPY.audienceLabel)}
                      </Text>
                      <AvalonSegmentedControl
                        options={AVALON_TOOL_AUDIENCES.map((audience) => {
                          const label = m(avalonToolAudienceOptionLabel(audience));
                          return {
                            value: audience,
                            label,
                            accessibilityLabel: `${title}: ${label}`,
                          };
                        })}
                        selected={row.audience}
                        onSelect={(audience) => markAudience(row, audience)}
                        size="compact"
                        variant="card"
                      />
                    </View>
                  ) : null}
                </View>
              </View>
              {row.change === null ? null : (
                <>
                  <View className="gap-2 bg-grouped-card px-4 pb-3">
                    <Text textRole="footnote" className="text-foreground-muted">
                      {m(COPY.changedDetail)}
                    </Text>
                    <Text textRole="footnote" className="text-foreground-muted">
                      Before: {row.change.before ?? "No description."}
                    </Text>
                    <Text textRole="footnote" className="text-foreground">
                      Now: {row.change.after ?? "No description."}
                    </Text>
                    {row.change.inputsChanged ? (
                      <Text textRole="footnote" className="text-foreground">
                        {m(COPY.inputsChanged)}
                      </Text>
                    ) : null}
                    {row.change.labelsChanged ? (
                      <Text textRole="footnote" className="text-foreground">
                        {m(COPY.describedChanged)}
                      </Text>
                    ) : null}
                  </View>
                  <ListActionRow
                    tone="accent"
                    label={m(COPY.accept)}
                    loading={busy === `accept:${row.name}`}
                    disabled={busy !== null}
                    onPress={() =>
                      void run(`accept:${row.name}`, "allow the new version", () =>
                        accept({
                          environmentId,
                          input: { ...ref, tools: [{ tool: row.name, digest: row.digest }] },
                        }),
                      )
                    }
                  />
                </>
              )}
            </View>
          );
        })
      )}
      <ListActionRow
        tone="accent"
        label={busy === "refresh" ? m(COPY.refreshing) : m(COPY.refresh)}
        loading={busy === "refresh"}
        disabled={busy !== null}
        onPress={() =>
          void run("refresh", "check for changes", () => refresh({ environmentId, input: ref }))
        }
      />
    </>
  );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={connection.label} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {display.kind === "ready" && display.stale ? (
            <AvalonWorkStaleNotice environmentId={environmentId} onRetry={reload} />
          ) : null}
          <ListSection>
            <View accessible className="bg-grouped-card">
              {stopped ? (
                <ListRowLayout
                  icon="exclamationmark.triangle"
                  label={m(ACCOUNT.stoppedTitle)}
                  description={m(ACCOUNT.stoppedDetail)}
                />
              ) : (
                <ListRowLayout
                  leading={
                    <AvalonConnectionMark
                      service={connection.preset}
                      label={connection.label}
                      dot={avalonConnectionDot(connection)}
                    />
                  }
                  label={status.label}
                  description={status.detail}
                  {...(connection.reachesInside === true
                    ? {
                        meta: (
                          <Text textRole="footnote" className="text-foreground-muted">
                            {COPY.reachesInside(connection.urlHost, m)}
                          </Text>
                        ),
                      }
                    : { detail: connection.urlHost })}
                />
              )}
            </View>
            {connection.auth === "oauth" ? (
              <ListActionRow
                tone="accent"
                label={m(COPY.signInAgain)}
                loading={busy === "signIn"}
                disabled={busy !== null}
                onPress={() => void signInAgain()}
              />
            ) : null}
            {avalonCanReplaceConnectionKey({ auth: connection.auth, canSetKey }) ? (
              <ListActionRow
                tone="accent"
                label={m(COPY.replaceKey)}
                disabled={busy !== null}
                onPress={() =>
                  navigation.navigate("AvalonConnectionEdit", { ...props.params, edit: "key" })
                }
              />
            ) : connection.auth === "key" && !may.key ? (
              <View accessible className="bg-grouped-card">
                <ListRowLayout label={m(COPY.keyLabel)} description={m(COPY.ownerReplacesKey)} />
              </View>
            ) : null}
            <ListActionRow
              tone="accent"
              label={connection.paused ? m(COPY.resume) : m(COPY.pause)}
              loading={busy === "pause"}
              disabled={busy !== null}
              onPress={() =>
                void run("pause", connection.paused ? "resume it" : "pause it", () =>
                  update({ environmentId, input: { ...ref, paused: !connection.paused } }),
                )
              }
            />
          </ListSection>
          {problem === null ? null : <ErrorBanner message={problem} />}

          {connection.kind === "builtin" ? (
            <ListSection title={m(COPY.accountTitle)} footer={m(COPY.noteHint)}>
              <ListActionRow
                tone="accent"
                label={connection.note ?? m(COPY.noteAdd)}
                description={connection.note == null ? m(COPY.noteNone) : m(COPY.noteEdit)}
                disabled={busy !== null}
                onPress={() =>
                  navigation.navigate("AvalonConnectionEdit", { ...props.params, edit: "note" })
                }
              />
              {(connection.sendAs ?? []).map((one) => (
                <View key={one.address} accessible className="bg-grouped-card">
                  <ListRowLayout
                    label={one.name === null ? one.address : `${one.name} <${one.address}>`}
                    description={
                      one.isDefault
                        ? `${m(COPY.sendsFrom)} · ${m(COPY.defaultAddress)}`
                        : m(COPY.sendsFrom)
                    }
                  />
                </View>
              ))}
            </ListSection>
          ) : null}

          {!mail && connection.teammatesAllowed !== undefined && canSetTeammates ? (
            <ListSection footer={opening.detail}>
              <AvalonWorkToggleRow
                label={m(COPY.teammatesTitle)}
                value={connection.teammatesAllowed}
                disabled={busy !== null || opening.control !== "switch"}
                onValueChange={openToTeammates}
              />
              {opening.control === "takeBack" ? (
                <ListActionRow
                  tone="accent"
                  label={m(COPY.openTakeBack)}
                  disabled={busy !== null}
                  onPress={() => openToTeammates(false)}
                />
              ) : null}
            </ListSection>
          ) : null}

          <ListSection footer={m(COPY.reachDetail)}>
            <AvalonWorkToggleRow
              label={m(COPY.reachTitle)}
              value={connection.reach === "closed"}
              disabled={busy !== null}
              onValueChange={(closed) =>
                void run("reach", "change that", () =>
                  setReach({ environmentId, input: { ...ref, reach: closed ? "closed" : "open" } }),
                )
              }
            />
          </ListSection>

          {mail ? (
            <ListSection
              title={m(MAIL.agentsMay)}
              footer={stopped ? m(ACCOUNT.pausedUntil) : m(MAIL.accountDetail)}
              separated
            >
              {AVALON_MAIL_PERMISSIONS.map((one) => {
                const value = avalonMailAccountValue(detail.tools, one.permission);
                if (value === null) return null;
                const title = m(one.title);
                return (
                  <View key={one.permission} className="gap-2 px-4 py-3">
                    <Text textRole="body" className="text-foreground">
                      {title}
                    </Text>
                    {value === "mixed" ? (
                      <Text textRole="footnote" className="text-foreground-muted">
                        {m(MAIL.differsByTool)}
                      </Text>
                    ) : null}
                    <AvalonSegmentedControl<AvalonConnectionToolMode | "mixed">
                      options={one.options.map((option) => {
                        const label = m(option.label);
                        return {
                          value: option.value,
                          label,
                          accessibilityLabel: `${title}: ${label}`,
                        };
                      })}
                      selected={value}
                      onSelect={(mode) => {
                        if (mode !== "mixed" && mode !== value)
                          markPermission(one.permission, mode);
                      }}
                      size="compact"
                      variant="card"
                    />
                  </View>
                );
              })}
            </ListSection>
          ) : null}

          {mail ? (
            <AvalonMailRulesSection
              mailboxes={avalonRuleMailboxes([connection])}
              mailboxOff={avalonMailRuleMailboxOff(connection, m)}
              environmentId={environmentId}
              orgId={orgId}
              connectionId={props.connectionId}
            />
          ) : null}

          {mail ? (
            <AvalonFoldSection
              title={m(MAIL.eachTool)}
              summary={MAIL.eachToolDetail(
                rows.filter((row) => row.mode !== "off").length,
                rows.length,
                m,
              )}
              // A changed tool waits for a person, so it opens unfolded.
              open={toolsOpen ?? changed.length > 0}
              onOpenChange={setToolsOpen}
            >
              {toolRows}
            </AvalonFoldSection>
          ) : (
            <ListSection title={m(COPY.toolsTitle)} footer={m(COPY.toolsDetailHeld)}>
              {toolRows}
            </ListSection>
          )}

          <ListSection>
            <ListActionRow
              tone="accent"
              label={mail ? m(ACCOUNT.nameTitle) : m(COPY.rename)}
              disabled={busy !== null}
              onPress={() =>
                navigation.navigate("AvalonConnectionEdit", { ...props.params, edit: "rename" })
              }
            />
            {canMove && takes && mail ? (
              <ListActionRow
                tone="accent"
                label={m(MINE.makeMine)}
                disabled={busy !== null}
                onPress={confirmTake}
              />
            ) : null}
            <ListActionRow
              tone="danger"
              label={m(COPY.remove)}
              disabled={busy !== null}
              onPress={confirmRemove}
            />
          </ListSection>

          <CallsPage
            environmentId={environmentId}
            input={ref}
            before={null}
            earlier={earlierCalls}
            onEarlier={() => setEarlierCalls(earlierCalls + 1)}
            nowMs={nowMs}
            rows={rows}
          />
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

const toolLine = (
  row: AvalonToolRow,
  holdReasonLine: string | null,
  ownerOnlyLine: string | null,
  mailLine: string | null,
  m: ReturnType<typeof useMessages>,
) =>
  [
    row.change === null ? (mailLine ?? row.description) : null,
    row.state === "changed" ? m(COPY.changedTitle) : null,
    holdReasonLine,
    ownerOnlyLine,
    row.alwaysAsk && row.audience === null ? m(COPY.alwaysAsk) : null,
    row.openWeb ? m(COPY.openWeb) : null,
  ]
    .filter((part): part is string => part !== null && part !== "")
    .join("\n") || undefined;

/**
 * One page of recent use, then the next one chained off this page's own `next`: a refresh that
 * shifts page one moves every later page with it, so nothing falls between two pages.
 */
function CallsPage(props: {
  readonly environmentId: EnvironmentId;
  readonly input: AvalonConnectionCallsInput;
  readonly before: string | null;
  /** How many pages past this one are open. */
  readonly earlier: number;
  readonly onEarlier: () => void;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<AvalonToolRow>;
}) {
  const m = useMessages();
  const atom = avalonClient.connectionCalls({
    environmentId: props.environmentId,
    input: {
      ...props.input,
      limit: 20,
      ...(props.before === null ? {} : { before: props.before }),
    },
  });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const calls = Option.getOrNull(AsyncResult.value(result));
  const failure = AsyncResult.isFailure(result) ? (
    <AvalonLoadFailed title={m(MAIL.callsFailed)} cause={result} onRetry={reload} />
  ) : null;
  if (calls === null) return failure ?? <AppActivityIndicator />;
  const latest = calls.calls[0];
  // Only successful use belongs behind a fold, never a refusal or waiting approval.
  const summary =
    latest !== undefined &&
    calls.calls.length > 1 &&
    failure === null &&
    props.before === null &&
    props.earlier === 0 &&
    calls.calls.every((call) => call.status === "ok")
      ? avalonCallRow(latest, new Date(props.nowMs), props.rows, m)
      : null;
  const page = (
    <>
      {failure}
      {latest === undefined && props.before === null && failure === null ? (
        <ListRowLayout label={m(COPY.noCalls)} />
      ) : null}
      {(summary === null ? calls.calls : calls.calls.slice(1)).map((call) => {
        const line = avalonCallRow(call, new Date(props.nowMs), props.rows, m);
        return (
          <View key={line.key} accessible className="bg-grouped-card">
            <ListRowLayout
              icon={line.ok ? "checkmark.circle" : "xmark.circle.fill"}
              label={line.title}
              description={`${line.detail} · ${line.time}`}
            />
          </View>
        );
      })}
      {calls.next === null ? null : props.earlier > 0 ? (
        <CallsPage {...props} before={calls.next} earlier={props.earlier - 1} />
      ) : (
        <ListActionRow label={m(COPY.earlierCalls)} onPress={props.onEarlier} />
      )}
    </>
  );
  if (props.before !== null) return page;
  return summary === null ? (
    <ListSection title={m(COPY.callsTitle)}>{page}</ListSection>
  ) : (
    <AvalonFoldSection
      title={m(COPY.callsTitle)}
      summary={`${summary.title} · ${summary.detail} · ${summary.time}`}
    >
      {page}
    </AvalonFoldSection>
  );
}
